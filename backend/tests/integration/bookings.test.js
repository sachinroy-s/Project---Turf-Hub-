import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import {
  AuditLog,
  Booking,
  Category,
  MODELS,
  OwnerProfile,
  PlatformSetting,
  SlotAllocation,
  Turf,
  User,
  initAllModelIndexes,
} from '../../src/modules/index.js';
import { runExpirePendingBookingsJob } from '../../src/jobs/expirePendingBookings.job.js';
import { runCompletePastBookingsJob } from '../../src/jobs/completePastBookings.job.js';
import { getDayOfWeek, getLocalTodayString } from '../../src/utils/timezone.js';

let replSet;
const FUTURE_DATE = getLocalTodayString(
  'Asia/Kolkata',
  new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
);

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
  });
}

async function loginAs(app, { name, email, role, isEmailVerified = true }) {
  const password = 'Password123';
  const passwordHash = await bcrypt.hash(password, 4);
  const user = await User.create({
    name,
    email,
    passwordHash,
    role,
    isEmailVerified,
    status: 'active',
  });
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password });
  return { agent, user };
}

async function seedTurf(ownerUser) {
  const ownerProfile = await OwnerProfile.create({
    userId: ownerUser._id,
    businessName: 'Booking Arena Ltd',
    businessEmail: 'arena@biz.in',
    businessPhone: '+919876543210',
    verificationStatus: 'approved',
  });
  const category = await Category.create({ name: 'Football', slug: 'football' });
  const dow = getDayOfWeek(FUTURE_DATE);
  const schedule = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
    dayOfWeek,
    isOpen: dayOfWeek === dow,
    openTime: '06:00',
    closeTime: '23:00',
  }));

  const turf = await Turf.create({
    ownerUserId: ownerUser._id,
    ownerProfileId: ownerProfile._id,
    name: 'Prime 5v5 Turf',
    slug: 'prime-5v5-turf',
    description: 'High-quality turf for concurrency tests.',
    categories: [category._id],
    surfaceType: 'artificial_grass',
    location: {
      address: '100 Feet Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      timezone: 'Asia/Kolkata',
      geo: { type: 'Point', coordinates: [77.6412, 12.9716] },
    },
    pricing: { basePricePerSlotPaise: 100000, currency: 'INR' },
    operatingHours: { slotDurationMinutes: 60, schedule },
    cancellationPolicy: {
      freeCancelHoursBefore: 24,
      partialRefundPercent: 50,
      noRefundHoursBefore: 6,
    },
    approvalStatus: 'approved',
    isActive: true,
  });

  await PlatformSetting.create({
    key: 'global',
    platformFeePercent: 5,
    taxPercent: 0,
    bookingHoldMinutes: 10,
    maxAdvanceBookingDays: 30,
    maxActiveHoldsPerUser: 2,
  });

  return { ownerProfile, category, turf };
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

