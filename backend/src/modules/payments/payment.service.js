import mongoose from 'mongoose';
import { Booking } from '../bookings/booking.model.js';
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
          // Capture arrived after hold expired or booking was cancelled — NEVER double-book!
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

  /**
   * Fix 1: payment.failed must NOT cancel the booking or release the slot.
   * Record the failure reason on Payment while keeping the order ('created')
   * and booking hold ('pending_payment') open until holdExpiresAt.
   */
  async function recordPaymentAttemptFailure({ orderId, reason = 'Payment failed' }) {
    const payment = await Payment.findOne({ providerOrderId: orderId });
    if (!payment) {
      return { ignored: true, reason: 'order_not_found' };
    }
    if (payment.status === 'captured' || payment.status === 'authorized') {
      return { ignored: true, reason: 'already_settled', status: payment.status };
    }

    payment.failureReason = String(reason).slice(0, 500);
    await payment.save();
    return { ignored: false, keptOpen: true, payment };
  }

  async function markRefundProcessed({ refundId, providerRefundId }) {
    const refund = await Refund.findOne({
      $or: [
        ...(providerRefundId
          ? [{ providerRefundId }, { failedProviderRefundIds: providerRefundId }]
          : []),
        ...(refundId ? [{ _id: refundId }] : []),
      ],
    });
    if (!refund || refund.status === 'processed') {
      return { ignored: true };
    }

    refund.status = 'processed';
    if (providerRefundId) refund.providerRefundId = providerRefundId;
    refund.processedAt = new Date();
    refund.lastError = '';
    await refund.save();

    const booking = await Booking.findById(refund.bookingId);
    if (booking) {
      const isFullRefund = refund.amountPaise >= booking.pricingSnapshot.totalAmountPaise;
      booking.paymentStatus = isFullRefund ? 'refunded' : 'partially_refunded';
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
            ...(isFullRefund ? { status: 'clawback' } : {}),
          },
        },
      );
    }
    return { ignored: false, refund };
  }

  async function markRefundFailed({ refundId, providerRefundId, reason = 'Refund failed at gateway' }) {
    const refund = await Refund.findOne({
      $or: [
        ...(providerRefundId ? [{ providerRefundId }] : []),
        ...(refundId ? [{ _id: refundId }] : []),
      ],
    });
    if (!refund || refund.status === 'processed') {
      return { ignored: true };
    }

    refund.status = 'failed';
    refund.retryCount += 1;
    // Confirmed failure at Razorpay: archive failed ID and rotate idempotency key
    if (refund.providerRefundId && !refund.failedProviderRefundIds.includes(refund.providerRefundId)) {
      refund.failedProviderRefundIds.push(refund.providerRefundId);
    }
    refund.idempotencyAttempt = (refund.idempotencyAttempt || 1) + 1;
    refund.providerRefundId = undefined;
    refund.idempotencyKey = undefined;
    refund.lastError = String(reason).slice(0, 500);
    await refund.save();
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

    /**
     * Fix 4: Verify signature, confirm order belongs to booking, AND fetch payment
     * from Razorpay to verify status === 'captured', order_id, and exact amountPaise.
     */
    async verifyCheckoutPayment({
      user,
      bookingId,
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
    }) {
      const booking = await Booking.findById(bookingId);
      if (!booking) throw ApiError.notFound('Booking not found', 'BOOKING_NOT_FOUND');
      if (!booking.userId.equals(user._id)) {
        throw ApiError.forbidden('You do not own this booking', 'FORBIDDEN_BOOKING');
      }

      const paymentRecord = await Payment.findOne({ providerOrderId: razorpayOrderId });
      if (!paymentRecord || !paymentRecord.bookingId.equals(booking._id)) {
        throw ApiError.badRequest(
          'Payment order does not belong to the specified booking',
          undefined,
          'ORDER_BOOKING_MISMATCH',
        );
      }

      const valid = razorpay.verifyPaymentSignature({
        orderId: razorpayOrderId,
        paymentId: razorpayPaymentId,
        signature: razorpaySignature,
      });
      if (!valid) {
        throw ApiError.badRequest('Invalid Razorpay payment signature', undefined, 'INVALID_SIGNATURE');
      }

      const fetched = await razorpay.fetchPayment(razorpayPaymentId);
      if (!fetched || fetched.status !== 'captured') {
        throw ApiError.badRequest(
          'Payment has not been captured by Razorpay',
          undefined,
          'PAYMENT_NOT_CAPTURED',
        );
      }
      if (fetched.order_id !== razorpayOrderId) {
        throw ApiError.badRequest(
          'Fetched payment order does not match provided order ID',
          undefined,
          'PAYMENT_ORDER_MISMATCH',
        );
      }
      if (fetched.amount !== booking.pricingSnapshot.totalAmountPaise) {
        throw ApiError.badRequest(
          'Fetched payment amount does not match booking total',
          undefined,
          'PAYMENT_AMOUNT_MISMATCH',
        );
      }

      return finalizeCapturedPayment({
        orderId: razorpayOrderId,
        paymentId: razorpayPaymentId,
        signature: razorpaySignature,
      });
    },

    /**
     * Fix 2: A webhook event is duplicate ONLY if status === 'processed'.
     * Failed or interrupted ('received') events are reprocessed on redelivery.
     */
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

      let webhookRecord = await WebhookEvent.findOne({ provider: 'razorpay', eventId });
      if (webhookRecord) {
        if (webhookRecord.status === 'processed') {
          return { duplicate: true, eventId };
        }
        webhookRecord.eventType = eventType;
        webhookRecord.payload = parsedBody;
        webhookRecord.status = 'received';
        webhookRecord.error = '';
        await webhookRecord.save();
      } else {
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
            const existing = await WebhookEvent.findOne({ provider: 'razorpay', eventId });
            if (existing?.status === 'processed') {
              return { duplicate: true, eventId };
            }
            webhookRecord = existing;
          } else {
            throw err;
          }
        }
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
          result = await recordPaymentAttemptFailure({
            orderId: paymentEntity.order_id,
            reason: paymentEntity.error_description || 'Payment failed',
          });
        } else if (eventType === 'refund.processed' && refundEntity?.id) {
          result = await markRefundProcessed({
            providerRefundId: refundEntity.id,
          });
        } else if (eventType === 'refund.failed' && refundEntity?.id) {
          result = await markRefundFailed({
            providerRefundId: refundEntity.id,
            reason: refundEntity.error_description || 'Refund failed at gateway',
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
