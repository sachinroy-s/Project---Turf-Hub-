import { User } from '../modules/users/user.model.js';
import { ApiError } from '../utils/ApiError.js';
import { ACCESS_COOKIE_NAME } from '../utils/cookies.js';
import { verifyAccessToken } from '../utils/jwt.js';

/**
 * Verifies the HTTP-only access token cookie and attaches safe user context to req.user.
 * Rejects suspended or soft-deleted accounts immediately.
 */
export function createAuthenticateMiddleware(jwtConfig) {
  return async function authenticate(req, _res, next) {
    try {
      const token = req.cookies?.[ACCESS_COOKIE_NAME];
      if (!token) {
        return next(ApiError.unauthorized('Authentication required', 'AUTH_REQUIRED'));
      }

      const decoded = verifyAccessToken(token, jwtConfig);
      const user = await User.findById(decoded.sub).select(
        '_id name email role isEmailVerified status deletedAt',
      );

      if (!user || user.deletedAt) {
        return next(ApiError.unauthorized('Account not found', 'ACCOUNT_NOT_FOUND'));
      }

      if (user.status !== 'active') {
        return next(ApiError.forbidden('Account is suspended', 'ACCOUNT_SUSPENDED'));
      }

      req.user = {
        _id: user._id,
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        isEmailVerified: user.isEmailVerified,
        status: user.status,
      };

      return next();
    } catch (err) {
      return next(err);
    }
  };
}
