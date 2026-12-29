import { Booking } from '../modules/bookings/booking.model.js';
import { Payment } from '../modules/payments/payment.model.js';
import { Refund } from '../modules/payments/refund.model.js';
import { Settlement } from '../modules/settlements/settlement.model.js';
import { withJobLock } from './jobLock.js';

const MAX_REFUND_RETRIES = 5;

/**
 * Ensures every refund_pending booking has exactly one Refund record, then
 * executes pending/failed refunds safely against Razorpay with retry tracking (Point 7).
 */
export async function reconcilePaymentsAndRefundsOnce({ razorpay } = {}) {
  let refundsCreated = 0;
  let refundsProcessed = 0;
  let refundsFailed = 0;

  // 1. Create missing Refund records for refund_pending bookings (no duplicates)
  const pendingRefundBookings = await Booking.find({ paymentStatus: 'refund_pending' });
  for (const booking of pendingRefundBookings) {
    const payment = await Payment.findOne({ bookingId: booking._id, status: 'captured' });
    if (!payment) continue;

    const existing = await Refund.findOne({ paymentId: payment._id });
    if (existing) continue;

    const amountPaise =
      booking.cancellation?.refundableAmountPaise > 0
        ? booking.cancellation.refundableAmountPaise
        : payment.amountPaise;

    await Refund.create({
      paymentId: payment._id,
      bookingId: booking._id,
      userId: booking.userId,
      amountPaise,
      currency: payment.currency || 'INR',
      status: 'pending',
      reason: booking.cancellation?.reason || 'Automated refund reconciliation',
    });
    refundsCreated += 1;
  }

  // 2. Process pending/failed refunds safely
  if (!razorpay) {
    return { refundsCreated, refundsProcessed, refundsFailed };
  }

  const actionableRefunds = await Refund.find({
    status: { $in: ['pending', 'failed'] },
    retryCount: { $lt: MAX_REFUND_RETRIES },
  });

  for (const refund of actionableRefunds) {
    const payment = await Payment.findById(refund.paymentId);
    if (!payment || !payment.providerPaymentId) continue;

    try {
      const rpRefund = await razorpay.createRefund({
        paymentId: payment.providerPaymentId,
        amountPaise: refund.amountPaise,
        notes: { bookingId: refund.bookingId.toString(), refundId: refund._id.toString() },
      });

      refund.status = 'processed';
      refund.providerRefundId = rpRefund.id;
      refund.processedAt = new Date();
      refund.lastError = '';
      await refund.save();

      const booking = await Booking.findById(refund.bookingId);
      if (booking) {
        const isFull = refund.amountPaise >= booking.pricingSnapshot.totalAmountPaise;
        booking.paymentStatus = isFull ? 'refunded' : 'partially_refunded';
        await booking.save();

        await Settlement.updateOne(
          { bookingId: booking._id },
          {
            $set: {
              refundedPaise: refund.amountPaise,
              netPayablePaise: Math.max(
                0,
                booking.pricingSnapshot.ownerNetPaise - refund.amountPaise,
              ),
              ...(isFull ? { status: 'clawback' } : {}),
            },
          },
        );
      }

      refundsProcessed += 1;
    } catch (err) {
      refund.status = 'failed';
      refund.retryCount += 1;
      refund.lastError = String(err?.message || 'Refund gateway error').slice(0, 500);
      await refund.save();
      refundsFailed += 1;
    }
  }

  return { refundsCreated, refundsProcessed, refundsFailed };
}

export async function runPaymentReconciliationJob({ razorpay } = {}) {
  return withJobLock('paymentReconciliation', 4 * 60_000, () =>
    reconcilePaymentsAndRefundsOnce({ razorpay }),
  );
}
