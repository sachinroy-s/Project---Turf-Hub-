import jwt from 'jsonwebtoken';
import { ApiError } from './ApiError.js';

export function signAccessToken(payload, jwtConfig) {
  return jwt.sign(
    {
      sub: String(payload.userId),
      role: payload.role,
      type: 'access',
    },
    jwtConfig.accessSecret,
    { expiresIn: jwtConfig.accessExpiresIn },
  );
}

export function verifyAccessToken(token, jwtConfig) {
  try {
    const decoded = jwt.verify(token, jwtConfig.accessSecret);
    if (decoded.type !== 'access' || !decoded.sub) {
      throw ApiError.unauthorized('Invalid access token', 'INVALID_TOKEN');
    }
    return decoded;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'TokenExpiredError') {
      throw ApiError.unauthorized('Access token expired', 'TOKEN_EXPIRED');
    }
    throw ApiError.unauthorized('Invalid access token', 'INVALID_TOKEN');
  }
}

export function signRefreshToken(payload, jwtConfig) {
  return jwt.sign(
    {
      sub: String(payload.userId),
      sid: String(payload.sessionId),
      fam: String(payload.familyId),
      jti: String(payload.jti),
      type: 'refresh',
    },
    jwtConfig.refreshSecret,
    { expiresIn: jwtConfig.refreshExpiresIn },
  );
}

export function verifyRefreshToken(token, jwtConfig) {
  try {
    const decoded = jwt.verify(token, jwtConfig.refreshSecret);
    if (decoded.type !== 'refresh' || !decoded.sub || !decoded.fam) {
      throw ApiError.unauthorized('Invalid refresh token', 'INVALID_REFRESH_TOKEN');
    }
    return decoded;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'TokenExpiredError') {
      throw ApiError.unauthorized('Refresh token expired', 'REFRESH_TOKEN_EXPIRED');
    }
    throw ApiError.unauthorized('Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }
}
