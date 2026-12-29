import { sendSuccess } from '../../utils/ApiResponse.js';

export function createPaymentController({ paymentService }) {
  return {
    createOrder: async (req, res) => {
      const idempotencyKey = req.get('Idempotency-Key') || undefined;
      const data = await paymentService.createOrder({
        bookingId: req.body.bookingId,
        user: req.user,
        idempotencyKey,
      });
      return sendSuccess(res, {
        message: data.reused ? 'Existing payment order retrieved' : 'Payment order created',
        data,
      });
    },

    verify: async (req, res) => {
      const data = await paymentService.verifyCheckoutPayment({
        user: req.user,
        ...req.body,
      });
      return sendSuccess(res, {
        message: data.refundQueued
          ? 'Payment received after slot expired/cancelled; full refund queued.'
          : 'Payment verified and booking confirmed',
        data,
      });
    },

    webhook: async (req, res) => {
      const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body || '');
      let parsedBody = {};
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = {};
      }

      const data = await paymentService.handleWebhook({
        rawBody,
        signature: req.get('x-razorpay-signature'),
        eventId: req.get('x-razorpay-event-id'),
        eventType: parsedBody.event,
        parsedBody,
      });

      return sendSuccess(res, { message: 'Webhook processed', data });
    },

    getByBooking: async (req, res) => {
      const data = await paymentService.getByBooking(req.params.bookingId, req.user);
      return sendSuccess(res, { message: 'Payment status retrieved', data });
    },
  };
}
