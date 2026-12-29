import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import {
  Category,
  MODELS,
  OwnerProfile,
  Turf,
  User,
  initAllModelIndexes,
} from '../../src/modules/index.js';

let replSet;
let deletedAssets = [];

function makeConfig() {
  return loadEnv({
    NODE_ENV: 'test',
    PORT: '5000',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/arena_reserve_test',
    CORS_ORIGINS: 'http://localhost:5173',
    AUTH_RATE_LIMIT_MAX: '200',
    RATE_LIMIT_MAX: '500',
    BCRYPT_ROUNDS: '4',
    JWT_ACCESS_SECRET: 'test-access-secret-value-at-least-32-chars',
    JWT_REFRESH_SECRET: 'test-refresh-secret-value-at-least-32-chars',
  });
}

function makeMedia() {
  return {
    async uploadImage({ fileName, folder }) {
      const id = `${folder}/${Date.now()}-${fileName}`;
      return { url: `https://res.cloudinary.com/demo/${id}`, publicId: id };
    },
    async deleteImage(publicId) {
      deletedAssets.push(publicId);
      return { deleted: true };
    },
  };
}

function buildTurfPayload(categoryId, overrides = {}) {
  return {
    name: 'Apex Arena Indiranagar',
    description: 'FIFA-grade 5v5 and 7v7 artificial grass turf with floodlights.',
    categories: [categoryId.toString()],
    surfaceType: 'artificial_grass',
    dimensions: '5v5',
    location: {
      address: '100 Feet Road, Indiranagar',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      timezone: 'Asia/Kolkata',
      geo: { type: 'Point', coordinates: [77.6412, 12.9716] },
    },
    amenities: ['floodlights', 'parking'],
    pricing: {
      basePricePerSlotPaise: 120000,
      currency: 'INR',
    },
    operatingHours: {
      slotDurationMinutes: 60,
      schedule: [{ dayOfWeek: 1, isOpen: true, openTime: '06:00', closeTime: '23:00' }],
    },
    ...overrides,
  };
}

async function createLoggedInAgent(app, { name, email, role }) {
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
  const login = await agent.post('/api/v1/auth/login').send({ email, password });
  expect(login.status).toBe(200);
  return { agent, user };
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
  deletedAssets = [];
  await Promise.all(Object.values(MODELS).map((model) => model.deleteMany({})));
});

