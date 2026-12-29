import mongoose from 'mongoose';
import { Booking } from '../bookings/booking.model.js';
import { SlotAllocation } from '../bookings/slotAllocation.model.js';
import { Payment } from './payment.model.js';
import { Refund } from './refund.model.js';
import { WebhookEvent } from './webhookEvent.model.js';
import { Settlement } from '../settlements/settlement.model.js';
import { ApiError } from '../../utils/ApiError.js';

export function createPaymentService({ razorpay }) {
  async function findOrCreatePendingRefund({ payment, booking, amountPaise, reason, session }) {
    const existing = await Refund.findOne({ paymentId: payment._id }).session(session);
    if (existing) return existing;

    const [refund] = await Refund.create(
      [
        {
          paymentId: payment._id,
          bookingId: booking._id,
          userId: booking.userId,
          amountPaise,
          currency: payment.currency || 'INR',
          status: 'pending',
          reason,
        },
      ],
      { session },
    );
    return refund;
  }

  async function finalizeCapturedPayment({ orderId, paymentId, signature }, now = new Date()) {
    const session = await mongoose.startSession();
    try {
      let outcome;
      await session.withTransaction(async () => {
        const payment = await Payment.findOne({ providerOrderId: orderId })
          .select('+providerSignature')
          .session(session);
        if (!payment) {
          throw ApiError.notFound('Payment order not found', 'PAYMENT_ORDER_NOT_FOUND');
        }

        // Idempotent replay protection
        if (payment.status === 'captured') {
          outcome = { alreadyCaptured: true, payment, refundQueued: false };
          return;
        }

        const booking = await Booking.findById(payment.bookingId).session(session);
        if (!booking) {
          throw ApiError.notFound('Booking not found for payment', 'BOOKING_NOT_FOUND');
        }

        payment.status = 'captured';
        payment.providerPaymentId = paymentId;
        if (signature) payment.providerSignature = signature;
        payment.paidAt = now;
        await payment.save({ session });

        const holdStillValid =
          booking.status === 'pending_payment' &&
          (!booking.holdExpiresAt || booking.holdExpiresAt > now);

        if (holdStillValid) {
          booking.applyStatusTransition('confirmed', {
            by: booking.userId,
            reason: 'Payment captured and verified server-side',
          });
          booking.paymentStatus = 'paid';
          booking.holdExpiresAt = null;
          await booking.save({ session });

          // Create multi-vendor Settlement snapshot (idempotent upsert)
          await Settlement.findOneAndUpdate(
            { bookingId: booking._id },
            {
              $setOnInsert: {
                bookingId: booking._id,
                ownerUserId: booking.ownerUserId,
                ownerProfileId: booking.ownerProfileId,
                grossPaise: booking.pricingSnapshot.totalAmountPaise,
                platformFeePaise: booking.pricingSnapshot.platformFeePaise,
                taxPaise: booking.pricingSnapshot.taxAmountPaise,
                refundedPaise: 0,
                netPayablePaise: booking.pricingSnapshot.ownerNetPaise,
                currency: booking.pricingSnapshot.currency || 'INR',
                status: 'pending',
              },
            },
            { upsert: true, session },
          );

          outcome = { alreadyCaptured: false, confirmed: true, booking, payment, refundQueued: false };
        } else {
          // Point 5: Capture arrived after hold expired or booking was cancelled — NEVER double-book!
          booking.paymentStatus = 'refund_pending';
          await booking.save({ session });

          const refund = await findOrCreatePendingRefund({
            payment,
            booking,
            amountPaise: payment.amountPaise,
            reason: `Late payment capture after booking entered status '${booking.status}'`,
            session,
          });

          outcome = {
            alreadyCaptured: false,
            confirmed: false,
            booking,
            payment,
            refundQueued: true,
            refund,
          };
        }
      });
      return outcome;
    } catch (err) {
      if (err?.code === 112) {
        throw ApiError.conflict(
          'Payment confirmation conflicted with a concurrent update. Please retry.',
          'PAYMENT_CONFIRMATION_CONFLICT',
        );
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  async function markPaymentFailed({ orderId, paymentId, reason = 'Payment failed' }) {
    const session = await mongoose.startSession();
    try {
      let outcome;
      await session.withTransaction(async () => {
        const payment = await Payment.findOne({ providerOrderId: orderId }).session(session);
        if (!payment) {
          outcome = { ignored: true, reason: 'order_not_found' };
          return;
        }

        // Point 4: Never downgrade captured/authorized payment (out-of-order webhook)
        if (!payment.canTransitionTo('failed')) {
          outcome = { ignored: true, reason: 'invalid_transition', status: payment.status };
          return;
        }

        payment.status = 'failed';
        if (paymentId) payment.providerPaymentId = paymentId;
        payment.failureReason = String(reason).slice(0, 500);
        await payment.save({ session });

        const booking = await Booking.findById(payment.bookingId).session(session);
        if (booking && booking.status === 'pending_payment') {
          booking.applyStatusTransition('payment_failed', { reason: payment.failureReason });
          booking.paymentStatus = 'failed';
          booking.holdExpiresAt = null;
          await booking.save({ session });
          await SlotAllocation.deleteMany({
            holderType: 'booking',
            holderId: booking._id,
          }).session(session);
        }

        outcome = { ignored: false, payment };
      });
      return outcome;
    } finally {
      await session.endSession();
    }
  }

  async function markRefundProcessed({ refundId, providerRefundId }) {
    const refund = await Refund.findOne({
      $or: [
        ...(providerRefundId ? [{ providerRefundId }] : []),
        ...(refundId ? [{ _id: refundId }] : []),
      ],
    });
    if (!refund || refund.status === 'processed') {
      return { ignored: true };
    }

    refund.status = 'processed';
    if (providerRefundId) refund.providerRefundId = providerRefundId;
    refund.processedAt = new Date();
    await refund.save();

    const booking = await Booking.findById(refund.bookingId);
    if (booking) {
      const isFullRefund = refund.amountPaise >= booking.pricingSnapshot.totalAmountPaise;
      booking.paymentStatus = isFullRefund ? 'refunded' : 'partially_refunded';
      await booking.save();
    }
    return { ignored: false, refund };
  }

  return {
    async createOrder({ bookingId, user, idempotencyKey }, now = new Date()) {
      const booking = await Booking.findById(bookingId);
      if (!booking) throw ApiError.notFound('Booking not found', 'BOOKING_NOT_FOUND');
      if (!booking.userId.equals(user._id)) {
        throw ApiError.forbidden('You do not own this booking', 'FORBIDDEN_BOOKING');
      }
      if (booking.status !== 'pending_payment') {
        throw ApiError.conflict(
          `Cannot initiate payment for booking in status '${booking.status}'`,
          'INVALID_BOOKING_STATUS',
        );
      }
      if (booking.holdExpiresAt && booking.holdExpiresAt <= now) {
        throw ApiError.conflict('Payment hold has expired. Please rebook.', 'HOLD_EXPIRED');
      }

      // H-3: Return existing active order idempotently before calling Razorpay
      const existing = await Payment.findOne({
        bookingId: booking._id,
        status: { $in: ['created', 'authorized', 'captured'] },
      });
      if (existing) {
        return {
          orderId: existing.providerOrderId,
          amountPaise: existing.amountPaise,
          currency: existing.currency,
          keyId: razorpay.getKeyId(),
          status: existing.status,
          reused: true,
        };
      }

      // Server-side authoritative amount (Point 1)
      const amountPaise = booking.pricingSnapshot.totalAmountPaise;
      const currency = booking.pricingSnapshot.currency || 'INR';

      const order = await razorpay.createOrder({
        amountPaise,
        currency,
        receipt: booking.bookingCode,
        notes: { bookingId: booking._id.toString() },
      });

      try {
        const payment = await Payment.create({
          bookingId: booking._id,
          userId: user._id,
          turfId: booking.turfId,
          ownerUserId: booking.ownerUserId,
          provider: 'razorpay',
          amountPaise,
          currency,
          providerOrderId: order.id,
          status: 'created',
          idempotencyKey,
        });

        return {
          orderId: payment.providerOrderId,
          amountPaise: payment.amountPaise,
          currency: payment.currency,
          keyId: razorpay.getKeyId(),
          status: payment.status,
          reused: false,
        };
      } catch (err) {
        // Parallel race safety (Point 2 / H-3): partial unique index caught duplicate active order
        if (err?.code === 11000) {
          const winner = await Payment.findOne({
            bookingId: booking._id,
            status: { $in: ['created', 'authorized', 'captured'] },
          });
          if (winner) {
            return {
              orderId: winner.providerOrderId,
              amountPaise: winner.amountPaise,
              currency: winner.currency,
              keyId: razorpay.getKeyId(),
              status: winner.status,
              reused: true,
            };
          }
        }
        throw err;
      }
    },

    async verifyCheckoutPayment({ user, bookingId, razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
      const booking = await Booking.findById(bookingId);
      if (!booking) throw ApiError.notFound('Booking not found', 'BOOKING_NOT_FOUND');
      if (!booking.userId.equals(user._id)) {
        throw ApiError.forbidden('You do not own this booking', 'FORBIDDEN_BOOKING');
      }

      const valid = razorpay.verifyPaymentSignature({
        orderId: razorpayOrderId,
        paymentId: razorpayPaymentId,
        signature: razorpaySignature,
      });
      if (!valid) {
        throw ApiError.badRequest('Invalid Razorpay payment signature', undefined, 'INVALID_SIGNATURE');
      }

      return finalizeCapturedPayment({
        orderId: razorpayOrderId,
        paymentId: razorpayPaymentId,
        signature: razorpaySignature,
      });
    },

    async handleWebhook({ rawBody, signature, eventId, eventType, parsedBody }) {
      const valid = razorpay.verifyWebhookSignature(rawBody, signature);
      if (!valid) {
        throw ApiError.badRequest(
          'Invalid webhook signature',
          undefined,
          'INVALID_WEBHOOK_SIGNATURE',
        );
      }

      if (!eventId || !eventType) {
        throw ApiError.badRequest('Missing webhook event metadata', undefined, 'INVALID_WEBHOOK');
      }

      let webhookRecord;
      try {
        webhookRecord = await WebhookEvent.create({
          provider: 'razorpay',
          eventId,
          eventType,
          status: 'received',
          payload: parsedBody,
        });
      } catch (err) {
        if (err?.code === 11000) {
          return { duplicate: true, eventId };
        }
        throw err;
      }

      try {
        let result = { handled: false };
        const paymentEntity = parsedBody?.payload?.payment?.entity;
        const refundEntity = parsedBody?.payload?.refund?.entity;

        if (eventType === 'payment.captured' && paymentEntity?.order_id && paymentEntity?.id) {
          result = await finalizeCapturedPayment({
            orderId: paymentEntity.order_id,
            paymentId: paymentEntity.id,
          });
        } else if (eventType === 'payment.failed' && paymentEntity?.order_id) {
          result = await markPaymentFailed({
            orderId: paymentEntity.order_id,
            paymentId: paymentEntity.id,
            reason: paymentEntity.error_description || 'Payment failed',
          });
        } else if (eventType === 'refund.processed' && refundEntity?.id) {
          result = await markRefundProcessed({
            providerRefundId: refundEntity.id,
          });
        }

        webhookRecord.status = 'processed';
        webhookRecord.processedAt = new Date();
        await webhookRecord.save();

        return { duplicate: false, eventId, eventType, result };
      } catch (err) {
        webhookRecord.status = 'failed';
        webhookRecord.error = String(err?.message || 'Webhook processing error').slice(0, 1000);
        await webhookRecord.save();
        throw err;
      }
    },

    async getByBooking(bookingId, viewer) {
      const booking = await Booking.findById(bookingId).select('_id userId ownerUserId paymentStatus');
      if (!booking) throw ApiError.notFound('Booking not found', 'BOOKING_NOT_FOUND');

      const viewerId = viewer._id.toString();
      const allowed =
        booking.userId.toString() === viewerId ||
        booking.ownerUserId.toString() === viewerId ||
        viewer.role === 'admin';
      if (!allowed) {
        throw ApiError.forbidden('You do not have access to this payment', 'FORBIDDEN_PAYMENT');
      }

      const [payments, refunds] = await Promise.all([
        Payment.find({ bookingId }).sort({ createdAt: -1 }),
        Refund.find({ bookingId }).sort({ createdAt: -1 }),
      ]);

      return { paymentStatus: booking.paymentStatus, payments, refunds };
    },
  };
}
