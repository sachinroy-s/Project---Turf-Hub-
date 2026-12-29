import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { createAuthRateLimiter } from '../../middleware/rateLimit.js';
import { createAuthService } from './auth.service.js';
import { createAuthController } from './auth.controller.js';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from './auth.validation.js';

export function createAuthRouter({ config, mailer, authenticate }) {
  const router = Router();
  const authService = createAuthService({ config, mailer });
  const controller = createAuthController({ authService, config });

  const authLimiter = createAuthRateLimiter({
    windowMs: config.rateLimitWindowMs,
    max: config.authRateLimitMax,
  });

  router.post('/register', authLimiter, validate(registerSchema), asyncHandler(controller.register));
  router.post('/login', authLimiter, validate(loginSchema), asyncHandler(controller.login));
  router.post('/refresh', authLimiter, asyncHandler(controller.refresh));
  router.post('/logout', asyncHandler(controller.logout));
  router.post('/logout-all', authenticate, asyncHandler(controller.logoutAll));
  router.get('/me', authenticate, asyncHandler(controller.me));
  router.post('/verify-email', authLimiter, validate(verifyEmailSchema), asyncHandler(controller.verifyEmail));
  router.post('/resend-verification', authenticate, authLimiter, asyncHandler(controller.resendVerification));
  router.post('/forgot-password', authLimiter, validate(forgotPasswordSchema), asyncHandler(controller.forgotPassword));
  router.post('/reset-password', authLimiter, validate(resetPasswordSchema), asyncHandler(controller.resetPassword));

  return router;
}
