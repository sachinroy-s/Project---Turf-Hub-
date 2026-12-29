import { z } from 'zod';

const addressSchema = z
  .object({
    street: z.string().trim().max(200).optional(),
    city: z.string().trim().max(80).optional(),
    state: z.string().trim().max(80).optional(),
    postalCode: z.string().trim().max(20).optional(),
    country: z.string().trim().max(80).optional(),
  })
  .strict();

const verificationDocSchema = z
  .object({
    label: z.string().trim().min(2).max(100),
    url: z.string().trim().url(),
    publicId: z.string().trim().min(1).max(200),
  })
  .strict();

export const submitVerificationSchema = {
  body: z
    .object({
      businessName: z.string().trim().min(2).max(120),
      businessEmail: z.string().trim().toLowerCase().email(),
      businessPhone: z
        .string()
        .trim()
        .regex(/^\+?[1-9]\d{6,14}$/, 'Invalid business phone number'),
      address: addressSchema.optional(),
      taxId: z.string().trim().max(40).optional(),
      verificationDocuments: z.array(verificationDocSchema).max(5).optional(),
    })
    .strict(),
};

export const listOwnerTurfsSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
    approvalStatus: z.enum(['draft', 'pending', 'approved', 'rejected', 'suspended']).optional(),
  }),
};
