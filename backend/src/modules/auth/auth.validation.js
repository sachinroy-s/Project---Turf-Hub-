import { z } from 'zod';

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must not exceed 72 characters')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number');

export const registerSchema = {
  body: z
    .object({
      name: z.string().trim().min(2).max(80),
      email: z.string().trim().toLowerCase().email(),
      phone: z
        .string()
        .trim()
        .regex(/^\+?[1-9]\d{6,14}$/, 'Invalid phone number')
        .optional(),
      password: passwordSchema,
      role: z.enum(['customer', 'owner']).default('customer'),
    })
    .strict(),
};

export const loginSchema = {
  body: z
    .object({
      email: z.string().trim().toLowerCase().email(),
      password: z.string().min(1, 'Password is required'),
    })
    .strict(),
};

export const verifyEmailSchema = {
  body: z
    .object({
      token: z.string().trim().min(16, 'Invalid verification token'),
    })
    .strict(),
};

export const forgotPasswordSchema = {
  body: z
    .object({
      email: z.string().trim().toLowerCase().email(),
    })
    .strict(),
};

export const resetPasswordSchema = {
  body: z
    .object({
      token: z.string().trim().min(16, 'Invalid reset token'),
      password: passwordSchema,
    })
    .strict(),
};
