import bcrypt from 'bcryptjs';
import { User } from './user.model.js';
import { Session } from '../auth/session.model.js';
import { toSafeUserDto } from '../auth/auth.service.js';
import { ApiError } from '../../utils/ApiError.js';

export function createUserService({ config }) {
  return {
    async getProfile(userId) {
      const user = await User.findById(userId);
      if (!user || user.deletedAt) {
        throw ApiError.notFound('User not found', 'USER_NOT_FOUND');
      }
      return { user: toSafeUserDto(user) };
    },

    async updateProfile(userId, updates) {
      const allowed = {};
      if (updates.name !== undefined) allowed.name = updates.name;
      if (updates.phone !== undefined) allowed.phone = updates.phone;

      const user = await User.findOneAndUpdate(
        { _id: userId, deletedAt: null },
        { $set: allowed },
        { new: true, runValidators: true },
      );
      if (!user) {
        throw ApiError.notFound('User not found', 'USER_NOT_FOUND');
      }
      return { user: toSafeUserDto(user) };
    },

    async changePassword(userId, { currentPassword, newPassword }) {
      const user = await User.findById(userId).select('+passwordHash');
      if (!user || user.deletedAt) {
        throw ApiError.notFound('User not found', 'USER_NOT_FOUND');
      }

      const matches = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!matches) {
        throw ApiError.unauthorized('Current password is incorrect', 'INVALID_CURRENT_PASSWORD');
      }

      user.passwordHash = await bcrypt.hash(newPassword, config.bcryptRounds);
      await user.save();

      // Revoke all active sessions after password change (refresh cookie stays scoped to /api/v1/auth)
      await Session.updateMany({ userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    },
  };
}
