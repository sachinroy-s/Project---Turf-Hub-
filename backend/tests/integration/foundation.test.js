import http from 'node:http';
import request from 'supertest';
import { z } from 'zod';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../../src/config/db.js';
import { createLogger } from '../../src/config/logger.js';
import { createApp } from '../../src/app.js';
import { createGracefulShutdown, startBackgroundJobs } from '../../src/server.js';
import { validate } from '../../src/middleware/validate.js';
import { ApiError } from '../../src/utils/ApiError.js';
import { sendSuccess } from '../../src/utils/ApiResponse.js';

function makeTestConfig(overrides = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    PORT: '5000',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/arena_reserve_test',
    CORS_ORIGINS: 'http://localhost:5173,https://arenareserve.in',
    ENABLE_SWAGGER: 'true',
    RATE_LIMIT_MAX: '50',
    JWT_ACCESS_SECRET: 'test-access-secret-value-at-least-32-chars',
    JWT_REFRESH_SECRET: 'test-refresh-secret-value-at-least-32-chars',
    ...overrides,
  });
}

describe('Arena Reserve Phase 3 — Backend Foundation & Express Infrastructure', () => {
  it('validates environment config and rejects missing JWT secrets or unsafe production settings', () => {
    expect(() => loadEnv({ NODE_ENV: 'development' })).toThrow(/MONGODB_URI/i);
    expect(() =>
      loadEnv({ NODE_ENV: 'development', MONGODB_URI: 'mongodb://127.0.0.1:27017/dev' }),
    ).toThrow(/JWT_ACCESS_SECRET/i);
    expect(() =>
      loadEnv({
        NODE_ENV: 'test',
        MONGODB_URI: 'mongodb://127.0.0.1:27017/test',
        JWT_ACCESS_SECRET: 'same-secret-value-at-least-32-chars-long',
        JWT_REFRESH_SECRET: 'same-secret-value-at-least-32-chars-long',
      }),
    ).toThrow(/distinct/i);
    expect(() =>
      loadEnv({
        NODE_ENV: 'development',
        MONGODB_URI: 'mongodb://127.0.0.1:27017/dev',
        JWT_ACCESS_SECRET: 'replace-with-strong-access-secret-min-32-chars',
        JWT_REFRESH_SECRET: 'replace-with-strong-refresh-secret-min-32-chars',
      }),
    ).toThrow(/placeholder/i);
    expect(() =>
      loadEnv({ NODE_ENV: 'development', MONGODB_URI: 'http://not-mongo' }),
    ).toThrow(/mongodb:\/\//i);
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb://127.0.0.1:27017/prod',
        CORS_ORIGINS: '*',
        JWT_ACCESS_SECRET: 'test-prod-access-secret-minimum-32-characters-long',
        JWT_REFRESH_SECRET: 'test-prod-refresh-secret-minimum-32-characters-long',
      }),
    ).toThrow(/CORS_ORIGINS/i);

    const validProd = loadEnv({
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/prod',
      CORS_ORIGINS: 'https://arenareserve.in',
      ENABLE_SWAGGER: 'false',
      JWT_ACCESS_SECRET: 'test-prod-access-secret-minimum-32-characters-long',
      JWT_REFRESH_SECRET: 'test-prod-refresh-secret-minimum-32-characters-long',
    });
    expect(validProd.isProduction).toBe(true);
    expect(validProd.enableSwagger).toBe(false);
    expect(validProd.corsOrigins).toEqual(['https://arenareserve.in']);
  });

  it('serves API root, health, and OpenAPI JSON with standard envelope and security headers', async () => {
    const app = createApp(makeTestConfig());

    const rootRes = await request(app).get('/api/v1');
    expect(rootRes.status).toBe(200);
    expect(rootRes.body).toMatchObject({
      success: true,
      data: { name: 'Arena Reserve API', version: 'v1', status: 'operational' },
    });
    expect(rootRes.headers['x-request-id']).toBeDefined();
    expect(rootRes.headers['x-powered-by']).toBeUndefined();
    expect(rootRes.headers['x-content-type-options']).toBe('nosniff');
    expect(rootRes.headers['ratelimit-limit']).toBe('50');

    const healthRes = await request(app).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.success).toBe(true);
    expect(healthRes.body.data.status).toBe('ok');

    const docsRes = await request(app).get('/api-docs.json');
    expect(docsRes.status).toBe(200);
    expect(docsRes.body.openapi).toBe('3.0.3');
  });

  it('disables Swagger when ENABLE_SWAGGER=false', async () => {
    const app = createApp(makeTestConfig({ ENABLE_SWAGGER: 'false' }));
    const res = await request(app).get('/api-docs.json');
    expect(res.status).toBe(404);
  });

  it('returns standard 404 envelope for unknown routes', async () => {
    const app = createApp(makeTestConfig());
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      success: false,
      code: 'ROUTE_NOT_FOUND',
    });
    expect(res.body.requestId).toBeDefined();
  });

  it('handles malformed JSON with 400 INVALID_JSON envelope', async () => {
    const app = createApp(makeTestConfig());
    const res = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{bad-json');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      success: false,
      code: 'INVALID_JSON',
    });
  });

  it('enforces CORS allowlist for trusted vs untrusted origins', async () => {
    const app = createApp(makeTestConfig());

    const allowed = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:5173');
    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const blocked = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'https://evil-site.example');
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('CORS_FORBIDDEN');
  });

  it('handles centralized errors, validation middleware, and hides stack traces in production', async () => {
    const prodConfig = loadEnv({
      NODE_ENV: 'production',
      LOG_LEVEL: 'silent',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/prod',
      CORS_ORIGINS: 'https://arenareserve.in',
      ENABLE_SWAGGER: 'false',
      JWT_ACCESS_SECRET: 'test-prod-access-secret-minimum-32-characters-long',
      JWT_REFRESH_SECRET: 'test-prod-refresh-secret-minimum-32-characters-long',
    });

    const app = createApp(prodConfig, {
      logger: createLogger('silent'),
      mountExtraRoutes(expressApp) {
        expressApp.post(
          '/test/validate',
          validate({
            body: z.object({
              name: z.string().min(2),
              slots: z.number().int().min(1),
            }),
          }),
          (req, res) => sendSuccess(res, { data: req.body }),
        );

        expressApp.get('/test/api-error', (_req, _res, next) => {
          next(ApiError.conflict('Slot already taken', 'SLOT_TAKEN'));
        });

        expressApp.get('/test/crash', (_req, _res, next) => {
          next(new Error('secret database password leaked?'));
        });
      },
    });

    const badVal = await request(app).post('/test/validate').send({ name: 'A', slots: 0 });
    expect(badVal.status).toBe(400);
    expect(badVal.body.code).toBe('VALIDATION_ERROR');
    expect(badVal.body.errors.length).toBeGreaterThanOrEqual(2);

    const goodVal = await request(app).post('/test/validate').send({ name: 'Turf', slots: 2 });
    expect(goodVal.status).toBe(200);
    expect(goodVal.body.data).toEqual({ name: 'Turf', slots: 2 });

    const apiErr = await request(app).get('/test/api-error');
    expect(apiErr.status).toBe(409);
    expect(apiErr.body).toMatchObject({
      success: false,
      code: 'SLOT_TAKEN',
      message: 'Slot already taken',
    });

    const crash = await request(app).get('/test/crash');
    expect(crash.status).toBe(500);
    expect(crash.body.message).toBe('Internal server error');
    expect(crash.body.stack).toBeUndefined();
  });

  it('rejects cleanly when connecting to an unreachable MongoDB URI', async () => {
    await expect(
      connectDatabase('mongodb://127.0.0.1:1/unreachable', {
        logger: createLogger('silent'),
        serverSelectionTimeoutMS: 500,
      }),
    ).rejects.toThrow();
  });

  describe('Database readiness & graceful shutdown lifecycle', () => {
    let replSet;

    beforeAll(async () => {
      replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    });

    afterAll(async () => {
      await disconnectDatabase({ logger: createLogger('silent') });
      if (replSet) await replSet.stop();
    });

    it('reports /api/v1/ready as 503 when disconnected, 200 when connected, and shuts down gracefully', async () => {
      const app = createApp(makeTestConfig());
      const logger = createLogger('silent');

      await disconnectDatabase({ logger });
      const notReady = await request(app).get('/api/v1/ready');
      expect(notReady.status).toBe(503);
      expect(notReady.body.code).toBe('DATABASE_NOT_READY');

      await connectDatabase(replSet.getUri(), { logger });
      const ready = await request(app).get('/api/v1/ready');
      expect(ready.status).toBe(200);
      expect(ready.body.data.database).toBe('connected');

      const server = http.createServer(app);
      await new Promise((resolve) => server.listen(0, resolve));

      let exitCode = null;
      const shutdown = createGracefulShutdown({
        server,
        logger,
        timeoutMs: 3000,
        onComplete: (code) => {
          exitCode = code;
        },
      });

      await shutdown('SIGTERM');
      expect(exitCode).toBe(0);
    });

    it('schedules both background jobs via startBackgroundJobs and stops them on graceful shutdown', async () => {
      const logger = createLogger('silent');
      let expireCalls = 0;
      let completeCalls = 0;

      const jobs = startBackgroundJobs({
        logger,
        expireIntervalMs: 25,
        completeIntervalMs: 25,
        expireJob: async () => {
          expireCalls += 1;
          return { ran: true };
        },
        completeJob: async () => {
          completeCalls += 1;
          return { ran: true };
        },
      });

      await new Promise((resolve) => setTimeout(resolve, 90));
      expect(expireCalls).toBeGreaterThanOrEqual(1);
      expect(completeCalls).toBeGreaterThanOrEqual(1);

      const callsAtStop = expireCalls;
      jobs.stop();
      await new Promise((resolve) => setTimeout(resolve, 70));
      expect(expireCalls).toBe(callsAtStop);
    });
  });
});
