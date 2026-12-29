import 'dotenv/config';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import {
  Category,
  OwnerProfile,
  PlatformSetting,
  Turf,
  User,
  initAllModelIndexes,
} from '../modules/index.js';

const DEFAULT_CATEGORIES = [
  { name: 'Football', slug: 'football', description: '5v5, 7v7, and 11v11 football turfs', sortOrder: 1 },
  { name: 'Box Cricket', slug: 'box-cricket', description: 'Enclosed artificial turf pitches for box cricket', sortOrder: 2 },
  { name: 'Badminton', slug: 'badminton', description: 'Indoor synthetic and wooden badminton courts', sortOrder: 3 },
  { name: 'Tennis', slug: 'tennis', description: 'Hard, clay, and grass tennis courts', sortOrder: 4 },
  { name: 'Pickleball', slug: 'pickleball', description: 'Outdoor and indoor pickleball courts', sortOrder: 5 },
  { name: 'Basketball', slug: 'basketball', description: 'Full-court and half-court basketball arenas', sortOrder: 6 },
];

const FULL_WEEK_SCHEDULE = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
  dayOfWeek,
  isOpen: true,
  openTime: '06:00',
  closeTime: '23:00',
}));

async function seedDevData() {
  const categoryMap = new Map();
  const cats = await Category.find({ isActive: true });
  for (const c of cats) {
    categoryMap.set(c.slug, c._id);
  }

  const ownerHash = await bcrypt.hash('OwnerPass123!', 10);
  const playerHash = await bcrypt.hash('PlayerPass123!', 10);

  const ownerUser = await User.findOneAndUpdate(
    { email: 'owner@arenareserve.dev' },
    {
      $setOnInsert: {
        name: 'Rohan Mehta',
        email: 'owner@arenareserve.dev',
        phone: '+919876543210',
        passwordHash: ownerHash,
        role: 'owner',
        isEmailVerified: true,
        status: 'active',
      },
    },
    { upsert: true, new: true },
  );

  const ownerProfile = await OwnerProfile.findOneAndUpdate(
    { userId: ownerUser._id },
    {
      $setOnInsert: {
        userId: ownerUser._id,
        businessName: 'Velocity Sports Arenas',
        businessEmail: 'contact@velocityarenas.dev',
        businessPhone: '+919876543210',
        address: {
          street: '100 Feet Road, Indiranagar',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560038',
          country: 'India',
        },
        verificationStatus: 'approved',
      },
    },
    { upsert: true, new: true },
  );

  await User.findOneAndUpdate(
    { email: 'player@arenareserve.dev' },
    {
      $setOnInsert: {
        name: 'Aarav Sharma',
        email: 'player@arenareserve.dev',
        phone: '+919876501234',
        passwordHash: playerHash,
        role: 'customer',
        isEmailVerified: true,
        status: 'active',
      },
    },
    { upsert: true, new: true },
  );

  const devTurfs = [
    {
      name: 'Indiranagar Striker Arena',
      slug: 'indiranagar-striker-arena',
      description: 'FIFA-quality 5v5 and 7v7 artificial turf with LED floodlights, dugouts, and ample parking.',
      categories: [categoryMap.get('football'), categoryMap.get('box-cricket')].filter(Boolean),
      surfaceType: 'artificial_grass',
      dimensions: '5v5 / 7v7',
      location: {
        address: '100 Feet Road, Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560038',
        country: 'India',
        timezone: 'Asia/Kolkata',
        geo: { type: 'Point', coordinates: [77.6412, 12.9716] },
      },
      amenities: ['floodlights', 'parking', 'washrooms', 'drinking_water'],
      pricing: {
        basePricePerSlotPaise: 120000,
        weekendPricePerSlotPaise: 150000,
        peakHourPricePerSlotPaise: 160000,
        peakHours: [{ startTime: '18:00', endTime: '22:00' }],
        currency: 'INR',
      },
      operatingHours: { slotDurationMinutes: 60, schedule: FULL_WEEK_SCHEDULE },
      approvalStatus: 'approved',
      isActive: true,
      isFeatured: true,
      ratingAverage: 4.8,
      ratingCount: 42,
    },
    {
      name: 'Koramangala Smash Courts',
      slug: 'koramangala-smash-courts',
      description: 'Air-conditioned indoor wooden badminton and pickleball courts with pro-grade lighting.',
      categories: [categoryMap.get('badminton'), categoryMap.get('pickleball')].filter(Boolean),
      surfaceType: 'wooden',
      dimensions: '4 BWF Courts',
      location: {
        address: '80 Feet Road, Koramangala',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560095',
        country: 'India',
        timezone: 'Asia/Kolkata',
        geo: { type: 'Point', coordinates: [77.6245, 12.9352] },
      },
      amenities: ['parking', 'changing_room', 'cafeteria', 'equipment_rental'],
      pricing: {
        basePricePerSlotPaise: 60000,
        weekendPricePerSlotPaise: 80000,
        currency: 'INR',
      },
      operatingHours: { slotDurationMinutes: 60, schedule: FULL_WEEK_SCHEDULE },
      approvalStatus: 'approved',
      isActive: true,
      isFeatured: true,
      ratingAverage: 4.6,
      ratingCount: 28,
    },
    {
      name: 'Bandra Rooftop Box Cricket',
      slug: 'bandra-rooftop-box-cricket',
      description: 'High-netted rooftop box cricket & 5v5 football turf overlooking the city skyline.',
      categories: [categoryMap.get('box-cricket'), categoryMap.get('football')].filter(Boolean),
      surfaceType: 'synthetic',
      dimensions: '110x55 ft',
      location: {
        address: 'Linking Road, Bandra West',
        city: 'Mumbai',
        state: 'Maharashtra',
        postalCode: '400050',
        country: 'India',
        timezone: 'Asia/Kolkata',
        geo: { type: 'Point', coordinates: [72.8355, 19.0607] },
      },
      amenities: ['floodlights', 'washrooms', 'drinking_water', 'cafeteria'],
      pricing: {
        basePricePerSlotPaise: 140000,
        weekendPricePerSlotPaise: 180000,
        peakHourPricePerSlotPaise: 190000,
        peakHours: [{ startTime: '19:00', endTime: '23:00' }],
        currency: 'INR',
      },
      operatingHours: { slotDurationMinutes: 60, schedule: FULL_WEEK_SCHEDULE },
      approvalStatus: 'approved',
      isActive: true,
      isFeatured: false,
      ratingAverage: 4.7,
      ratingCount: 19,
    },
  ];

  for (const t of devTurfs) {
    await Turf.findOneAndUpdate(
      { slug: t.slug },
      { $setOnInsert: { ...t, ownerUserId: ownerUser._id, ownerProfileId: ownerProfile._id } },
      { upsert: true, new: true, runValidators: true },
    );
  }

  console.log(
    `Dev seed complete: owner@arenareserve.dev / OwnerPass123!, player@arenareserve.dev / PlayerPass123!, and ${devTurfs.length} approved turfs.`,
  );
}

async function runSeed() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run seed script when NODE_ENV=production');
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is required to run the seed script');
  }

  await mongoose.connect(uri);
  try {
    await initAllModelIndexes();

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
      { upsert: true, new: true, runValidators: true },
    );

    for (const cat of DEFAULT_CATEGORIES) {
      await Category.findOneAndUpdate(
        { slug: cat.slug },
        { $setOnInsert: { ...cat, isActive: true } },
        { upsert: true, new: true, runValidators: true },
      );
    }

    console.log(
      `Seed complete: ensured PlatformSetting ('global') and ${DEFAULT_CATEGORIES.length} categories.`,
    );

    if (process.env.SEED_DEV_DATA === 'true') {
      await seedDevData();
    }
  } finally {
    await mongoose.disconnect();
  }
}

runSeed().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
