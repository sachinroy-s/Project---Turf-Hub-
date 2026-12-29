import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { ApiError } from '../utils/ApiError.js';

/**
 * Constant-time HMAC-SHA256 signature verification helper.
 */
export function verifyHmacSha256(payload, secret, signature) {
  if (!secret || !signature || typeof signature !== 'string') return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(signature, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Real Razorpay SDK adapter (test/live mode controlled via RAZORPAY_KEY_ID/SECRET).
 * Fails clearly whenever required credentials are missing. No mock fallbacks in production.
 */
export function createRazorpayAdapter(razorpayConfig = {}) {
  const { keyId, keySecret, webhookSecret } = razorpayConfig;

  function requireApiClient() {
    if (!keyId || !keySecret) {
      throw ApiError.internal(
        'Razorpay is not configured: RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are required',
        'RAZORPAY_NOT_CONFIGURED',
      );
    }
    return new Razorpay({ key_id: keyId, key_secret: keySecret });
  }

  function requireWebhookSecret() {
    if (!webhookSecret) {
      throw ApiError.internal(
        'Razorpay webhook secret is not configured: RAZORPAY_WEBHOOK_SECRET is required',
        'RAZORPAY_WEBHOOK_NOT_CONFIGURED',
      );
    }
    return webhookSecret;
  }

  return {
    getKeyId() {
      if (!keyId) {
        throw ApiError.internal(
          'Razorpay is not configured: RAZORPAY_KEY_ID is required',
          'RAZORPAY_NOT_CONFIGURED',
        );
      }
      return keyId;
    },

    async createOrder({ amountPaise, currency = 'INR', receipt, notes = {} }) {
      const client = requireApiClient();
      const order = await client.orders.create({
        amount: amountPaise,
        currency,
        receipt,
        notes,
      });
      return {
        id: order.id,
        amount: order.amount,
        currency: order.currency,
        status: order.status,
      };
    },

    async createRefund({ paymentId, amountPaise, notes = {} }) {
      const client = requireApiClient();
      const refund = await client.payments.refund(paymentId, {
        amount: amountPaise,
        notes,
      });
      return {
        id: refund.id,
        amount: refund.amount,
        status: refund.status,
      };
    },

    verifyPaymentSignature({ orderId, paymentId, signature }) {
      if (!keySecret) {
        throw ApiError.internal(
          'Razorpay is not configured: RAZORPAY_KEY_SECRET is required',
          'RAZORPAY_NOT_CONFIGURED',
        );
      }
      return verifyHmacSha256(`${orderId}|${paymentId}`, keySecret, signature);
    },

    verifyWebhookSignature(rawBody, signature) {
      const secret = requireWebhookSecret();
      return verifyHmacSha256(rawBody, secret, signature);
    },
  };
}
