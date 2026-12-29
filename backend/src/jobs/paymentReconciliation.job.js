import { logger as defaultLogger } from '../config/logger.js';
import { Booking } from '../modules/bookings/booking.model.js';
import { Payment } from '../modules/payments/payment.model.js';
import { Refund } from '../modules/payments/refund.model.js';
import { Settlement } from '../modules/settlements/settlement.model.js';
import { withJobLock } from './jobLock.js';

const MAX_REFUND_RETRIES = 5;

async function applyProcessedRefund(refund, rpRefundId) {
  refund.status = 'processed';
  if (rpRefundId) refund.providerRefundId = rpRefundId;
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
}

/**
 * Reconciles refund_pending bookings, polls pending refunds with providerRefundId,
 * retries failed refunds with X-Refund-Idempotency (rotating key ONLY on confirmed failure),
 * and logs MANUAL_ACTION_REQUIRED after MAX_REFUND_RETRIES failures.
 */
export async function reconcilePaymentsAndRefundsOnce({ razorpay, logger = defaultLogger } = {}) {
  let refundsCreated = 0;
  let refundsProcessed = 0;
  let refundsPendingGateway = 0;
  let refundsFailed = 0;
  let manualActionRequired = 0;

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

  if (!razorpay) {
    return {
      refundsCreated,
      refundsProcessed,
      refundsPendingGateway,
      refundsFailed,
      manualActionRequired,
    };
  }

  // 2. Poll pending refunds that already have a providerRefundId
  const newlyFailedIds = new Set();
  if (typeof razorpay.fetchRefund === 'function') {
    const inFlightRefunds = await Refund.find({
      status: 'pending',
      providerRefundId: { $exists: true, $nin: [null, ''] },
    });

    for (const refund of inFlightRefunds) {
      const payment = await Payment.findById(refund.paymentId);
      if (!payment || !payment.providerPaymentId) continue;

      try {
        const rpRefund = await razorpay.fetchRefund(
          payment.providerPaymentId,
          refund.providerRefundId,
        );

        if (rpRefund?.status === 'processed') {
          await applyProcessedRefund(refund, rpRefund.id);
          refundsProcessed += 1;
        } else if (rpRefund?.status === 'failed') {
          // Confirmed failure at Razorpay -> archive ID & rotate idempotency key for next cycle
          if (
            refund.providerRefundId &&
            !refund.failedProviderRefundIds.includes(refund.providerRefundId)
          ) {
            refund.failedProviderRefundIds.push(refund.providerRefundId);
          }
          refund.status = 'failed';
          refund.retryCount += 1;
          refund.idempotencyAttempt = (refund.idempotencyAttempt || 1) + 1;
          refund.providerRefundId = undefined;
          refund.idempotencyKey = undefined;
          refund.lastError = rpRefund.error_description || 'Refund failed at Razorpay';
          await refund.save();
          newlyFailedIds.add(refund._id.toString());
          refundsFailed += 1;
        } else {
          refundsPendingGateway += 1;
        }
      } catch (err) {
        logger.warn(
          { refundId: refund._id.toString(), err: err?.message },
          'Failed to poll pending refund status from Razorpay',
        );
      }
    }
  }

  // 3. Dispatch pending/failed refunds that do not yet have an active providerRefundId
  const actionableRefunds = await Refund.find({
    status: { $in: ['pending', 'failed'] },
    retryCount: { $lt: MAX_REFUND_RETRIES },
    $or: [{ providerRefundId: { $exists: false } }, { providerRefundId: null }],
  });

  for (const refund of actionableRefunds) {
    if (newlyFailedIds.has(refund._id.toString())) continue;
    const payment = await Payment.findById(refund.paymentId);
    if (!payment || !payment.providerPaymentId) continue;

    // Persist stable key BEFORE calling Razorpay so a lost reply reuses the exact same key
    if (!refund.idempotencyKey) {
      refund.idempotencyKey = `ar-refund-${refund._id.toString()}-${refund.idempotencyAttempt || 1}`;
      await refund.save();
    }

    try {
      const rpRefund = await razorpay.createRefund({
        paymentId: payment.providerPaymentId,
        amountPaise: refund.amountPaise,
        idempotencyKey: refund.idempotencyKey,
        notes: { bookingId: refund.bookingId.toString(), refundId: refund._id.toString() },
      });

      refund.providerRefundId = rpRefund.id;
      refund.lastError = '';

      if (rpRefund.status === 'processed') {
        await applyProcessedRefund(refund, rpRefund.id);
        refundsProcessed += 1;
      } else {
        refund.status = 'pending';
        await refund.save();
        refundsPendingGateway += 1;
      }
    } catch (err) {
      // Lost reply / network error: KEEP idempotencyKey & idempotencyAttempt unchanged!
      refund.status = 'failed';
      refund.retryCount += 1;
      refund.lastError = String(err?.message || 'Refund gateway error').slice(0, 500);
      await refund.save();
      refundsFailed += 1;
    }
  }

  // 4. Alert on refunds that exhausted MAX_REFUND_RETRIES
  const exhaustedRefunds = await Refund.find({
    status: 'failed',
    retryCount: { $gte: MAX_REFUND_RETRIES },
  });
  for (const refund of exhaustedRefunds) {
    manualActionRequired += 1;
    logger.error(
      {
        refundId: refund._id.toString(),
        bookingId: refund.bookingId.toString(),
        paymentId: refund.paymentId.toString(),
        retryCount: refund.retryCount,
        lastError: refund.lastError,
      },
      'MANUAL_ACTION_REQUIRED: Refund exhausted maximum retry attempts',
    );
  }

  return {
    refundsCreated,
    refundsProcessed,
    refundsPendingGateway,
    refundsFailed,
    manualActionRequired,
  };
}

export async function runPaymentReconciliationJob({ razorpay, logger = defaultLogger } = {}) {
  return withJobLock('paymentReconciliation', 4 * 60_000, () =>
    reconcilePaymentsAndRefundsOnce({ razorpay, logger }),
  );
}
