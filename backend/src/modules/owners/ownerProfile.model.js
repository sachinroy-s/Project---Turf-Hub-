import mongoose from 'mongoose';
import { OWNER_VERIFICATION_STATUSES } from '../../constants/enums.js';

const addressSchema = new mongoose.Schema(
  {
    street: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    state: { type: String, trim: true, default: '' },
    postalCode: { type: String, trim: true, default: '' },
    country: { type: String, trim: true, default: 'India' },
  },
  { _id: false },
);

const verificationDocumentSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true, maxlength: 100 },
    url: { type: String, required: true, trim: true },
    publicId: { type: String, required: true, trim: true },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const ownerProfileSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    businessName: {
      type: String,
      required: [true, 'Business name is required'],
      trim: true,
      minlength: [2, 'Business name must be at least 2 characters'],
      maxlength: [120, 'Business name must not exceed 120 characters'],
    },
    businessEmail: {
      type: String,
      required: [true, 'Business email is required'],
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please provide a valid business email'],
    },
    businessPhone: {
      type: String,
      required: [true, 'Business phone is required'],
      trim: true,
      match: [/^\+?[1-9]\d{6,14}$/, 'Please provide a valid business phone number'],
    },
    address: {
      type: addressSchema,
      default: () => ({}),
    },
    taxId: {
      type: String,
      trim: true,
      maxlength: 40,
      default: '',
    },
    payoutAccountRef: {
      type: String,
      trim: true,
      maxlength: 100,
      default: '',
    },
    verificationDocuments: {
      type: [verificationDocumentSchema],
      default: [],
    },
    verificationStatus: {
      type: String,
      enum: OWNER_VERIFICATION_STATUSES,
      default: 'not_submitted',
      required: true,
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

ownerProfileSchema.index({ verificationStatus: 1, createdAt: -1 });

export const OwnerProfile =
  mongoose.models.OwnerProfile || mongoose.model('OwnerProfile', ownerProfileSchema);
export default OwnerProfile;
