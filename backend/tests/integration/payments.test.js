import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { createRazorpayAdapter } from '../../src/config/razorpay.js';
import { createApp } from '../../src/app.js';
import {
  Booking,
  Category,
  MODELS,
  OwnerProfile,
  Payment,
  PlatformSetting,
  Refund,
  Settlement,
  SlotAllocation,
  Turf,
  User,
  WebhookEvent,
  initAllModelIndexes,
} from '../../src/modules/index.js';
import { runExpirePendingBookingsJob } from '../../src/jobs/expirePendingBookings.job.js';
import { runPaymentReconciliationJob } from '../../src/jobs/paymentReconciliation.job.js';
import { getDayOfWeek, getLocalTodayString } from '../../src/utils/timezone.js';

let replSet;
const TEST_KEY_ID = 'rzp_test_arenareserve';
const TEST_KEY_SECRET = 'test_key_secret_arena_reserve_12345';
const TEST_WEBHOOK_SECRET = 'test_webhook_secret_arena_reserve_12345';

function futureDateString(daysFromToday = 2) {
  const target = new Date(Date.now() + daysFromToday * 24 * 60 * 60 * 1000);
  return getLocalTodayString('Asia/Kolkata', target);
}

const FUTURE_DATE = futureDateString(2);

function makeConfig(overrides = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    PORT: '5000',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/arena_reserve_test',
    CORS_ORIGINS: 'http://localhost:5173',
    AUTH_RATE_LIMIT_MAX: '500',
    RATE_LIMIT_MAX: '1000',
    BCRYPT_ROUNDS: '4',
    JWT_ACCESS_SECRET: 'test-access-secret-value-at-least-32-chars',
    JWT_REFRESH_SECRET: 'test-refresh-secret-value-at-least-32-chars',
    RAZORPAY_KEY_ID: TEST_KEY_ID,
    RAZORPAY_KEY_SECRET: TEST_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
    ...overrides,
  });
}

function signHmac(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function makeMockRazorpay({
  failRefundAttempts = 0,
  refundStatus = 'processed',
  fetchedPaymentOverride = null,
} = {}) {
  let orderSeq = 0;
  let refundSeq = 0;
  let refundAttemptsLeft = failRefundAttempts;

  const createdOrders = [];
  const createdRefunds = [];
  const orderAmounts = new Map();

  return {
    createdOrders,
    createdRefunds,
    getKeyId() {
      return TEST_KEY_ID;
    },
    async createOrder({ amountPaise, currency = 'INR' }) {
      await new Promise((r) => setTimeout(r, 15));
      orderSeq += 1;
      const order = {
        id: `order_mock_${orderSeq}`,
        amount: amountPaise,
        currency,
        status: 'created',
      };
      createdOrders.push(order);
      orderAmounts.set(order.id, amountPaise);
      return order;
    },
    async fetchPayment(paymentId) {
      if (fetchedPaymentOverride) return fetchedPaymentOverride;
      const lastOrder = createdOrders[createdOrders.length - 1];
      return {
        id: paymentId,
        order_id: lastOrder?.id,
        amount: lastOrder ? orderAmounts.get(lastOrder.id) : 120000,
        currency: 'INR',
        status: 'captured',
      };
    },
    async createRefund({ paymentId, amountPaise, idempotencyKey }) {
      if (refundAttemptsLeft > 0) {
        refundAttemptsLeft -= 1;
        throw new Error('Transient Razorpay refund gateway error');
      }
      refundSeq += 1;
      const refund = {
        id: `rfnd_mock_${refundSeq}`,
        paymentId,
        amount: amountPaise,
        idempotencyKey,
        status: refundStatus,
      };
      createdRefunds.push(refund);
      return refund;
    },
    verifyPaymentSignature({ orderId, paymentId, signature }) {
      return signature === signHmac(`${orderId}|${paymentId}`, TEST_KEY_SECRET);
    },
    verifyWebhookSignature(rawBody, signature) {
      return signature === signHmac(rawBody, TEST_WEBHOOK_SECRET);
    },
  };
}

async function loginAs(app, { name, email, role }) {
  const password = 'Password123';
  const passwordHash = await bcrypt.hash(password, 4);
  const user = await User.create({
    name,
    email,
    passwordHash,
    role,
    isEmailVerified: true,
    status: 'active',
  });
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password });
  return { agent, user };
}

