import mongoose from 'mongoose';
import { z } from 'zod';
import { AVAILABILITY_BLOCK_TYPES } from '../../constants/enums.js';
import {
  isAlignedEndTime,
  isAlignedStartTime,
  isSameDayWindowValid,
  isValidDateString,
} from '../../utils/timeValidators.js';

const objectIdSchema = z
  .string()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid ID');

export const getAvailabilityQuerySchema = {
  params: z.object({ turfId: objectIdSchema }),
  query: z.object({
    date: z.string().refine(isValidDateString, 'date must be a valid YYYY-MM-DD string'),
  }),
};

export const listBlocksSchema = {
  params: z.object({ turfId: objectIdSchema }),
  query: z.object({
    date: z
      .string()
      .refine(isValidDateString, 'date must be a valid YYYY-MM-DD string')
      .optional(),
  }),
};

export const createBlockSchema = {
  params: z.object({ turfId: objectIdSchema }),
  body: z
    .object({
      date: z.string().refine(isValidDateString, 'date must be a valid YYYY-MM-DD string'),
      startTime: z.string().refine(isAlignedStartTime, 'startTime must align to :00 or :30 (H-2)'),
      endTime: z
        .string()
        .refine(isAlignedEndTime, 'endTime must align to :00 or :30 or 24:00 (H-2)'),
      type: z.enum(AVAILABILITY_BLOCK_TYPES).default('blocked'),
      reason: z.string().trim().max(250).optional(),
    })
    .strict()
    .refine((data) => isSameDayWindowValid(data.startTime, data.endTime), {
      message: 'Block window must be same-day (startTime < endTime) and 30-min aligned (H-1/H-2)',
    }),
};

export const deleteBlockSchema = {
  params: z.object({ blockId: objectIdSchema }),
};
