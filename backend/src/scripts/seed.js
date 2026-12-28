import 'dotenv/config';
import mongoose from 'mongoose';
import { Category, PlatformSetting, initAllModelIndexes } from '../modules/index.js';

const DEFAULT_CATEGORIES = [
  {
    name: 'Football',
    slug: 'football',
    description: '5v5, 7v7, and 11v11 football turfs',
    sortOrder: 1,
  },
  {
    name: 'Box Cricket',
    slug: 'box-cricket',
    description: 'Enclosed artificial turf pitches for box cricket',
    sortOrder: 2,
  },
  {
    name: 'Badminton',
    slug: 'badminton',
    description: 'Indoor synthetic and wooden badminton courts',
    sortOrder: 3,
  },
  {
    name: 'Tennis',
    slug: 'tennis',
    description: 'Hard, clay, and grass tennis courts',
    sortOrder: 4,
  },
  {
    name: 'Pickleball',
    slug: 'pickleball',
    description: 'Outdoor and indoor pickleball courts',
    sortOrder: 5,
  },
  {
    name: 'Basketball',
    slug: 'basketball',
    description: 'Full-court and half-court basketball arenas',
    sortOrder: 6,
  },
];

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
  } finally {
    await mongoose.disconnect();
  }
}

runSeed().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
