import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { ApiError } from '../utils/ApiError.js';

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';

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

  function requireApiCredentials() {
    if (!keyId || !keySecret) {
      throw ApiError.internal(
        'Razorpay is not configured: RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are required',
        'RAZORPAY_NOT_CONFIGURED',
      );
    }
    return { keyId, keySecret };
  }

  function requireApiClient() {
    const creds = requireApiCredentials();
    return new Razorpay({ key_id: creds.keyId, key_secret: creds.keySecret });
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

    async fetchPayment(paymentId) {
      const client = requireApiClient();
      return client.payments.fetch(paymentId);
    },

    async fetchRefund(paymentId, refundId) {
      const client = requireApiClient();
      return client.payments.fetchRefund(paymentId, refundId);
    },

    /**
     * Calls Razorpay refund API directly via fetch because razorpay Node SDK's
     * internal allowedHeaders strips X-Refund-Idempotency.
     */
    async createRefund({ paymentId, amountPaise, idempotencyKey, notes = {} }) {
      const creds = requireApiCredentials();
      const basicAuth = Buffer.from(`${creds.keyId}:${creds.keySecret}`, 'utf8').toString('base64');

      const headers = {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/json',
      };
      if (idempotencyKey) {
        headers['X-Refund-Idempotency'] = String(idempotencyKey);
      }

      const response = await fetch(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(paymentId)}/refund`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ amount: amountPaise, notes }),
      });

      const body = await response.json();
      if (!response.ok) {
        const message = body?.error?.description || `Razorpay refund request failed (${response.status})`;
        throw new Error(message);
      }

      return {
        id: body.id,
        amount: body.amount,
        status: body.status,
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