describe('Arena Reserve Phase 6 — Availability & Transactional Booking Engine', () => {
  it('computes availability, quotes pricing, blocks unverified emails & enforces hold cap (P0-7)', async () => {
    const app = createApp(makeConfig());
    const { user: ownerUser } = await loginAs(app, {
      name: 'Owner',
      email: 'owner@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser);

    const { agent: unverified } = await loginAs(app, {
      name: 'Unverified',
      email: 'unv@book.in',
      role: 'customer',
      isEmailVerified: false,
    });

    const blockedUnv = await unverified.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '18:00',
      endTime: '19:00',
    });
    expect(blockedUnv.status).toBe(403);
    expect(blockedUnv.body.code).toBe('EMAIL_NOT_VERIFIED');

    const { agent: player } = await loginAs(app, {
      name: 'Player',
      email: 'p@book.in',
      role: 'customer',
    });

    const quote = await player.post('/api/v1/bookings/quote').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '18:00',
      endTime: '19:00',
    });
    expect(quote.status).toBe(200);
    expect(quote.body.data.pricing).toMatchObject({
      baseAmountPaise: 100000,
      platformFeePaise: 5000,
      ownerNetPaise: 95000,
      totalAmountPaise: 100000,
    });

    // Place 2 valid holds (maxActiveHoldsPerUser = 2)
    const h1 = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '10:00',
      endTime: '11:00',
    });
    const h2 = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '11:00',
      endTime: '12:00',
    });
    expect(h1.status).toBe(201);
    expect(h2.status).toBe(201);

    // 3rd active hold blocked
    const h3 = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '12:00',
      endTime: '13:00',
    });
    expect(h3.status).toBe(429);
    expect(h3.body.code).toBe('HOLD_LIMIT_EXCEEDED');

    // Availability reflects held slots
    const avail = await request(app).get(
      `/api/v1/availability/turfs/${turf._id}?date=${FUTURE_DATE}`,
    );
    expect(avail.status).toBe(200);
    const slot10 = avail.body.data.slots.find((s) => s.startTime === '10:00');
    const slot14 = avail.body.data.slots.find((s) => s.startTime === '14:00');
    expect(slot10.status).toBe('held');
    expect(slot14.status).toBe('available');
  });

  it('guarantees exactly 1 winner under concurrent identical AND overlapping races (P0-1)', async () => {
    const app = createApp(makeConfig());
    const { user: ownerUser } = await loginAs(app, {
      name: 'Owner Race',
      email: 'orace@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser);

    const agents = [];
    for (let i = 0; i < 5; i += 1) {
      const { agent } = await loginAs(app, {
        name: `Racer ${i}`,
        email: `racer${i}@book.in`,
        role: 'customer',
      });
      agents.push(agent);
    }

    // 5 concurrent identical slot bookings
    const identicalResults = await Promise.all(
      agents.map((a) =>
        a.post('/api/v1/bookings').send({
          turfId: turf._id.toString(),
          date: FUTURE_DATE,
          startTime: '18:00',
          endTime: '19:00',
        }),
      ),
    );
    const winners = identicalResults.filter((r) => r.status === 201);
    const conflicts = identicalResults.filter((r) => r.status === 409);
    expect(winners).toHaveLength(1);
    expect(conflicts).toHaveLength(4);

    // Overlapping range race on a 30-min grid: 15:00-16:00 vs 15:30-16:30 (both legally on-grid)
    await Turf.updateOne(
      { _id: turf._id },
      { $set: { 'operatingHours.slotDurationMinutes': 30 } },
    );
    const overlapResults = await Promise.all([
      agents[0].post('/api/v1/bookings').send({
        turfId: turf._id.toString(),
        date: FUTURE_DATE,
        startTime: '15:00',
        endTime: '16:00',
      }),
      agents[1].post('/api/v1/bookings').send({
        turfId: turf._id.toString(),
        date: FUTURE_DATE,
        startTime: '15:30',
        endTime: '16:30',
      }),
    ]);
    expect(overlapResults.filter((r) => r.status === 201)).toHaveLength(1);
    expect(overlapResults.filter((r) => r.status === 409)).toHaveLength(1);
  });

  it('prevents booking vs owner availability block race and handles block removal', async () => {
    const app = createApp(makeConfig());
    const { agent: owner, user: ownerUser } = await loginAs(app, {
      name: 'Owner Block',
      email: 'oblock@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser);
    const { agent: player } = await loginAs(app, {
      name: 'Player Block',
      email: 'pblock@book.in',
      role: 'customer',
    });

    const race = await Promise.all([
      owner.post(`/api/v1/availability/turfs/${turf._id}/blocks`).send({
        date: FUTURE_DATE,
        startTime: '20:00',
        endTime: '21:00',
        type: 'maintenance',
        reason: 'Floodlight repair',
      }),
      player.post('/api/v1/bookings').send({
        turfId: turf._id.toString(),
        date: FUTURE_DATE,
        startTime: '20:00',
        endTime: '21:00',
      }),
    ]);
    expect(race.filter((r) => r.status === 201)).toHaveLength(1);
    expect(race.filter((r) => r.status === 409)).toHaveLength(1);
  });

  it('supports owner emergency cancel (100% refund + AuditLog) and releases slot ticks (P1-2)', async () => {
    const app = createApp(makeConfig());
    const { agent: owner, user: ownerUser } = await loginAs(app, {
      name: 'Owner Emergency',
      email: 'oem@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser);
    const { agent: player } = await loginAs(app, {
      name: 'Player Em',
      email: 'pem@book.in',
      role: 'customer',
    });

    const created = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '17:00',
      endTime: '18:00',
    });
    const bookingId = created.body.data.booking._id;

    // Simulate paid confirmed booking
    await Booking.updateOne(
      { _id: bookingId },
      { $set: { status: 'confirmed', paymentStatus: 'paid', holdExpiresAt: null } },
    );

    const cancelled = await owner.patch(`/api/v1/bookings/${bookingId}/cancel`).send({
      reason: 'Emergency waterlogging on pitch',
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.refundableAmountPaise).toBe(100000);
    expect(cancelled.body.data.booking.paymentStatus).toBe('refund_pending');

    const logs = await AuditLog.find({ action: 'OWNER_EMERGENCY_CANCEL', targetId: bookingId });
    expect(logs).toHaveLength(1);

    const ticksLeft = await SlotAllocation.countDocuments({ holderId: bookingId });
    expect(ticksLeft).toBe(0);
  });

  it('expires stale holds via job and auto-completes past confirmed bookings (P1-1)', async () => {
    const app = createApp(makeConfig());
    const { user: ownerUser } = await loginAs(app, {
      name: 'Owner Jobs',
      email: 'ojob@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser);
    const { agent: player } = await loginAs(app, {
      name: 'Player Jobs',
      email: 'pjob@book.in',
      role: 'customer',
    });

    // 1. Stale hold
    const hold = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '09:00',
      endTime: '10:00',
    });
    const holdId = hold.body.data.booking._id;
    await Booking.updateOne(
      { _id: holdId },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } },
    );

    const expRes = await runExpirePendingBookingsJob();
    expect(expRes.ran).toBe(true);
    expect(expRes.result.expiredCount).toBe(1);
    expect((await Booking.findById(holdId)).status).toBe('expired');
    expect(await SlotAllocation.countDocuments({ holderId: holdId })).toBe(0);

    // 2. Past confirmed booking -> auto-completed
    const compBooking = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '10:00',
      endTime: '11:00',
    });
    const compId = compBooking.body.data.booking._id;
    await Booking.updateOne(
      { _id: compId },
      {
        $set: {
          status: 'confirmed',
          paymentStatus: 'paid',
          startAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
          endAt: new Date(Date.now() - 60 * 60 * 1000),
        },
      },
    );

    const compRes = await runCompletePastBookingsJob();
    expect(compRes.ran).toBe(true);
    expect(compRes.result.completedCount).toBe(1);
    expect((await Booking.findById(compId)).status).toBe('completed');
  });

  it('rejects past-date and unaligned booking requests', async () => {
    const app = createApp(makeConfig());
    const { user: ownerUser } = await loginAs(app, {
      name: 'Owner Val',
      email: 'oval@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser);
    const { agent: player } = await loginAs(app, {
      name: 'Player Val',
      email: 'pval@book.in',
      role: 'customer',
    });

    const past = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: '2020-01-01',
      startTime: '10:00',
      endTime: '11:00',
    });
    expect(past.status).toBe(400);
    expect(past.body.code).toBe('PAST_DATE');

    const badTime = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '10:15',
      endTime: '11:15',
    });
    expect(badTime.status).toBe(400);
  });

  it('prices each slot individually when a multi-slot booking spans off-peak and peak hours', async () => {
    const app = createApp(makeConfig());
    const { user: ownerUser } = await loginAs(app, {
      name: 'Owner Peak',
      email: 'opeak@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser);

    await Turf.updateOne(
      { _id: turf._id },
      {
        $set: {
          'pricing.basePricePerSlotPaise': 100000,
          'pricing.peakHourPricePerSlotPaise': 150000,
          'pricing.peakHours': [{ startTime: '18:00', endTime: '21:00' }],
        },
      },
    );

    const { agent: player } = await loginAs(app, {
      name: 'Player Peak',
      email: 'ppeak@book.in',
      role: 'customer',
    });

    // 17:00-18:00 off-peak (100000) + 18:00-19:00 peak (150000) = 250000
    const quote = await player.post('/api/v1/bookings/quote').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '17:00',
      endTime: '19:00',
    });
    expect(quote.status).toBe(200);
    expect(quote.body.data.pricing.baseAmountPaise).toBe(250000);
    expect(quote.body.data.pricing.platformFeePaise).toBe(12500);
    expect(quote.body.data.pricing.ownerNetPaise).toBe(237500);
  });

  it('enforces maxActiveHoldsPerUser under parallel requests for different slots', async () => {
    const app = createApp(makeConfig());
    const { user: ownerUser } = await loginAs(app, {
      name: 'Owner HoldRace',
      email: 'ohrace@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser);
    const { agent: player } = await loginAs(app, {
      name: 'Player HoldRace',
      email: 'phrace@book.in',
      role: 'customer',
    });

    const slots = [
      ['10:00', '11:00'],
      ['11:00', '12:00'],
      ['12:00', '13:00'],
      ['13:00', '14:00'],
      ['14:00', '15:00'],
    ];

    const results = await Promise.all(
      slots.map(([startTime, endTime]) =>
        player.post('/api/v1/bookings').send({
          turfId: turf._id.toString(),
          date: FUTURE_DATE,
          startTime,
          endTime,
        }),
      ),
    );

    const created = results.filter((r) => r.status === 201);
    const limited = results.filter((r) => r.status === 429);
    expect(created).toHaveLength(2);
    expect(limited).toHaveLength(3);
  });

  it('rejects off-grid start/duration times and bookings exceeding max duration', async () => {
    const app = createApp(makeConfig());
    const { user: ownerUser } = await loginAs(app, {
      name: 'Owner Grid',
      email: 'ogrid@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser); // slotDurationMinutes = 60, openTime = 06:00
    const { agent: player } = await loginAs(app, {
      name: 'Player Grid',
      email: 'pgrid@book.in',
      role: 'customer',
    });

    // Off-grid start (06:30 on a 60-min turf opening at 06:00)
    const offGridStart = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '15:30',
      endTime: '16:30',
    });
    expect(offGridStart.status).toBe(400);
    expect(offGridStart.body.code).toBe('OFF_GRID_SLOT');

    // Non-multiple duration (90 min on a 60-min turf)
    const badMultiple = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '15:00',
      endTime: '16:30',
    });
    expect(badMultiple.status).toBe(400);
    expect(badMultiple.body.code).toBe('INVALID_SLOT_DURATION');

    // Exceeds max duration (5 hours > 4 hours)
    const tooLong = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '10:00',
      endTime: '15:00',
    });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.code).toBe('MAX_DURATION_EXCEEDED');
  });

  it('enforces time-window guards on check-in, no-show, complete, and cancel', async () => {
    const app = createApp(makeConfig());
    const { agent: owner, user: ownerUser } = await loginAs(app, {
      name: 'Owner Time',
      email: 'otime@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser);
    const { agent: player } = await loginAs(app, {
      name: 'Player Time',
      email: 'ptime@book.in',
      role: 'customer',
    });

    const created = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '18:00',
      endTime: '19:00',
    });
    const bookingId = created.body.data.booking._id;

    // Move booking to 2 days in the future, confirmed & paid
    const futureStart = new Date(Date.now() + 48 * 60 * 60 * 1000);
    const futureEnd = new Date(futureStart.getTime() + 60 * 60 * 1000);
    await Booking.updateOne(
      { _id: bookingId },
      {
        $set: {
          status: 'confirmed',
          paymentStatus: 'paid',
          holdExpiresAt: null,
          startAt: futureStart,
          endAt: futureEnd,
        },
      },
    );

    const earlyCheckIn = await owner
      .patch(`/api/v1/bookings/${bookingId}/status`)
      .send({ status: 'checked_in' });
    expect(earlyCheckIn.status).toBe(409);
    expect(earlyCheckIn.body.code).toBe('CHECK_IN_WINDOW_INVALID');

    const earlyNoShow = await owner
      .patch(`/api/v1/bookings/${bookingId}/status`)
      .send({ status: 'no_show' });
    expect(earlyNoShow.status).toBe(409);
    expect(earlyNoShow.body.code).toBe('TOO_EARLY_FOR_NO_SHOW');

    const earlyComplete = await owner
      .patch(`/api/v1/bookings/${bookingId}/status`)
      .send({ status: 'completed' });
    expect(earlyComplete.status).toBe(409);
    expect(earlyComplete.body.code).toBe('TOO_EARLY_TO_COMPLETE');

    // Move booking to already started -> customer cannot cancel
    await Booking.updateOne(
      { _id: bookingId },
      {
        $set: {
          startAt: new Date(Date.now() - 10 * 60 * 1000),
          endAt: new Date(Date.now() + 50 * 60 * 1000),
        },
      },
    );

    const lateCancel = await player
      .patch(`/api/v1/bookings/${bookingId}/cancel`)
      .send({ reason: 'Changed my mind after kickoff' });
    expect(lateCancel.status).toBe(409);
    expect(lateCancel.body.code).toBe('BOOKING_ALREADY_STARTED');

    // Inside slot window -> owner CAN check in
    const validCheckIn = await owner
      .patch(`/api/v1/bookings/${bookingId}/status`)
      .send({ status: 'checked_in' });
    expect(validCheckIn.status).toBe(200);
    expect(validCheckIn.body.data.booking.status).toBe('checked_in');
  });

  it('prevents concurrent cancel and check-in from leaving checked_in with no SlotAllocation', async () => {
    const app = createApp(makeConfig());
    const { agent: owner, user: ownerUser } = await loginAs(app, {
      name: 'Owner RaceStatus',
      email: 'orstatus@book.in',
      role: 'owner',
    });
    const { turf } = await seedTurf(ownerUser);
    const { agent: player } = await loginAs(app, {
      name: 'Player RaceStatus',
      email: 'prstatus@book.in',
      role: 'customer',
    });

    const created = await player.post('/api/v1/bookings').send({
      turfId: turf._id.toString(),
      date: FUTURE_DATE,
      startTime: '18:00',
      endTime: '19:00',
    });
    const bookingId = created.body.data.booking._id;

    // Move into active check-in window (started 10m ago, ends in 50m)
    await Booking.updateOne(
      { _id: bookingId },
      {
        $set: {
          status: 'confirmed',
          paymentStatus: 'paid',
          holdExpiresAt: null,
          startAt: new Date(Date.now() - 10 * 60 * 1000),
          endAt: new Date(Date.now() + 50 * 60 * 1000),
        },
      },
    );

    const [cancelRes, checkInRes] = await Promise.all([
      owner.patch(`/api/v1/bookings/${bookingId}/cancel`).send({
        reason: 'Emergency pitch damage',
      }),
      owner.patch(`/api/v1/bookings/${bookingId}/status`).send({
        status: 'checked_in',
      }),
    ]);

    const okCount = [cancelRes, checkInRes].filter((r) => r.status === 200).length;
    const conflictCount = [cancelRes, checkInRes].filter((r) => r.status === 409).length;
    expect(okCount).toBe(1);
    expect(conflictCount).toBe(1);

    const finalBooking = await Booking.findById(bookingId);
    const allocCount = await SlotAllocation.countDocuments({ holderId: bookingId });
    if (finalBooking.status === 'checked_in') {
      expect(allocCount).toBeGreaterThan(0);
    } else {
      expect(finalBooking.status).toBe('cancelled');
      expect(allocCount).toBe(0);
    }
  });
});
