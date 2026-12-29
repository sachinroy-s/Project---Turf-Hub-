import { ApiError } from '../utils/ApiError.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Origin/Referer CSRF protection for cookie-authenticated state-changing requests.
 * Non-browser requests without Origin/Referer pass through; webhook paths are exempted
 * because they authenticate via raw-body HMAC signature (Phase 7).
 */
export function createCsrfMiddleware(corsOrigins = [], { exemptPaths = ['/api/v1/payments/webhook'] } = {}) {
  const allowSet = new Set(corsOrigins);
  const exemptSet = new Set(exemptPaths);

  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();

    const pathOnly = req.originalUrl.split('?')[0];
    if (exemptSet.has(pathOnly)) return next();

    const origin = req.get('Origin');
    const referer = req.get('Referer');

    // Non-browser API clients (curl, Supertest, server-to-server)
    if (!origin && !referer) return next();

    if (origin) {
      if (allowSet.has(origin)) return next();
      return next(ApiError.forbidden('Invalid request origin', 'CSRF_ORIGIN_REJECTED'));
    }

    try {
      const refererOrigin = new URL(referer).origin;
      if (allowSet.has(refererOrigin)) return next();
      return next(ApiError.forbidden('Invalid request referer', 'CSRF_REFERER_REJECTED'));
    } catch {
      return next(ApiError.forbidden('Malformed referer header', 'CSRF_REFERER_REJECTED'));
    }
  };
}
