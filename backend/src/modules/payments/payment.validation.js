import mongoose from 'mongoose';
import { z } from 'zod';

const objectIdSchema = z
  .string()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid ID');

// Amount is NEVER accepted from the client; it comes strictly from booking.pricingSnapshot.
export const createOrderSchema = {
  body: z
    .object({
      bookingId: objectIdSchema,
    })
    .strict(),
};

export const verifyPaymentSchema = {
  body: z
    .object({
      bookingId: objectIdSchema,
      razorpayOrderId: z.string().trim().min(5).max(120),
      razorpayPaymentId: z.string().trim().min(5).max(120),
      razorpaySignature: z.string().trim().min(10).max(256),
    })
    .strict(),
};

export const paymentByBookingSchema = {
  params: z.object({ bookingId: objectIdSchema }),
};
