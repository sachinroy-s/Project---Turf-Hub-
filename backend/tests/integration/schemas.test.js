import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AuditLog,
  Availability,
  Booking,
  Category,
  JobLock,
  MODELS,
  Notification,
  OwnerProfile,
  Payment,
  PlatformSetting,
  Refund,
  Review,
  Session,
  Settlement,
  SlotAllocation,
  SupportMessage,
  SupportTicket,
  Turf,
  TurfDayLock,
  User,
  WebhookEvent,
  Wishlist,
  initAllModelIndexes,
} from '../../src/modules/index.js';
import {
  canTransitionBookingStatus,
  canTransitionPaymentStatus,
} from '../../src/constants/enums.js';

let replSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await initAllModelIndexes();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) {
    await replSet.stop();
  }
});

beforeEach(async () => {
  await Promise.all(Object.values(MODELS).map((model) => model.deleteMany({})));
});

async function createBaseFixtures() {
  const customer = await User.create({
    name: 'Aarav Player',
    email: 'aarav@example.com',
    passwordHash: 'hashed-secret-1',
    role: 'customer',
    isEmailVerified: true,
  });

  const ownerUser = await User.create({
    name: 'Rohan Owner',
    email: 'rohan@example.com',
    passwordHash: 'hashed-secret-2',
    role: 'owner',
    isEmailVerified: true,
  });

  const ownerProfile = await OwnerProfile.create({
    userId: ownerUser._id,
    businessName: 'Victory Sports Arena',
    businessEmail: 'biz@victoryarena.in',
    businessPhone: '+919876543210',
    verificationStatus: 'approved',
  });

  const category = await Category.create({
    name: 'Football',
    slug: 'football',
  });

  const turf = await Turf.create({
    ownerUserId: ownerUser._id,
    ownerProfileId: ownerProfile._id,
    name: 'Victory 5v5 Turf',
    slug: 'victory-5v5-turf',
    description: 'Premium FIFA-grade artificial turf with floodlights.',
    categories: [category._id],
    surfaceType: 'artificial_grass',
    location: {
      address: '100 Feet Road, Indiranagar',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      geo: { type: 'Point', coordinates: [77.6412, 12.9716] },
    },
    pricing: {
      basePricePerSlotPaise: 120000,
    },
    operatingHours: {
      slotDurationMinutes: 60,
      schedule: [{ dayOfWeek: 1, isOpen: true, openTime: '06:00', closeTime: '23:30' }],
    },
    approvalStatus: 'approved',
  });

  return { customer, ownerUser, ownerProfile, category, turf };
}

import { getLocalTodayString } from '../../src/utils/timezone.js';

const FUTURE_DATE = getLocalTodayString(
  'Asia/Kolkata',
  new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
);

