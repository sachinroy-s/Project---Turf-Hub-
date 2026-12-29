import { OwnerProfile } from '../modules/owners/ownerProfile.model.js';
import { ApiError } from '../utils/ApiError.js';

export function requireRoles(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('Authentication required', 'AUTH_REQUIRED'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(ApiError.forbidden('Insufficient permissions', 'FORBIDDEN_ROLE'));
    }
    return next();
  };
}

/**
 * Reusable guard enforcing email verification before sensitive actions (e.g. booking holds, P0-7).
 */
export function requireEmailVerified(req, _res, next) {
  if (!req.user) {
    return next(ApiError.unauthorized('Authentication required', 'AUTH_REQUIRED'));
  }
  if (!req.user.isEmailVerified) {
    return next(
      ApiError.forbidden('Please verify your email address to continue', 'EMAIL_NOT_VERIFIED'),
    );
  }
  return next();
}

/**
 * Reusable guard ensuring an owner has an approved OwnerProfile.
 */
export async function requireVerifiedOwner(req, _res, next) {
  try {
    if (!req.user) {
      return next(ApiError.unauthorized('Authentication required', 'AUTH_REQUIRED'));
    }
    if (req.user.role !== 'owner') {
      return next(ApiError.forbidden('Owner access required', 'FORBIDDEN_ROLE'));
    }

    const ownerProfile = await OwnerProfile.findOne({ userId: req.user._id }).select(
      '_id verificationStatus businessName',
    );
    if (!ownerProfile || ownerProfile.verificationStatus !== 'approved') {
      return next(
        ApiError.forbidden('Owner verification approval is required', 'OWNER_NOT_VERIFIED'),
      );
    }

    req.ownerProfile = ownerProfile;
    return next();
  } catch (err) {
    return next(err);
  }
}