describe('Arena Reserve Phase 5 — Owners, Categories & Turfs', () => {
  it('supports admin category CRUD and blocks non-admins', async () => {
    const app = createApp(makeConfig(), { media: makeMedia() });
    const { agent: admin } = await createLoggedInAgent(app, {
      name: 'Admin User',
      email: 'admin@arena.in',
      role: 'admin',
    });
    const { agent: customer } = await createLoggedInAgent(app, {
      name: 'Player',
      email: 'player@arena.in',
      role: 'customer',
    });

    const denied = await customer.post('/api/v1/categories').send({ name: 'Football' });
    expect(denied.status).toBe(403);

    const created = await admin.post('/api/v1/categories').send({ name: 'Box Cricket' });
    expect(created.status).toBe(201);
    expect(created.body.data.category.slug).toBe('box-cricket');

    const catId = created.body.data.category._id;
    const listed = await request(app).get('/api/v1/categories');
    expect(listed.status).toBe(200);
    expect(listed.body.data.categories).toHaveLength(1);

    const deleted = await admin.delete(`/api/v1/categories/${catId}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.data.category.isActive).toBe(false);

    const listedAfter = await request(app).get('/api/v1/categories');
    expect(listedAfter.body.data.categories).toHaveLength(0);
  });

  it('requires owner verification before creating turfs and enforces H-1/H-2 schedule validation', async () => {
    const app = createApp(makeConfig(), { media: makeMedia() });
    const cat = await Category.create({ name: 'Football', slug: 'football' });
    const { agent: ownerAgent, user: ownerUser } = await createLoggedInAgent(app, {
      name: 'New Owner',
      email: 'owner@arena.in',
      role: 'owner',
    });

    // Submit KYC verification -> pending
    const ver = await ownerAgent.post('/api/v1/owners/verification').send({
      businessName: 'Apex Sports Pvt Ltd',
      businessEmail: 'biz@apex.in',
      businessPhone: '+919876543210',
    });
    expect(ver.status).toBe(200);
    expect(ver.body.data.ownerProfile.verificationStatus).toBe('pending');

    // Still pending -> blocked from creating turf
    const blocked = await ownerAgent.post('/api/v1/turfs').send(buildTurfPayload(cat._id));
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('OWNER_NOT_VERIFIED');

    // Approve owner
    await OwnerProfile.updateOne(
      { userId: ownerUser._id },
      { $set: { verificationStatus: 'approved' } },
    );

    // Unaligned openTime rejected (H-2)
    const unaligned = await ownerAgent.post('/api/v1/turfs').send(
      buildTurfPayload(cat._id, {
        operatingHours: {
          slotDurationMinutes: 60,
          schedule: [{ dayOfWeek: 1, isOpen: true, openTime: '06:15', closeTime: '22:00' }],
        },
      }),
    );
    expect(unaligned.status).toBe(400);

    // Cross-midnight rejected (H-1)
    const overnight = await ownerAgent.post('/api/v1/turfs').send(
      buildTurfPayload(cat._id, {
        operatingHours: {
          slotDurationMinutes: 60,
          schedule: [{ dayOfWeek: 1, isOpen: true, openTime: '22:00', closeTime: '02:00' }],
        },
      }),
    );
    expect(overnight.status).toBe(400);

    // Invalid IANA timezone rejected
    const badTz = await ownerAgent.post('/api/v1/turfs').send(
      buildTurfPayload(cat._id, {
        location: {
          address: '100 Feet Road, Indiranagar',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560038',
          timezone: 'Not/A_Real_Timezone',
          geo: { type: 'Point', coordinates: [77.6412, 12.9716] },
        },
      }),
    );
    expect(badTz.status).toBe(400);

    // Valid creation -> starts pending, hidden from public discovery
    const created = await ownerAgent.post('/api/v1/turfs').send(buildTurfPayload(cat._id));
    expect(created.status).toBe(201);
    expect(created.body.data.turf.approvalStatus).toBe('pending');

    const publicList = await request(app).get('/api/v1/turfs');
    expect(publicList.body.data.turfs).toHaveLength(0);

    // Owner can view own pending turf via /id/:id, public cannot
    const turfId = created.body.data.turf._id;
    const ownerView = await ownerAgent.get(`/api/v1/turfs/id/${turfId}`);
    expect(ownerView.status).toBe(200);
    const anonView = await request(app).get(`/api/v1/turfs/id/${turfId}`);
    expect(anonView.status).toBe(404);
  });

  it('enforces cross-owner isolation, post-approval edit tiers, and image lifecycle', async () => {
    const app = createApp(makeConfig(), { media: makeMedia() });
    const cat = await Category.create({ name: 'Football', slug: 'football' });

    const { agent: owner1, user: user1 } = await createLoggedInAgent(app, {
      name: 'Owner One',
      email: 'owner1@arena.in',
      role: 'owner',
    });
    const { agent: owner2, user: user2 } = await createLoggedInAgent(app, {
      name: 'Owner Two',
      email: 'owner2@arena.in',
      role: 'owner',
    });

    await OwnerProfile.create({
      userId: user1._id,
      businessName: 'One Sports',
      businessEmail: 'one@biz.in',
      businessPhone: '+919876543211',
      verificationStatus: 'approved',
    });
    await OwnerProfile.create({
      userId: user2._id,
      businessName: 'Two Sports',
      businessEmail: 'two@biz.in',
      businessPhone: '+919876543212',
      verificationStatus: 'approved',
    });

    const created = await owner1.post('/api/v1/turfs').send(buildTurfPayload(cat._id));
    const turfId = created.body.data.turf._id;
    const slug = created.body.data.turf.slug;

    // Approve turf
    await Turf.updateOne({ _id: turfId }, { $set: { approvalStatus: 'approved' } });

    // Owner 2 cannot modify or delete Owner 1's turf
    const crossPatch = await owner2
      .patch(`/api/v1/turfs/${turfId}`)
      .send({ description: 'Hacked description update' });
    expect(crossPatch.status).toBe(403);

    const crossDel = await owner2.delete(`/api/v1/turfs/${turfId}`);
    expect(crossDel.status).toBe(403);

    // Public can fetch by slug and MUST NOT see ownerUserId
    const bySlug = await request(app).get(`/api/v1/turfs/${slug}`);
    expect(bySlug.status).toBe(200);
    expect(bySlug.body.data.turf.ownerUserId).toBeUndefined();
    expect(bySlug.body.data.turf.approvedBy).toBeUndefined();

    // Public list MUST NOT expose ownerUserId
    const pubList = await request(app).get('/api/v1/turfs');
    expect(pubList.status).toBe(200);
    expect(pubList.body.data.turfs[0].ownerUserId).toBeUndefined();

    // Public GET /id/:id MUST NOT expose ownerUserId
    const pubById = await request(app).get(`/api/v1/turfs/id/${turfId}`);
    expect(pubById.status).toBe(200);
    expect(pubById.body.data.turf.ownerUserId).toBeUndefined();

    // Add & delete image
    const imgAdd = await owner1.post(`/api/v1/turfs/${turfId}/images`).send({
      fileName: 'pitch.jpg',
      mimeType: 'image/jpeg',
      isPrimary: true,
    });
    expect(imgAdd.status).toBe(201);
    const img = imgAdd.body.data.turf.images[0];
    expect(img.isPrimary).toBe(true);

    const imgDel = await owner1.delete(`/api/v1/turfs/${turfId}/images/${img._id}`);
    expect(imgDel.status).toBe(200);
    expect(deletedAssets).toContain(img.publicId);

    // Low-risk edit stays approved
    const lowRisk = await owner1
      .patch(`/api/v1/turfs/${turfId}`)
      .send({ description: 'Updated premium description for players.' });
    expect(lowRisk.status).toBe(200);
    expect(lowRisk.body.data.turf.approvalStatus).toBe('approved');
    expect(lowRisk.body.data.reApprovalRequired).toBe(false);

    // Sensitive edit (name) resets to pending re-approval
    const highRisk = await owner1
      .patch(`/api/v1/turfs/${turfId}`)
      .send({ name: 'Completely Renamed Turf' });
    expect(highRisk.status).toBe(200);
    expect(highRisk.body.data.turf.approvalStatus).toBe('pending');
    expect(highRisk.body.data.reApprovalRequired).toBe(true);
  });

  it('filters, searches, sorts, paginates, and combines $text + $geoWithin safely (P1-8)', async () => {
    const app = createApp(makeConfig(), { media: makeMedia() });
    const cat = await Category.create({ name: 'Football', slug: 'football' });
    const { agent: owner, user: ownerUser } = await createLoggedInAgent(app, {
      name: 'Discovery Owner',
      email: 'disc@arena.in',
      role: 'owner',
    });
    await OwnerProfile.create({
      userId: ownerUser._id,
      businessName: 'City Arenas',
      businessEmail: 'city@biz.in',
      businessPhone: '+919876543213',
      verificationStatus: 'approved',
    });

    const t1 = await owner.post('/api/v1/turfs').send(
      buildTurfPayload(cat._id, {
        name: 'Indiranagar Striker Turf',
        pricing: { basePricePerSlotPaise: 100000, currency: 'INR' },
        amenities: ['floodlights', 'parking'],
      }),
    );
    const t2 = await owner.post('/api/v1/turfs').send(
      buildTurfPayload(cat._id, {
        name: 'Koramangala Pro Arena',
        location: {
          address: '80 Feet Road, Koramangala',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560095',
          timezone: 'Asia/Kolkata',
          geo: { type: 'Point', coordinates: [77.6245, 12.9352] },
        },
        pricing: { basePricePerSlotPaise: 180000, currency: 'INR' },
        amenities: ['floodlights', 'cafeteria'],
      }),
    );

    await Turf.updateMany(
      { _id: { $in: [t1.body.data.turf._id, t2.body.data.turf._id] } },
      { $set: { approvalStatus: 'approved' } },
    );

    // Combined keyword ($text) + geo radius ($geoWithin) — must NOT error
    const combined = await request(app).get(
      '/api/v1/turfs?q=Striker&lat=12.9716&lng=77.6412&radiusKm=5',
    );
    expect(combined.status).toBe(200);
    expect(combined.body.data.turfs).toHaveLength(1);
    expect(combined.body.data.turfs[0].name).toBe('Indiranagar Striker Turf');

    // Price sorting
    const sortedDesc = await request(app).get('/api/v1/turfs?sort=price_desc&limit=10');
    expect(sortedDesc.body.data.turfs[0].pricing.basePricePerSlotPaise).toBe(180000);

    // Amenity filter
    const withCafe = await request(app).get('/api/v1/turfs?amenities=cafeteria');
    expect(withCafe.body.data.turfs).toHaveLength(1);
    expect(withCafe.body.data.turfs[0].name).toBe('Koramangala Pro Arena');
  });
});
