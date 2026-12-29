import mongoose from 'mongoose';
import { z } from 'zod';
import { SLOT_DURATIONS_MINUTES, SURFACE_TYPES } from '../../constants/enums.js';
import {
  isAlignedEndTime,
  isAlignedStartTime,
  isSameDayWindowValid,
  isValidTimeZone,
  timeToMinutes,
} from '../../utils/timeValidators.js';

const objectIdSchema = z
  .string()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid ID');

const dayScheduleSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    isOpen: z.boolean().default(true),
    openTime: z.string().refine(isAlignedStartTime, 'openTime must align to :00 or :30 (H-2)'),
    closeTime: z
      .string()
      .refine(isAlignedEndTime, 'closeTime must align to :00 or :30 or 24:00 (H-2)'),
  })
  .strict();

const operatingHoursSchema = z
  .object({
    slotDurationMinutes: z
      .number()
      .int()
      .refine((v) => SLOT_DURATIONS_MINUTES.includes(v), 'slotDurationMinutes must be 30, 60, 90, or 120'),
    schedule: z.array(dayScheduleSchema).min(1).max(7),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set();
    for (let i = 0; i < data.schedule.length; i += 1) {
      const entry = data.schedule[i];
      if (seen.has(entry.dayOfWeek)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['schedule', i, 'dayOfWeek'],
          message: `Duplicate dayOfWeek ${entry.dayOfWeek}`,
        });
      }
      seen.add(entry.dayOfWeek);

      if (!entry.isOpen) continue;
      if (!isSameDayWindowValid(entry.openTime, entry.closeTime)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['schedule', i],
          message: 'Operating window must be same-day (openTime < closeTime) per H-1',
        });
        continue;
      }
      if (timeToMinutes(entry.closeTime) - timeToMinutes(entry.openTime) < data.slotDurationMinutes) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['schedule', i],
          message: 'Operating window is shorter than slotDurationMinutes',
        });
      }
    }
  });

const locationSchema = z
  .object({
    address: z.string().trim().min(3).max(300),
    city: z.string().trim().min(2).max(80),
    state: z.string().trim().min(2).max(80),
    postalCode: z.string().trim().min(3).max(20),
    country: z.string().trim().min(2).max(80).default('India'),
    timezone: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .default('Asia/Kolkata')
      .refine(isValidTimeZone, 'Invalid IANA timezone'),
    geo: z
      .object({
        type: z.literal('Point').default('Point'),
        coordinates: z
          .tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
      })
      .strict(),
  })
  .strict();

const pricingSchema = z
  .object({
    basePricePerSlotPaise: z.number().int().min(100),
    weekendPricePerSlotPaise: z.number().int().min(100).optional(),
    peakHourPricePerSlotPaise: z.number().int().min(100).optional(),
    peakHours: z
      .array(
        z
          .object({
            startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
            endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          })
          .strict(),
      )
      .optional(),
    currency: z.string().trim().toUpperCase().default('INR'),
  })
  .strict();

const cancellationPolicySchema = z
  .object({
    freeCancelHoursBefore: z.number().min(0).max(168).optional(),
    partialRefundPercent: z.number().min(0).max(100).optional(),
    noRefundHoursBefore: z.number().min(0).max(168).optional(),
  })
  .strict();

export const createTurfSchema = {
  body: z
    .object({
      name: z.string().trim().min(3).max(120),
      slug: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        .optional(),
      description: z.string().trim().min(10).max(2000),
      categories: z.array(objectIdSchema).min(1),
      surfaceType: z.enum(SURFACE_TYPES),
      dimensions: z.string().trim().max(60).optional(),
      location: locationSchema,
      amenities: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
      pricing: pricingSchema,
      operatingHours: operatingHoursSchema,
      cancellationPolicy: cancellationPolicySchema.optional(),
      submitForApproval: z.boolean().default(true),
    })
    .strict(),
};

export const updateTurfSchema = {
  params: z.object({ id: objectIdSchema }),
  body: z
    .object({
      name: z.string().trim().min(3).max(120).optional(),
      description: z.string().trim().min(10).max(2000).optional(),
      categories: z.array(objectIdSchema).min(1).optional(),
      surfaceType: z.enum(SURFACE_TYPES).optional(),
      dimensions: z.string().trim().max(60).optional(),
      location: locationSchema.optional(),
      amenities: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
      pricing: pricingSchema.optional(),
      operatingHours: operatingHoursSchema.optional(),
      cancellationPolicy: cancellationPolicySchema.optional(),
      isActive: z.boolean().optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided',
    }),
};

export const listTurfsQuerySchema = {
  query: z.object({
    q: z.string().trim().max(120).optional(),
    city: z.string().trim().max(80).optional(),
    category: objectIdSchema.optional(),
    minPrice: z.coerce.number().int().min(0).optional(),
    maxPrice: z.coerce.number().int().min(0).optional(),
    amenities: z.string().trim().max(500).optional(),
    minRating: z.coerce.number().min(0).max(5).optional(),
    featured: z.enum(['true', 'false']).optional(),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    radiusKm: z.coerce.number().min(0.5).max(100).optional(),
    sort: z.enum(['price_asc', 'price_desc', 'rating', 'newest']).default('newest'),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  }),
};

export const turfIdParamSchema = {
  params: z.object({ id: objectIdSchema }),
};

export const turfSlugParamSchema = {
  params: z.object({
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid slug format'),
  }),
};

export const addTurfImageSchema = {
  params: z.object({ id: objectIdSchema }),
  body: z
    .object({
      fileName: z.string().trim().min(1).max(180),
      mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
      isPrimary: z.boolean().default(false),
    })
    .strict(),
};

export const deleteTurfImageSchema = {
  params: z.object({
    id: objectIdSchema,
    imageId: objectIdSchema,
  }),
};
