import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { getDayOfWeek } from '../../src/utils/timezone.js';

let replSet;
const FUTURE_DATE = '2026-12-31';
const TEST_KEY_ID = 'rzp_test_arenareserve';
const TEST_KEY_SECRET = 'test_key_secret_arena_reserve_12345';
const TEST_WEBHOOK_SECRET = 'test_webhook_secret_arena_reserve_12345';

function makeConfig() {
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
  });
}

function signHmac(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function makeMockRazorpay({ failRefundAttempts = 0 } = {}) {
  let orderSeq = 0;
  let refundSeq = 0;
  let refundAttemptsLeft = failRefundAttempts;

  const createdOrders = [];
  const createdRefunds = [];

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
      return order;
    },
    async createRefund({ paymentId, amountPaise }) {
      if (refundAttemptsLeft > 0) {
        refundAttemptsLeft -= 1;
        throw new Error('Transient Razorpay refund gateway error');
      }
      refundSeq += 1;
      const refund = {
        id: `rfnd_mock_${refundSeq}`,
        paymentId,
        amount: amountPaise,
        status: 'processed',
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
  await Promise.all(Object.values(MODELS).map((model) => model.deleteMany({})));
});

describe('Arena Reserve Phase 7 — Payment Integration (Razorpay)', () => {
  it('fails clearly when real Razorpay adapter is missing credentials', async () => {
    const adapter = createRazorpayAdapter({});
    expect(() => adapter.getKeyId()).toThrow(/RAZORPAY_KEY_ID/i);
    await expect(adapter.createOrder({ amountPaise: 100000 })).rejects.toThrow(
      /RAZORPAY_KEY_ID/i,
    );
    expect(() => adapter.verifyWebhookSignature('{}', 'abc')).toThrow(/RAZORPAY_WEBHOOK_SECRET/i);
  });

  it('point 1 & 2: uses server pricingSnapshot only and is idempotent under repeat and parallel create-order', async () => {
    const razorpay = makeMockRazorpay();
    const app = createApp(makeConfig(), { razorpay });
    const { player, booking } = await seedTurfAndHold(app);

    // Parallel create-order calls -> single Payment record & identical order ID
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        player.post('/api/v1/payments/create-order').send({ bookingId: booking._id }),
      ),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    const orderIds = new Set(results.map((r) => r.body.data.orderId));
    expect(orderIds.size).toBe(1);
    expect(results[0].body.data.amountPaise).toBe(booking.pricingSnapshot.totalAmountPaise);
    expect(await Payment.countDocuments({ bookingId: booking._id })).toBe(1);

    // Repeat call returns exact same orderId without creating a new order
    const repeat = await player
      .post('/api/v1/payments/create-order')
      .send({ bookingId: booking._id });
    expect(repeat.status).toBe(200);
    expect(repeat.body.data.orderId).toBe(results[0].body.data.orderId);
  });

  it('point 3 & 4: verifies raw-body webhook HMAC and ignores duplicate/out-of-order events', async () => {
    const razorpay = makeMockRazorpay();
    const app = createApp(makeConfig(), { razorpay });
    const { player, booking } = await seedTurfAndHold(app);

    const orderRes = await player
      .post('/api/v1/payments/create-order')
      .send({ bookingId: booking._id });
    const orderId = orderRes.body.data.orderId;

    // Invalid signature rejected
    const badSig = await sendWebhook(app, {
      eventId: 'evt_bad',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_bad', order_id: orderId } } },
      secret: 'wrong_secret',
    });
    expect(badSig.status).toBe(400);

    // Valid capture webhook confirms booking + creates Settlement
    const okCap = await sendWebhook(app, {
      eventId: 'evt_cap_1',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_1', order_id: orderId } } },
    });
    expect(okCap.status).toBe(200);
    expect((await Booking.findById(booking._id)).status).toBe('confirmed');
    expect((await Booking.findById(booking._id)).paymentStatus).toBe('paid');
    expect(await Settlement.countDocuments({ bookingId: booking._id })).toBe(1);

    // Duplicate eventId has no extra effect
    const dup = await sendWebhook(app, {
      eventId: 'evt_cap_1',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_1', order_id: orderId } } },
    });
    expect(dup.status).toBe(200);
    expect(dup.body.data.duplicate).toBe(true);
    expect(await WebhookEvent.countDocuments({ eventId: 'evt_cap_1' })).toBe(1);

    // Out-of-order payment.failed after captured must NOT downgrade
    const lateFail = await sendWebhook(app, {
      eventId: 'evt_fail_after',
      eventType: 'payment.failed',
      payloadObj: { payment: { entity: { id: 'pay_1', order_id: orderId } } },
    });
    expect(lateFail.status).toBe(200);
    expect((await Payment.findOne({ providerOrderId: orderId })).status).toBe('captured');
    expect((await Booking.findById(booking._id)).status).toBe('confirmed');
  });

  it('point 5: late capture after expiry or cancel never double-books and queues a full refund', async () => {
    const razorpay = makeMockRazorpay();
    const app = createApp(makeConfig(), { razorpay });
    const { player, booking } = await seedTurfAndHold(app);

    const orderRes = await player
      .post('/api/v1/payments/create-order')
      .send({ bookingId: booking._id });
    const orderId = orderRes.body.data.orderId;

    // Expire hold & release slot
    await Booking.updateOne(
      { _id: booking._id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } },
    );
    await runExpirePendingBookingsJob();
    expect((await Booking.findById(booking._id)).status).toBe('expired');
    expect(await SlotAllocation.countDocuments({ holderId: booking._id })).toBe(0);

    // Late webhook payment.captured arrives -> MUST NOT re-confirm; MUST create Refund
    const lateCap = await sendWebhook(app, {
      eventId: 'evt_late_cap',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_late_1', order_id: orderId } } },
    });
    expect(lateCap.status).toBe(200);

    const updated = await Booking.findById(booking._id);
    expect(updated.status).toBe('expired');
    expect(updated.paymentStatus).toBe('refund_pending');
    expect(await SlotAllocation.countDocuments({ holderId: booking._id })).toBe(0);

    const refunds = await Refund.find({ bookingId: booking._id });
    expect(refunds).toHaveLength(1);
    expect(refunds[0].amountPaise).toBe(booking.pricingSnapshot.totalAmountPaise);
    expect(refunds[0].status).toBe('pending');
  });

  it('point 6: racing payment confirmation against cancel leaves consistent state with no double-booking', async () => {
    const razorpay = makeMockRazorpay();
    const app = createApp(makeConfig(), { razorpay });
    const { player, booking } = await seedTurfAndHold(app);

    const orderRes = await player
      .post('/api/v1/payments/create-order')
      .send({ bookingId: booking._id });
    const orderId = orderRes.body.data.orderId;
    const payId = 'pay_race_1';
    const sig = signHmac(`${orderId}|${payId}`, TEST_KEY_SECRET);

    await Promise.all([
      player.post('/api/v1/payments/verify').send({
        bookingId: booking._id,
        razorpayOrderId: orderId,
        razorpayPaymentId: payId,
        razorpaySignature: sig,
      }),
      player.patch(`/api/v1/bookings/${booking._id}/cancel`).send({ reason: 'Changed mind' }),
    ]);

    const finalBooking = await Booking.findById(booking._id);
    const allocCount = await SlotAllocation.countDocuments({ holderId: booking._id });

    if (finalBooking.status === 'confirmed') {
      expect(allocCount).toBeGreaterThan(0);
      expect(finalBooking.paymentStatus).toBe('paid');
    } else {
      expect(finalBooking.status).toBe('cancelled');
      expect(allocCount).toBe(0);
      expect(['refund_pending', 'pending']).toContain(finalBooking.paymentStatus);
    }
  });

  it('point 7: reconciliation job processes refund_pending bookings with safe retries and no double refunds', async () => {
    const razorpay = makeMockRazorpay({ failRefundAttempts: 1 });
    const app = createApp(makeConfig(), { razorpay });
    const { owner, player, booking } = await seedTurfAndHold(app);

    const orderRes = await player
      .post('/api/v1/payments/create-order')
      .send({ bookingId: booking._id });
    const orderId = orderRes.body.data.orderId;

    // Confirm payment
    await sendWebhook(app, {
      eventId: 'evt_cap_ref',
      eventType: 'payment.captured',
      payloadObj: { payment: { entity: { id: 'pay_ref_1', order_id: orderId } } },
    });

    // Owner emergency cancel -> paymentStatus becomes refund_pending
    const cancelled = await owner.patch(`/api/v1/bookings/${booking._id}/cancel`).send({
      reason: 'Emergency pitch maintenance',
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.booking.paymentStatus).toBe('refund_pending');

    // Run 1: gateway throws transient error -> Refund recorded as failed (retryCount = 1)
    await runPaymentReconciliationJob({ razorpay });
    const afterFirst = await Refund.findOne({ bookingId: booking._id });
    expect(afterFirst.status).toBe('failed');
    expect(afterFirst.retryCount).toBe(1);

    // Run 2: succeeds -> Refund processed, Booking paymentStatus refunded
    await runPaymentReconciliationJob({ razorpay });
    const afterSecond = await Refund.findOne({ bookingId: booking._id });
    expect(afterSecond.status).toBe('processed');
    expect((await Booking.findById(booking._id)).paymentStatus).toBe('refunded');

    // Run 3: idempotent -> NO double refund created or dispatched
    await runPaymentReconciliationJob({ razorpay });
    expect(await Refund.countDocuments({ bookingId: booking._id })).toBe(1);
    expect(razorpay.createdRefunds).toHaveLength(1);
  });
});
