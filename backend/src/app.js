import express from 'express';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import { createLogger } from './config/logger.js';
import { createMailer } from './config/mailer.js';
import { createMediaAdapter } from './config/media.js';
import { createRazorpayAdapter } from './config/razorpay.js';
import { buildOpenApiSpec } from './config/swagger.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { createRequestLogger } from './middleware/requestLogger.js';
import { createCorsMiddleware, createSecurityHeaders } from './middleware/security.js';
import { createCsrfMiddleware } from './middleware/csrf.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { createAuthenticateMiddleware } from './middleware/authenticate.js';
import { notFoundHandler } from './middleware/notFound.js';
import { createErrorHandler } from './middleware/errorHandler.js';
import { createSystemRouter } from './routes/system.routes.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createUserRouter } from './modules/users/user.routes.js';
import { createOwnerRouter } from './modules/owners/owner.routes.js';
import { createCategoryRouter } from './modules/categories/category.routes.js';
import { createTurfRouter } from './modules/turfs/turf.routes.js';
import { createAvailabilityRouter } from './modules/availability/availability.routes.js';
import { createBookingRouter } from './modules/bookings/booking.routes.js';
import {
  createPaymentRouter,
  createPaymentWebhookHandler,
} from './modules/payments/payment.routes.js';

/**
 * Pure Express app factory (testable via Supertest without listening).
 */
export function createApp(
  config,
  { logger = createLogger(config.logLevel), mailer, media, razorpay, mountExtraRoutes } = {},
) {
  const app = express();
  const activeMailer = mailer || createMailer({ logger, isProduction: config.isProduction });
  const activeMedia = media || createMediaAdapter({ logger });
  const activeRazorpay = razorpay || createRazorpayAdapter(config.razorpay);
  const authenticate = createAuthenticateMiddleware(config.jwt);

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Request correlation, security headers, CORS, CSRF, logging, rate limit
  app.use(requestIdMiddleware);
  app.use(createSecurityHeaders());
  app.use(createCorsMiddleware(config.corsOrigins));
  app.use(createCsrfMiddleware(config.corsOrigins));
  app.use(createRequestLogger(logger));

  // CRITICAL (Point 3 & Fix 5): Raw-body Razorpay webhook MUST be mounted BEFORE
  // both global rate limiter AND express.json() so HMAC verifies raw bytes cleanly.
  app.post(
    '/api/v1/payments/webhook',
    express.raw({ type: 'application/json', limit: config.bodyLimit }),
    createPaymentWebhookHandler({ razorpay: activeRazorpay }),
  );

  app.use(
    createRateLimiter({
      windowMs: config.rateLimitWindowMs,
      max: config.rateLimitMax,
    }),
  );

  // Body & cookie parsing
  app.use(express.json({ limit: config.bodyLimit }));
  app.use(express.urlencoded({ extended: true, limit: config.bodyLimit }));
  app.use(cookieParser());

  // Swagger / OpenAPI docs (gated via ENABLE_SWAGGER)
  if (config.enableSwagger) {
    const spec = buildOpenApiSpec();
    app.get('/api-docs.json', (_req, res) => res.json(spec));
    app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(spec));
  }

  // Versioned REST API routes
  app.use('/api/v1', createSystemRouter({ version: 'v1' }));
  app.use('/api/v1/auth', createAuthRouter({ config, mailer: activeMailer, authenticate }));
  app.use('/api/v1/users', createUserRouter({ config, authenticate }));
  app.use('/api/v1/owners', createOwnerRouter({ authenticate }));
  app.use('/api/v1/categories', createCategoryRouter({ authenticate }));
  app.use('/api/v1/turfs', createTurfRouter({ authenticate, media: activeMedia }));
  app.use('/api/v1/availability', createAvailabilityRouter({ authenticate }));
  app.use('/api/v1/bookings', createBookingRouter({ authenticate }));
  app.use('/api/v1/payments', createPaymentRouter({ authenticate, razorpay: activeRazorpay }));

  if (typeof mountExtraRoutes === 'function') {
    mountExtraRoutes(app, {
      authenticate,
      media: activeMedia,
      mailer: activeMailer,
      razorpay: activeRazorpay,
    });
  }

  // 404 & centralized error handler
  app.use(notFoundHandler);
  app.use(createErrorHandler({ isProduction: config.isProduction, logger }));

  return app;
}
