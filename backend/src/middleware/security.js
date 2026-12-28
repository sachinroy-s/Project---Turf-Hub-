import cors from 'cors';
import helmet from 'helmet';
import { ApiError } from '../utils/ApiError.js';

export function createSecurityHeaders() {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
      },
    },
    crossOriginEmbedderPolicy: false,
  });
}

export function createCorsMiddleware(corsOrigins = []) {
  const allowSet = new Set(corsOrigins);

  return cors({
    origin(origin, callback) {
      // Allow non-browser requests (curl, server-to-server, Supertest) with no Origin header
      if (!origin) return callback(null, true);
      if (allowSet.has(origin)) return callback(null, true);
      return callback(ApiError.forbidden('Origin not allowed by CORS policy', 'CORS_FORBIDDEN'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'Idempotency-Key'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });
}