async function seedTurfAndHold(app, startTime = '18:00', endTime = '19:00') {
  const { agent: owner, user: ownerUser } = await loginAs(app, {
    name: 'Owner Pay',
    email: `opay-${Math.random().toString(36).slice(2, 6)}@arena.in`,
    role: 'owner',
  });
  const ownerProfile = await OwnerProfile.create({
    userId: ownerUser._id,
    businessName: 'Pay Arena',
    businessEmail: 'pay@arena.in',
    businessPhone: '+919876543210',
    verificationStatus: 'approved',
  });
  const category = await Category.create({
    name: `Football-${Math.random().toString(36).slice(2, 6)}`,
    slug: `football-${Math.random().toString(36).slice(2, 6)}`,
  });
  const dow = getDayOfWeek(FUTURE_DATE);
  const turf = await Turf.create({
    ownerUserId: ownerUser._id,
    ownerProfileId: ownerProfile._id,
    name: 'Pay Test Turf',
    slug: `pay-test-turf-${Math.random().toString(36).slice(2, 6)}`,
    description: 'Turf for payment integration tests.',
    categories: [category._id],
    surfaceType: 'artificial_grass',
    location: {
      address: 'MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      timezone: 'Asia/Kolkata',
      geo: { type: 'Point', coordinates: [77.6, 12.97] },
    },
    pricing: { basePricePerSlotPaise: 120000, currency: 'INR' },
    operatingHours: {
      slotDurationMinutes: 60,
      schedule: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        dayOfWeek,
        isOpen: dayOfWeek === dow,
        openTime: '06:00',
        closeTime: '23:00',
      })),
    },
    cancellationPolicy: {
      freeCancelHoursBefore: 24,
      partialRefundPercent: 50,
      noRefundHoursBefore: 6,
    },
    approvalStatus: 'approved',
    isActive: true,
  });

  await PlatformSetting.findOneAndUpdate(
    { key: 'global' },
    {
      $setOnInsert: {
        key: 'global',
        platformFeePercent: 5,
        taxPercent: 0,
        bookingHoldMinutes: 10,
        maxAdvanceBookingDays: 30,
        maxActiveHoldsPerUser: 2,
      },
    },
    { upsert: true },
  );

  const { agent: player, user: playerUser } = await loginAs(app, {
    name: 'Player Pay',
    email: `ppay-${Math.random().toString(36).slice(2, 6)}@arena.in`,
    role: 'customer',
  });

  const hold = await player.post('/api/v1/bookings').send({
    turfId: turf._id.toString(),
    date: FUTURE_DATE,
    startTime,
    endTime,
  });
  expect(hold.status).toBe(201);
  return { owner, ownerUser, player, playerUser, turf, booking: hold.body.data.booking };
}

function sendWebhook(app, { eventId, eventType, payloadObj, secret = TEST_WEBHOOK_SECRET }) {
  const rawBody = JSON.stringify({ event: eventType, payload: payloadObj });
  const signature = signHmac(rawBody, secret);
  return request(app)
    .post('/api/v1/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-event-id', eventId)
    .set('x-razorpay-signature', signature)
    .send(rawBody);
}

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await initAllModelIndexes();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(Object.values(MODELS).map((model) => model.deleteMany({})));
});