function makeBookingPayload({ customer, turf, ownerUser, ownerProfile }, overrides = {}) {
  const startAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  startAt.setUTCHours(12, 30, 0, 0);
  const endAt = new Date(startAt.getTime() + 60 * 60 * 1000);
  return {
    bookingCode: `AR-TEST-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    userId: customer._id,
    turfId: turf._id,
    ownerUserId: ownerUser._id,
    ownerProfileId: ownerProfile._id,
    date: FUTURE_DATE,
    startTime: '18:00',
    endTime: '19:00',
    startAt,
    endAt,
    pricingSnapshot: {
      baseAmountPaise: 120000,
      taxAmountPaise: 0,
      platformFeePaise: 6000,
      discountAmountPaise: 0,
      totalAmountPaise: 126000,
      ownerNetPaise: 114000,
      currency: 'INR',
    },
    status: 'pending_payment',
    paymentStatus: 'pending',
    holdExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    ...overrides,
  };
}

describe('Arena Reserve Phase 2 — All 21 Mongoose Schemas & Indexes', () => {
  it('registers exactly 21 models in the central registry', () => {
    expect(Object.keys(MODELS)).toHaveLength(21);
  });

  it('User hides passwordHash by default and enforces unique lowercase email', async () => {
    const created = await User.create({
      name: 'Test User',
      email: 'UPPER@Example.COM',
      passwordHash: 'bcrypt-hash',
    });
    expect(created.email).toBe('upper@example.com');

    const queried = await User.findById(created._id);
    expect(queried.passwordHash).toBeUndefined();

    await expect(
      User.create({
        name: 'Dup User',
        email: 'upper@example.com',
        passwordHash: 'other-hash',
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('Session enforces TTL index and rejects expired sessions before TTL purge (M-1)', async () => {
    const user = await User.create({
      name: 'Session User',
      email: 'session@example.com',
      passwordHash: 'hash',
    });

    await Session.create({
      userId: user._id,
      tokenHash: 'expired-token-hash',
      familyId: 'family-1',
      expiresAt: new Date(Date.now() - 60_000),
    });

    await Session.create({
      userId: user._id,
      tokenHash: 'active-token-hash',
      familyId: 'family-1',
      expiresAt: new Date(Date.now() + 60_000),
    });

    const expired = await Session.findActiveByTokenHash('expired-token-hash');
    const active = await Session.findActiveByTokenHash('active-token-hash');
    expect(expired).toBeNull();
    expect(active).not.toBeNull();

    const indexes = await Session.collection.indexes();
    const ttlIndex = indexes.find((idx) => idx.key?.expiresAt === 1);
    expect(ttlIndex?.expireAfterSeconds).toBe(0);
  });

  it('OwnerProfile enforces unique userId', async () => {
    const { ownerUser } = await createBaseFixtures();
    await expect(
      OwnerProfile.create({
        userId: ownerUser._id,
        businessName: 'Duplicate Biz',
        businessEmail: 'dup@biz.in',
        businessPhone: '+919999999999',
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('Turf enforces H-1 (same-day) and H-2 (30-min aligned) operating hours', async () => {
    const { ownerUser, ownerProfile, category } = await createBaseFixtures();

    // Unaligned 06:15 (H-2)
    await expect(
      Turf.create({
        ownerUserId: ownerUser._id,
        ownerProfileId: ownerProfile._id,
        name: 'Bad Time Turf',
        slug: 'bad-time-turf',
        description: 'Unaligned open time',
        categories: [category._id],
        surfaceType: 'artificial_grass',
        location: {
          address: 'Addr',
          city: 'City',
          state: 'State',
          postalCode: '560001',
          geo: { type: 'Point', coordinates: [77.5, 12.9] },
        },
        pricing: { basePricePerSlotPaise: 100000 },
        operatingHours: {
          slotDurationMinutes: 60,
          schedule: [{ dayOfWeek: 0, isOpen: true, openTime: '06:15', closeTime: '22:00' }],
        },
      }),
    ).rejects.toThrow();

    // Cross-midnight 22:00–02:00 (H-1)
    await expect(
      Turf.create({
        ownerUserId: ownerUser._id,
        ownerProfileId: ownerProfile._id,
        name: 'Overnight Turf',
        slug: 'overnight-turf',
        description: 'Cross midnight window',
        categories: [category._id],
        surfaceType: 'artificial_grass',
        location: {
          address: 'Addr',
          city: 'City',
          state: 'State',
          postalCode: '560001',
          geo: { type: 'Point', coordinates: [77.5, 12.9] },
        },
        pricing: { basePricePerSlotPaise: 100000 },
        operatingHours: {
          slotDurationMinutes: 60,
          schedule: [{ dayOfWeek: 0, isOpen: true, openTime: '22:00', closeTime: '02:00' }],
        },
      }),
    ).rejects.toThrow(/same-day/i);

    // Valid 24:00 end-of-day closing
    const valid = await Turf.create({
      ownerUserId: ownerUser._id,
      ownerProfileId: ownerProfile._id,
      name: 'Midnight Closing Turf',
      slug: 'midnight-closing-turf',
      description: 'Valid 24:00 end-of-day',
      categories: [category._id],
      surfaceType: 'synthetic',
      location: {
        address: 'Addr',
        city: 'City',
        state: 'State',
        postalCode: '560001',
        geo: { type: 'Point', coordinates: [77.5, 12.9] },
      },
      pricing: { basePricePerSlotPaise: 100000 },
      operatingHours: {
        slotDurationMinutes: 60,
        schedule: [{ dayOfWeek: 0, isOpen: true, openTime: '06:00', closeTime: '24:00' }],
      },
    });
    expect(valid._id).toBeDefined();
  });

  it('Availability and TurfDayLock enforce integrity & uniqueness', async () => {
    const { ownerUser, turf } = await createBaseFixtures();

    await TurfDayLock.create({ turfId: turf._id, date: FUTURE_DATE, version: 1 });
    await expect(
      TurfDayLock.create({ turfId: turf._id, date: FUTURE_DATE, version: 2 }),
    ).rejects.toMatchObject({ code: 11000 });

    const blockStart = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    blockStart.setUTCHours(12, 45, 0, 0);
    const blockEnd = new Date(blockStart.getTime() + 45 * 60 * 1000);
    await expect(
      Availability.create({
        turfId: turf._id,
        ownerUserId: ownerUser._id,
        date: FUTURE_DATE,
        startTime: '18:15',
        endTime: '19:00',
        startAt: blockStart,
        endAt: blockEnd,
        createdBy: ownerUser._id,
      }),
    ).rejects.toThrow();
  });

  it('SlotAllocation rejects non-30-min ticks and duplicate locks (P0-1 / H-2)', async () => {
    const { turf } = await createBaseFixtures();
    const holderId = new mongoose.Types.ObjectId();

    const badTick = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    badTick.setUTCHours(12, 15, 0, 0);
    await expect(
      SlotAllocation.create({
        turfId: turf._id,
        tickStartAt: badTick,
        holderType: 'booking',
        holderId,
      }),
    ).rejects.toThrow(/30-minute/i);

    const tick = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    tick.setUTCHours(12, 30, 0, 0);
    await SlotAllocation.create({
      turfId: turf._id,
      tickStartAt: tick,
      holderType: 'booking',
      holderId,
    });

    await expect(
      SlotAllocation.create({
        turfId: turf._id,
        tickStartAt: tick,
        holderType: 'availability',
        holderId: new mongoose.Types.ObjectId(),
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('Booking enforces state machine transitions and integer paise', async () => {
    const fixtures = await createBaseFixtures();
    const booking = await Booking.create(makeBookingPayload(fixtures));

    expect(canTransitionBookingStatus('pending_payment', 'confirmed')).toBe(true);
    expect(canTransitionBookingStatus('completed', 'cancelled')).toBe(false);

    booking.applyStatusTransition('confirmed', { by: fixtures.customer._id, reason: 'Paid' });
    await booking.save();
    expect(booking.status).toBe('confirmed');
    expect(booking.statusHistory).toHaveLength(1);

    expect(() => booking.applyStatusTransition('pending_payment')).toThrow(
      /Invalid booking status transition/i,
    );

    await expect(
      Booking.create(
        makeBookingPayload(fixtures, {
          pricingSnapshot: {
            baseAmountPaise: 1200.5,
            totalAmountPaise: 1200.5,
            ownerNetPaise: 1100,
          },
        }),
      ),
    ).rejects.toThrow(/integer/i);
  });

  it('Payment partial unique index blocks two active orders but allows retry after failed (H-3)', async () => {
    const fixtures = await createBaseFixtures();
    const booking = await Booking.create(makeBookingPayload(fixtures));

    const first = await Payment.create({
      bookingId: booking._id,
      userId: fixtures.customer._id,
      turfId: fixtures.turf._id,
      ownerUserId: fixtures.ownerUser._id,
      amountPaise: 126000,
      providerOrderId: 'order_active_1',
      status: 'created',
    });

    // Second active order for same booking must fail with 11000
    await expect(
      Payment.create({
        bookingId: booking._id,
        userId: fixtures.customer._id,
        turfId: fixtures.turf._id,
        ownerUserId: fixtures.ownerUser._id,
        amountPaise: 126000,
        providerOrderId: 'order_active_2',
        status: 'created',
      }),
    ).rejects.toMatchObject({ code: 11000 });

    // Once failed, retry order must succeed
    first.status = 'failed';
    await first.save();

    const retry = await Payment.create({
      bookingId: booking._id,
      userId: fixtures.customer._id,
      turfId: fixtures.turf._id,
      ownerUserId: fixtures.ownerUser._id,
      amountPaise: 126000,
      providerOrderId: 'order_retry_2',
      status: 'created',
    });
    expect(retry.providerOrderId).toBe('order_retry_2');
    expect(canTransitionPaymentStatus('captured', 'failed')).toBe(false);
  });

  it('Refund, WebhookEvent, and Settlement enforce uniqueness', async () => {
    const fixtures = await createBaseFixtures();
    const booking = await Booking.create(makeBookingPayload(fixtures));
    const payment = await Payment.create({
      bookingId: booking._id,
      userId: fixtures.customer._id,
      turfId: fixtures.turf._id,
      ownerUserId: fixtures.ownerUser._id,
      amountPaise: 126000,
      providerOrderId: 'order_pay_1',
      status: 'captured',
    });

    const refund = await Refund.create({
      paymentId: payment._id,
      bookingId: booking._id,
      userId: fixtures.customer._id,
      amountPaise: 126000,
      providerRefundId: 'rfnd_1',
      status: 'pending',
    });
    expect(refund._id).toBeDefined();

    await WebhookEvent.create({
      provider: 'razorpay',
      eventId: 'evt_123',
      eventType: 'payment.captured',
      payload: { ok: true },
    });
    await expect(
      WebhookEvent.create({
        provider: 'razorpay',
        eventId: 'evt_123',
        eventType: 'payment.captured',
        payload: { ok: true },
      }),
    ).rejects.toMatchObject({ code: 11000 });

    await Settlement.create({
      bookingId: booking._id,
      ownerUserId: fixtures.ownerUser._id,
      ownerProfileId: fixtures.ownerProfile._id,
      grossPaise: 126000,
      platformFeePaise: 6000,
      taxPaise: 0,
      refundedPaise: 0,
      netPayablePaise: 120000,
    });
    await expect(
      Settlement.create({
        bookingId: booking._id,
        ownerUserId: fixtures.ownerUser._id,
        ownerProfileId: fixtures.ownerProfile._id,
        grossPaise: 126000,
        netPayablePaise: 120000,
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('Review addFlagByUser deduplicates reporter IDs and increments flagCount once (M-2)', async () => {
    const fixtures = await createBaseFixtures();
    const booking = await Booking.create(makeBookingPayload(fixtures, { status: 'completed' }));

    const review = await Review.create({
      bookingId: booking._id,
      turfId: fixtures.turf._id,
      userId: fixtures.customer._id,
      ownerUserId: fixtures.ownerUser._id,
      rating: 5,
      comment: 'Great turf!',
    });

    const first = await Review.addFlagByUser(review._id, fixtures.ownerUser._id);
    const second = await Review.addFlagByUser(review._id, fixtures.ownerUser._id);

    expect(first.added).toBe(true);
    expect(first.review.flagCount).toBe(1);
    expect(first.review.moderationStatus).toBe('flagged');
    expect(second.added).toBe(false);
    expect(second.review.flagCount).toBe(1);
  });

  it('SupportTicket tracks unread metadata (L-1), plus Wishlist, Notification, AuditLog, PlatformSetting, JobLock', async () => {
    const fixtures = await createBaseFixtures();

    const ticket = await SupportTicket.create({
      ticketCode: 'SUP-2026-0001',
      userId: fixtures.customer._id,
      userRole: 'customer',
      category: 'booking',
      subject: 'Need help with slot',
    });
    expect(ticket.hasUnreadForAdmin).toBe(true);
    expect(ticket.hasUnreadForUser).toBe(false);
    expect(ticket.lastMessageAt).toBeInstanceOf(Date);

    const msg = await SupportMessage.create({
      ticketId: ticket._id,
      senderId: fixtures.customer._id,
      senderRole: 'customer',
      body: 'Payment deducted but booking pending.',
    });
    expect(msg._id).toBeDefined();

    await Wishlist.create({ userId: fixtures.customer._id, turfId: fixtures.turf._id });
    await expect(
      Wishlist.create({ userId: fixtures.customer._id, turfId: fixtures.turf._id }),
    ).rejects.toMatchObject({ code: 11000 });

    const notif = await Notification.create({
      recipientId: fixtures.customer._id,
      type: 'booking_confirmed',
      title: 'Confirmed',
      message: 'Your booking is confirmed.',
    });
    expect(notif.isRead).toBe(false);

    const audit = await AuditLog.create({
      actorId: fixtures.ownerUser._id,
      actorRole: 'owner',
      action: 'BOOKING_EMERGENCY_CANCELLED',
      targetType: 'Booking',
      metadata: { reason: 'Heavy rain' },
    });
    expect(audit.createdAt).toBeInstanceOf(Date);
    expect(audit.updatedAt).toBeUndefined();

    const setting = await PlatformSetting.create({ key: 'global' });
    expect(setting.maxActiveHoldsPerUser).toBe(2);

    await JobLock.create({
      name: 'expirePendingBookings',
      lockedBy: 'node-1',
      lockedUntil: new Date(Date.now() + 60_000),
    });
    await expect(
      JobLock.create({
        name: 'expirePendingBookings',
        lockedBy: 'node-2',
        lockedUntil: new Date(Date.now() + 60_000),
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });
});
