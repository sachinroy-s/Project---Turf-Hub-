import mongoose from 'mongoose';
import { z } from 'zod';
import { BOOKING_STATUSES } from '../../constants/enums.js';
import {
  isAlignedEndTime,
  isAlignedStartTime,
  isSameDayWindowValid,
  isValidDateString,
} from '../../utils/timeValidators.js';

const objectIdSchema = z
  .string()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid ID');

const slotSelectionBody = z
  .object({
    turfId: objectIdSchema,
    date: z.string().refine(isValidDateString, 'date must be a valid YYYY-MM-DD string'),
    startTime: z.string().refine(isAlignedStartTime, 'startTime must align to :00 or :30 (H-2)'),
    endTime: z
      .string()
      .refine(isAlignedEndTime, 'endTime must align to :00 or :30 or 24:00 (H-2)'),
    notes: z.string().trim().max(300).optional(),
  })
  .strict()
  .refine((data) => isSameDayWindowValid(data.startTime, data.endTime), {
    message: 'Booking window must be same-day (startTime < endTime) and 30-min aligned (H-1/H-2)',
  });

export const quoteBookingSchema = {
  body: slotSelectionBody,
};

export const createBookingSchema = {
  body: slotSelectionBody,
};

export const bookingIdParamSchema = {
  params: z.object({ id: objectIdSchema }),
};

export const listMyBookingsSchema = {
  query: z.object({
    status: z.enum(BOOKING_STATUSES).optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  }),
};

export const cancelBookingSchema = {
  params: z.object({ id: objectIdSchema }),
  body: z
    .object({
      reason: z.string().trim().min(3, 'Reason must be at least 3 characters').max(500),
    })
    .strict(),
};

export const updateBookingStatusSchema = {
  params: z.object({ id: objectIdSchema }),
  body: z
    .object({
      status: z.enum(['checked_in', 'completed', 'no_show']),
      reason: z.string().trim().max(300).optional(),
    })
    .strict(),
};