describe('Arena Reserve Phase 7 — Payment Integration & Hardening', () => {
  it('fails clearly when real Razorpay adapter is missing credentials', async () => {
    const adapter = createRazorpayAdapter({});
    expect(() => adapter.getKeyId()).toThrow(/RAZORPAY_KEY_ID/i);
    await expect(adapter.createOrder({ amountPaise: 100000 })).rejects.toThrow(
      /RAZORPAY_KEY_ID/i,
    );
    expect(() => adapter.verifyWebhookSignature('{}', 'abc')).toThrow(/RAZORPAY_WEBHOOK_SECRET/i);
  });

  it('fix 3: real Razorpay adapter sends X-Refund-Idempotency header on refund requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'rfnd_real_1', amount: 120000, status: 'pending' }),
    });

    const adapter = createRazorpayAdapter({
      keyId: TEST_KEY_ID,
      keySecret: TEST_KEY_SECRET,
      webhookSecret: TEST_WEBHOOK_SECRET,
    });

    const res = await adapter.createRefund({
      paymentId: 'pay_real_1',
      amountPaise: 120000,
      idempotencyKey: 'rfnd-key-stable-123',
      notes: { bookingId: 'b1' },
    });

    expect(res.status).toBe('pending');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, options] = fetchSpy.mock.calls[0];
    expect(url).toContain('/payments/pay_real_1/refund');
    expect(options.headers['X-Refund-Idempotency']).toBe('rfnd-key-stable-123');
  });

  it('fix 1: payment.failed keeps order and hold open; later capture on same order confirms booking', async () => {
    const razorpay = makeMockRazorpay();
    const app = createApp(makeConfig(), { razorpay });
    const { player, booking } = await seedTurfAndHold(app);

    const orderRes = await player
      .post('/api/v1/payments/create-order')
      .send({ bookingId: booking._id });
    const orderId = orderRes.body.data.orderId;

    const failEvt = await sendWebhook(app, {
      eventId: 'evt_fail_1',
      eventType: 'payment.failed',
      payloadObj: {
        payment: {
          entity: { id: 'pay_attempt_1', order_id: orderId, error_description: 'UPI declined' },
        },
      },
    });
    expect(failEvt.status).toBe(200);

    // Booking hold, SlotAllocation, and Payment order MUST stay open
    expect((await Booking.findById(booking._id)).status).toBe('pending_payment');
    expect(await SlotAllocation.countDocuments({ holderId: booking._id })).toBeGreaterThan(0);
    expect((await Payment.findOne({ providerOrderId: orderId })).status).toBe('created');

    // Later capture on same order confirms booking
    const capEvt = await sendWebhook(app, {
      eventId: 'evt_cap_retry',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_attempt_2', order_id: orderId } } },
    });
    expect(capEvt.status).toBe(200);
    expect((await Booking.findById(booking._id)).status).toBe('confirmed');
    expect((await Booking.findById(booking._id)).paymentStatus).toBe('paid');
  });

  it('fix 2: reprocesses failed or interrupted webhook events on redelivery', async () => {
    const razorpay = makeMockRazorpay();
    const app = createApp(makeConfig(), { razorpay });
    const { player, booking } = await seedTurfAndHold(app);

    const orderRes = await player
      .post('/api/v1/payments/create-order')
      .send({ bookingId: booking._id });
    const orderId = orderRes.body.data.orderId;

    // Seed an interrupted/failed WebhookEvent with same eventId
    await WebhookEvent.create({
      provider: 'razorpay',
      eventId: 'evt_retry_me',
      eventType: 'payment.captured',
      status: 'failed',
      payload: {},
      error: 'Simulated transient DB outage',
    });

    const redelivery = await sendWebhook(app, {
      eventId: 'evt_retry_me',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_redeliver_1', order_id: orderId } } },
    });
    expect(redelivery.status).toBe(200);
    expect(redelivery.body.data.duplicate).toBe(false);
    expect((await WebhookEvent.findOne({ eventId: 'evt_retry_me' })).status).toBe('processed');
    expect((await Booking.findById(booking._id)).status).toBe('confirmed');
  });

  it('fix 4: /verify fetches payment from Razorpay and rejects uncaptured, wrong order, wrong amount, or wrong booking', async () => {
    const badFetchRazorpay = makeMockRazorpay({
      fetchedPaymentOverride: {
        id: 'pay_auth_only',
        order_id: 'order_mock_1',
        amount: 120000,
        status: 'authorized',
      },
    });
    const app = createApp(makeConfig(), { razorpay: badFetchRazorpay });
    const { player, booking } = await seedTurfAndHold(app);

    const orderRes = await player
      .post('/api/v1/payments/create-order')
      .send({ bookingId: booking._id });
    const orderId = orderRes.body.data.orderId;
    const sig = signHmac(`${orderId}|pay_auth_only`, TEST_KEY_SECRET);

    const notCaptured = await player.post('/api/v1/payments/verify').send({
      bookingId: booking._id,
      razorpayOrderId: orderId,
      razorpayPaymentId: 'pay_auth_only',
      razorpaySignature: sig,
    });
    expect(notCaptured.status).toBe(400);
    expect(notCaptured.body.code).toBe('PAYMENT_NOT_CAPTURED');
    expect((await Booking.findById(booking._id)).status).toBe('pending_payment');

    // Wrong bookingId mismatch
    const other = await seedTurfAndHold(app, '19:00', '20:00');
    const wrongBooking = await player.post('/api/v1/payments/verify').send({
      bookingId: other.booking._id,
      razorpayOrderId: orderId,
      razorpayPaymentId: 'pay_auth_only',
      razorpaySignature: sig,
    });
    expect([403, 400, 404]).toContain(wrongBooking.status);
  });

  it('fix 5: signed webhook route is exempt from global rate limiter', async () => {
    const razorpay = makeMockRazorpay();
    const app = createApp(makeConfig({ RATE_LIMIT_MAX: '2' }), { razorpay });

    // Exhaust global limiter on /api/v1/health
    await request(app).get('/api/v1/health');
    await request(app).get('/api/v1/health');
    const limited = await request(app).get('/api/v1/health');
    expect(limited.status).toBe(429);

    // Webhook must still pass through (not 429)
    const hook = await sendWebhook(app, {
      eventId: 'evt_after_rl',
      eventType: 'unknown.event',
      payloadObj: {},
    });
    expect(hook.status).toBe(200);
  });

  it('fix 7: marks refund processed only when Razorpay returns processed, and handles refund.processed/refund.failed', async () => {
    const razorpay = makeMockRazorpay({ refundStatus: 'pending' });
    const app = createApp(makeConfig(), { razorpay });
    const { owner, player, booking } = await seedTurfAndHold(app);

    const orderRes = await player
      .post('/api/v1/payments/create-order')
      .send({ bookingId: booking._id });
    const orderId = orderRes.body.data.orderId;

    await sendWebhook(app, {
      eventId: 'evt_cap_rfnd_pend',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_rfnd_pend', order_id: orderId } } },
    });

    await owner.patch(`/api/v1/bookings/${booking._id}/cancel`).send({
      reason: 'Storm closure',
    });

    // Razorpay returns 'pending' -> Refund MUST remain 'pending' and Booking MUST remain 'refund_pending'
    await runPaymentReconciliationJob({ razorpay });
    const rfnd = await Refund.findOne({ bookingId: booking._id });
    expect(rfnd.status).toBe('pending');
    expect(rfnd.providerRefundId).toBe('rfnd_mock_1');
    expect((await Booking.findById(booking._id)).paymentStatus).toBe('refund_pending');

    // refund.failed marks it failed
    await sendWebhook(app, {
      eventId: 'evt_rfnd_failed',
      eventType: 'refund.failed',
      payloadObj: { refund: { entity: { id: 'rfnd_mock_1' } } },
    });
    expect((await Refund.findById(rfnd._id)).status).toBe('failed');

    // refund.processed marks it processed and booking refunded
    await sendWebhook(app, {
      eventId: 'evt_rfnd_proc',
      eventType: 'refund.processed',
      payloadObj: { refund: { entity: { id: 'rfnd_mock_1' } } },
    });
    expect((await Refund.findById(rfnd._id)).status).toBe('processed');
    expect((await Booking.findById(booking._id)).paymentStatus).toBe('refunded');
  });

  it('keeps idempotency, late capture refund, and reconciliation retry working together', async () => {
    const razorpay = makeMockRazorpay({ failRefundAttempts: 1, refundStatus: 'processed' });
    const app = createApp(makeConfig(), { razorpay });
    const { player, booking } = await seedTurfAndHold(app);

    const results = await Promise.all(
      [1, 2, 3].map(() =>
        player.post('/api/v1/payments/create-order').send({ bookingId: booking._id }),
      ),
    );
    expect(new Set(results.map((r) => r.body.data.orderId)).size).toBe(1);
    const orderId = results[0].body.data.orderId;

    // Expire hold, then receive late capture -> queues full refund
    await Booking.updateOne(
      { _id: booking._id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } },
    );
    await runExpirePendingBookingsJob();

    await sendWebhook(app, {
      eventId: 'evt_late_cap',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_late_1', order_id: orderId } } },
    });
    expect((await Booking.findById(booking._id)).status).toBe('expired');
    expect((await Booking.findById(booking._id)).paymentStatus).toBe('refund_pending');

    // First attempt fails transiently; second succeeds; third does nothing
    await runPaymentReconciliationJob({ razorpay });
    expect((await Refund.findOne({ bookingId: booking._id })).status).toBe('failed');
    await runPaymentReconciliationJob({ razorpay });
    expect((await Refund.findOne({ bookingId: booking._id })).status).toBe('processed');
    expect((await Booking.findById(booking._id)).paymentStatus).toBe('refunded');
    expect(await Settlement.countDocuments({ bookingId: booking._id })).toBe(0);
    await runPaymentReconciliationJob({ razorpay });
    expect(razorpay.createdRefunds).toHaveLength(1);
  });

  it('polls pending refunds with providerRefundId, rotates key ONLY on confirmed failure, and logs manual action after 5 failures', async () => {
    const sentKeys = [];
    const loggedErrors = [];
    const logger = {
      error: (obj, msg) => loggedErrors.push({ obj, msg }),
      warn: () => {},
      info: () => {},
      debug: () => {},
    };

    let fetchRefundState = 'processed';
    let shouldLoseReply = false;
    let orderSeq = 0;
    let refundSeq = 0;

    const razorpay = {
      getKeyId: () => TEST_KEY_ID,
      async createOrder({ amountPaise, currency = 'INR' }) {
        orderSeq += 1;
        return { id: `order_stuck_${orderSeq}`, amount: amountPaise, currency, status: 'created' };
      },
      async fetchPayment(paymentId) {
        return { id: paymentId, order_id: `order_stuck_${orderSeq}`, amount: 120000, status: 'captured' };
      },
      async createRefund({ amountPaise, idempotencyKey }) {
        sentKeys.push(idempotencyKey);
        if (shouldLoseReply) {
          throw new Error('ECONNRESET lost reply');
        }
        refundSeq += 1;
        return { id: `rfnd_stuck_${refundSeq}`, amount: amountPaise, status: 'pending' };
      },
      async fetchRefund(_paymentId, refundId) {
        return { id: refundId, amount: 120000, status: fetchRefundState };
      },
      verifyPaymentSignature: ({ orderId, paymentId, signature }) =>
        signature === signHmac(`${orderId}|${paymentId}`, TEST_KEY_SECRET),
      verifyWebhookSignature: (rawBody, signature) =>
        signature === signHmac(rawBody, TEST_WEBHOOK_SECRET),
    };

    const app = createApp(makeConfig(), { razorpay });
    const { owner, player, booking } = await seedTurfAndHold(app);

    const orderRes = await player
      .post('/api/v1/payments/create-order')
      .send({ bookingId: booking._id });
    const orderId = orderRes.body.data.orderId;

    await sendWebhook(app, {
      eventId: 'evt_cap_stuck',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_stuck_1', order_id: orderId } } },
    });
    await owner.patch(`/api/v1/bookings/${booking._id}/cancel`).send({ reason: 'Rain' });

    // 1. Poll pending refund -> Razorpay returns 'pending' then 'failed' (confirmed failure)
    await runPaymentReconciliationJob({ razorpay, logger });
    const r1 = await Refund.findOne({ bookingId: booking._id });
    expect(r1.status).toBe('pending');
    expect(r1.providerRefundId).toBe('rfnd_stuck_1');
    const firstKey = sentKeys[0];
    expect(firstKey).toBeTruthy();

    fetchRefundState = 'failed';
    await runPaymentReconciliationJob({ razorpay, logger });
    const afterConfirmedFail = await Refund.findById(r1._id);
    expect(afterConfirmedFail.status).toBe('failed');
    expect(afterConfirmedFail.retryCount).toBe(1);

    // 2. Retry after confirmed failure MUST use a NEW idempotency key;
    //    if reply is lost, the NEXT retry MUST keep the same key!
    shouldLoseReply = true;
    await runPaymentReconciliationJob({ razorpay, logger }); // attempt 2 lost reply
    const keyAfterConfirmedFail = sentKeys[1];
    expect(keyAfterConfirmedFail).not.toBe(firstKey);

    await runPaymentReconciliationJob({ razorpay, logger }); // attempt 3 after lost reply -> SAME key
    expect(sentKeys[2]).toBe(keyAfterConfirmedFail);

    // 3. Exhaust remaining retries -> logs error requiring manual action
    await runPaymentReconciliationJob({ razorpay, logger });
    await runPaymentReconciliationJob({ razorpay, logger });
    await runPaymentReconciliationJob({ razorpay, logger });
    expect(loggedErrors.some((e) => /MANUAL_ACTION_REQUIRED/i.test(e.msg))).toBe(true);
    const exhausted = await Refund.findById(r1._id);
    expect(exhausted.retryCount).toBeGreaterThanOrEqual(5);

    // 4. Verify polling a pending refund with status 'processed' updates Refund, Booking & Settlement
    const { owner: o2, player: p2, booking: b2 } = await seedTurfAndHold(app, '20:00', '21:00');
    const ord2 = await p2.post('/api/v1/payments/create-order').send({ bookingId: b2._id });
    await sendWebhook(app, {
      eventId: 'evt_cap_stuck_2',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_stuck_2', order_id: ord2.body.data.orderId } } },
    });
    await o2.patch(`/api/v1/bookings/${b2._id}/cancel`).send({ reason: 'Lighting issue' });

    shouldLoseReply = false;
    fetchRefundState = 'processed';
    await runPaymentReconciliationJob({ razorpay, logger }); // creates pending refund with providerRefundId
    await runPaymentReconciliationJob({ razorpay, logger }); // polls -> processed!

    expect((await Refund.findOne({ bookingId: b2._id })).status).toBe('processed');
    expect((await Booking.findById(b2._id)).paymentStatus).toBe('refunded');
    expect((await Settlement.findOne({ bookingId: b2._id })).status).toBe('clawback');
  });
});
