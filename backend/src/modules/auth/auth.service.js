import bcrypt from 'bcryptjs';
import { User } from '../users/user.model.js';
import { OwnerProfile } from '../owners/ownerProfile.model.js';
import { Session } from './session.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { generateFamilyId, generateOpaqueToken, hashToken } from '../../utils/crypto.js';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../../utils/jwt.js';

const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

export function toSafeUserDto(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone || null,
    role: user.role,
    avatar: user.avatar || { url: '', publicId: '' },
    isEmailVerified: user.isEmailVerified,
    status: user.status,
    lastLoginAt: user.lastLoginAt || null,
    createdAt: user.createdAt,
  };
}

export function createAuthService({ config, mailer }) {
  async function issueSessionAndTokens(user, { familyId = generateFamilyId(), deviceInfo = '', ipAddress = '' } = {}) {
    const jti = generateOpaqueToken(16);
    const expiresAt = new Date(Date.now() + config.jwt.refreshTtlDays * 24 * 60 * 60 * 1000);

    // Pre-allocate session document ID so refresh JWT embeds sid
    const session = new Session({
      userId: user._id,
      tokenHash: 'pending',
      familyId,
      deviceInfo: String(deviceInfo || '').slice(0, 255),
      ipAddress: String(ipAddress || '').slice(0, 64),
      expiresAt,
    });

    const refreshToken = signRefreshToken(
      { userId: user._id, sessionId: session._id, familyId, jti },
      config.jwt,
    );
    session.tokenHash = hashToken(refreshToken);
    await session.save();

    const accessToken = signAccessToken({ userId: user._id, role: user.role }, config.jwt);

    return { accessToken, refreshToken, session };
  }

  async function sendVerificationEmail(user, rawToken) {
    const verifyUrl = `${config.frontendUrl}/auth/verify-email?token=${encodeURIComponent(rawToken)}`;
    await mailer.sendMail({
      to: user.email,
      subject: 'Verify your Arena Reserve email',
      text: `Verify your email by opening: ${verifyUrl}`,
      meta: { type: 'email_verification', userId: user._id.toString(), token: rawToken },
    });
  }

  async function sendPasswordResetEmail(user, rawToken) {
    const resetUrl = `${config.frontendUrl}/auth/reset-password?token=${encodeURIComponent(rawToken)}`;
    await mailer.sendMail({
      to: user.email,
      subject: 'Reset your Arena Reserve password',
      text: `Reset your password by opening: ${resetUrl}`,
      meta: { type: 'password_reset', userId: user._id.toString(), token: rawToken },
    });
  }

  return {
    async register({ name, email, phone, password, role }, reqMeta = {}) {
      const existing = await User.findOne({ email }).select('_id');
      if (existing) {
        throw ApiError.conflict('An account with this email already exists', 'EMAIL_ALREADY_EXISTS');
      }

      const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
      const rawVerifyToken = generateOpaqueToken(32);

      const user = await User.create({
        name,
        email,
        phone,
        passwordHash,
        role: role === 'owner' ? 'owner' : 'customer',
        isEmailVerified: false,
        emailVerificationTokenHash: hashToken(rawVerifyToken),
        emailVerificationExpiresAt: new Date(Date.now() + EMAIL_VERIFY_TTL_MS),
        lastLoginAt: new Date(),
      });

      const { accessToken, refreshToken } = await issueSessionAndTokens(user, reqMeta);
      await sendVerificationEmail(user, rawVerifyToken);

      return {
        user: toSafeUserDto(user),
        accessToken,
        refreshToken,
      };
    },

    async login({ email, password }, reqMeta = {}) {
      const user = await User.findOne({ email, deletedAt: null }).select('+passwordHash');
      if (!user) {
        throw ApiError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
      }

      const passwordMatches = await bcrypt.compare(password, user.passwordHash);
      if (!passwordMatches) {
        throw ApiError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
      }

      if (user.status !== 'active') {
        throw ApiError.forbidden('Account is suspended', 'ACCOUNT_SUSPENDED');
      }

      user.lastLoginAt = new Date();
      await user.save();

      const { accessToken, refreshToken } = await issueSessionAndTokens(user, reqMeta);

      return {
        user: toSafeUserDto(user),
        accessToken,
        refreshToken,
      };
    },

    /**
     * Rotates refresh token with:
     * - M-1 explicit runtime expiry & revoked check independent of MongoDB TTL
     * - familyId reuse detection (stolen token replay revokes the whole family)
     */
    async refreshSession(rawRefreshToken, reqMeta = {}) {
      if (!rawRefreshToken) {
        throw ApiError.unauthorized('Refresh token required', 'REFRESH_TOKEN_REQUIRED');
      }

      const decoded = verifyRefreshToken(rawRefreshToken, config.jwt);
      const tokenHash = hashToken(rawRefreshToken);
      const now = new Date();

      // Atomic conditional claim + M-1 explicit runtime expiry & revoked check
      const activeSession = await Session.findOneAndUpdate(
        { tokenHash, revokedAt: null, expiresAt: { $gt: now } },
        { $set: { revokedAt: now } },
        { new: false },
      ).select('+tokenHash');

      if (!activeSession) {
        // Reuse detection: if token matches an already-revoked session, revoke entire family
        const revokedMatch = await Session.findOne({ tokenHash, revokedAt: { $ne: null } });
        if (revokedMatch) {
          await Session.updateMany(
            { familyId: revokedMatch.familyId, revokedAt: null },
            { $set: { revokedAt: now } },
          );
          throw ApiError.unauthorized(
            'Refresh token reuse detected. Please log in again.',
            'TOKEN_REUSE_DETECTED',
          );
        }
        throw ApiError.unauthorized('Refresh session expired or invalid', 'INVALID_REFRESH_TOKEN');
      }

      const user = await User.findById(decoded.sub);
      if (!user || user.deletedAt) {
        throw ApiError.unauthorized('Account not found', 'ACCOUNT_NOT_FOUND');
      }
      if (user.status !== 'active') {
        throw ApiError.forbidden('Account is suspended', 'ACCOUNT_SUSPENDED');
      }

      const { accessToken, refreshToken: newRefreshToken } = await issueSessionAndTokens(user, {
        familyId: activeSession.familyId,
        deviceInfo: reqMeta.deviceInfo || activeSession.deviceInfo,
        ipAddress: reqMeta.ipAddress || activeSession.ipAddress,
      });

      await Session.updateOne(
        { _id: activeSession._id },
        { $set: { replacedByTokenHash: hashToken(newRefreshToken) } },
      );

      return {
        user: toSafeUserDto(user),
        accessToken,
        refreshToken: newRefreshToken,
      };
    },

    async logout(rawRefreshToken) {
      if (!rawRefreshToken) return;
      const tokenHash = hashToken(rawRefreshToken);
      await Session.updateOne({ tokenHash, revokedAt: null }, { $set: { revokedAt: new Date() } });
    },

    async logoutAll(userId) {
      const result = await Session.updateMany(
        { userId, revokedAt: null },
        { $set: { revokedAt: new Date() } },
      );
      return { revokedCount: result.modifiedCount || 0 };
    },

    async getMe(userId) {
      const user = await User.findById(userId);
      if (!user || user.deletedAt) {
        throw ApiError.unauthorized('Account not found', 'ACCOUNT_NOT_FOUND');
      }

      let ownerProfile = null;
      if (user.role === 'owner') {
        const profile = await OwnerProfile.findOne({ userId: user._id }).select(
          '_id businessName verificationStatus rejectionReason',
        );
        if (profile) {
          ownerProfile = {
            id: profile._id.toString(),
            businessName: profile.businessName,
            verificationStatus: profile.verificationStatus,
            rejectionReason: profile.rejectionReason,
          };
        }
      }

      return { user: toSafeUserDto(user), ownerProfile };
    },

    async verifyEmail(rawToken) {
      const tokenHash = hashToken(rawToken);
      const user = await User.findOne({
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpiresAt: { $gt: new Date() },
        deletedAt: null,
      }).select('+emailVerificationTokenHash +emailVerificationExpiresAt');

      if (!user) {
        throw ApiError.badRequest(
          'Invalid or expired email verification token',
          undefined,
          'INVALID_VERIFICATION_TOKEN',
        );
      }

      user.isEmailVerified = true;
      user.emailVerificationTokenHash = undefined;
      user.emailVerificationExpiresAt = undefined;
      await user.save();

      return { user: toSafeUserDto(user) };
    },

    async resendVerification(userId) {
      const user = await User.findById(userId);
      if (!user || user.deletedAt) {
        throw ApiError.notFound('Account not found', 'ACCOUNT_NOT_FOUND');
      }
      if (user.isEmailVerified) {
        return { alreadyVerified: true };
      }

      const rawVerifyToken = generateOpaqueToken(32);
      user.emailVerificationTokenHash = hashToken(rawVerifyToken);
      user.emailVerificationExpiresAt = new Date(Date.now() + EMAIL_VERIFY_TTL_MS);
      await user.save();

      await sendVerificationEmail(user, rawVerifyToken);
      return { alreadyVerified: false };
    },

    async forgotPassword(email) {
      const user = await User.findOne({ email, deletedAt: null });
      if (!user || user.status !== 'active') {
        // Generic response prevents email enumeration
        return;
      }

      const rawResetToken = generateOpaqueToken(32);
      user.passwordResetTokenHash = hashToken(rawResetToken);
      user.passwordResetExpiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
      await user.save();

      await sendPasswordResetEmail(user, rawResetToken);
    },

    async resetPassword({ token, password }) {
      const tokenHash = hashToken(token);
      const user = await User.findOne({
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: { $gt: new Date() },
        deletedAt: null,
      }).select('+passwordResetTokenHash +passwordResetExpiresAt +passwordHash');

      if (!user) {
        throw ApiError.badRequest(
          'Invalid or expired password reset token',
          undefined,
          'INVALID_RESET_TOKEN',
        );
      }

      user.passwordHash = await bcrypt.hash(password, config.bcryptRounds);
      user.passwordResetTokenHash = undefined;
      user.passwordResetExpiresAt = undefined;
      await user.save();

      // Revoke all active sessions after password reset
      await Session.updateMany(
        { userId: user._id, revokedAt: null },
        { $set: { revokedAt: new Date() } },
      );
    },
  };
}
