import { z } from 'zod';

const PLACEHOLDER_SECRET_PREFIXES = ['replace-with-', 'dev-only-', 'changeme', 'your-secret'];

function isPlaceholderSecret(secret) {
  const lower = String(secret || '').toLowerCase();
  return PLACEHOLDER_SECRET_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    MONGODB_URI: z
      .string()
      .min(1, 'MONGODB_URI is required')
      .refine(
        (val) => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
        'MONGODB_URI must start with mongodb:// or mongodb+srv://',
      ),
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    BODY_LIMIT: z.string().default('1mb'),
    RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .default(15 * 60 * 1000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(20),
    ENABLE_SWAGGER: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10000),
    JWT_ACCESS_SECRET: z
      .string({ required_error: 'JWT_ACCESS_SECRET is required' })
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z
      .string({ required_error: 'JWT_REFRESH_SECRET is required' })
      .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    FRONTEND_URL: z.string().default('http://localhost:5173'),
    RAZORPAY_KEY_ID: z.string().optional().default(''),
    RAZORPAY_KEY_SECRET: z.string().optional().default(''),
    RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(''),
  })
  .superRefine((data, ctx) => {
    const origins = data.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean);

    if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct',
      });
    }

    if (isPlaceholderSecret(data.JWT_ACCESS_SECRET)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_ACCESS_SECRET'],
        message: 'JWT_ACCESS_SECRET must not use a placeholder value',
      });
    }
    if (isPlaceholderSecret(data.JWT_REFRESH_SECRET)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must not use a placeholder value',
      });
    }

    if (data.NODE_ENV === 'production') {
      if (origins.length === 0 || origins.includes('*')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGINS'],
          message: 'Production CORS_ORIGINS must list explicit trusted origins and never "*"',
        });
      }
    }
  });

/**
 * Validate raw environment object and return immutable typed config.
 * Never prints secret values in error messages.
 */
export function loadEnv(rawEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'ENV'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const corsOrigins = parsed.data.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const isProduction = parsed.data.NODE_ENV === 'production';

  return Object.freeze({
    nodeEnv: parsed.data.NODE_ENV,
    isProduction,
    isTest: parsed.data.NODE_ENV === 'test',
    port: parsed.data.PORT,
    logLevel: parsed.data.NODE_ENV === 'test' ? 'silent' : parsed.data.LOG_LEVEL,
    mongodbUri: parsed.data.MONGODB_URI,
    corsOrigins,
    bodyLimit: parsed.data.BODY_LIMIT,
    rateLimitWindowMs: parsed.data.RATE_LIMIT_WINDOW_MS,
    rateLimitMax: parsed.data.RATE_LIMIT_MAX,
    authRateLimitMax: parsed.data.AUTH_RATE_LIMIT_MAX,
    enableSwagger: parsed.data.ENABLE_SWAGGER,
    shutdownTimeoutMs: parsed.data.SHUTDOWN_TIMEOUT_MS,
    jwt: Object.freeze({
      accessSecret: parsed.data.JWT_ACCESS_SECRET,
      refreshSecret: parsed.data.JWT_REFRESH_SECRET,
      accessExpiresIn: parsed.data.JWT_ACCESS_EXPIRES_IN,
      refreshExpiresIn: parsed.data.JWT_REFRESH_EXPIRES_IN,
      refreshTtlDays: parsed.data.JWT_REFRESH_TTL_DAYS,
    }),
    cookie: Object.freeze({
      secure: parsed.data.COOKIE_SECURE ?? isProduction,
      sameSite: parsed.data.COOKIE_SAME_SITE,
    }),
    bcryptRounds:
      parsed.data.NODE_ENV === 'test'
        ? Math.min(parsed.data.BCRYPT_ROUNDS, 4)
        : parsed.data.BCRYPT_ROUNDS,
    frontendUrl: parsed.data.FRONTEND_URL.replace(/\/+$/, ''),
    razorpay: Object.freeze({
      keyId: parsed.data.RAZORPAY_KEY_ID,
      keySecret: parsed.data.RAZORPAY_KEY_SECRET,
      webhookSecret: parsed.data.RAZORPAY_WEBHOOK_SECRET,
    }),
  });
}
