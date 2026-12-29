import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { MODELS, Session, User, initAllModelIndexes } from '../../src/modules/index.js';
import {
  requireEmailVerified,
  requireRoles,
} from '../../src/middleware/authorize.js';
import { hashToken } from '../../src/utils/crypto.js';
import { sendSuccess } from '../../src/utils/ApiResponse.js';

let replSet;
let sentEmails = [];

function makeConfig(overrides = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    PORT: '5000',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/arena_reserve_test',
    CORS_ORIGINS: 'http://localhost:5173',
    AUTH_RATE_LIMIT_MAX: '200',
    RATE_LIMIT_MAX: '500',
    BCRYPT_ROUNDS: '4',
    JWT_ACCESS_SECRET: 'test-access-secret-value-at-least-32-chars',
    JWT_REFRESH_SECRET: 'test-refresh-secret-value-at-least-32-chars',
    ...overrides,
  });
}

function makeMailer() {
  return {
    async sendMail(payload) {
      sentEmails.push(payload);
      return { accepted: true, mode: 'test-capture' };
    },
  };
}

function extractCookieValue(setCookieHeaders, name) {
  const arr = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  for (const header of arr) {
    if (header && header.startsWith(`${name}=`)) {
      return header.split(';')[0].slice(name.length + 1);
    }
  }
  return null;
}

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await initAllModelIndexes();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  sentEmails = [];
  await Promise.all(Object.values(MODELS).map((model) => model.deleteMany({})));
});

describe('Arena Reserve Phase 4 — Authentication & Authorization', () => {
  it('registers customer & owner, rejects admin self-signup, and prevents duplicate emails', async () => {
    const app = createApp(makeConfig(), { mailer: makeMailer() });

    const adminAttempt = await request(app).post('/api/v1/auth/register').send({
      name: 'Fake Admin',
      email: 'fake@admin.com',
      password: 'Password123',
      role: 'admin',
    });
    expect(adminAttempt.status).toBe(400);

    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Aarav Player',
      email: 'aarav@example.com',
      password: 'Password123',
      role: 'customer',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.data.user.email).toBe('aarav@example.com');
    expect(reg.body.data.user.passwordHash).toBeUndefined();
    expect(reg.headers['set-cookie']).toBeDefined();
    expect(extractCookieValue(reg.headers['set-cookie'], 'ar_access_token')).toBeTruthy();
    expect(extractCookieValue(reg.headers['set-cookie'], 'ar_refresh_token')).toBeTruthy();
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].meta.type).toBe('email_verification');

    const dup = await request(app).post('/api/v1/auth/register').send({
      name: 'Aarav Dup',
      email: 'aarav@example.com',
      password: 'Password123',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('logs in with valid credentials, returns generic 401 on invalid, and blocks suspended users', async () => {
    const app = createApp(makeConfig(), { mailer: makeMailer() });

    await request(app).post('/api/v1/auth/register').send({
      name: 'Login User',
      email: 'login@example.com',
      password: 'Password123',
    });

    const badPass = await request(app).post('/api/v1/auth/login').send({
      email: 'login@example.com',
      password: 'WrongPassword1',
    });
    const badEmail = await request(app).post('/api/v1/auth/login').send({
      email: 'missing@example.com',
      password: 'Password123',
    });
    expect(badPass.status).toBe(401);
    expect(badEmail.status).toBe(401);
    expect(badPass.body.message).toBe(badEmail.body.message);

    const ok = await request(app).post('/api/v1/auth/login').send({
      email: 'login@example.com',
      password: 'Password123',
    });
    expect(ok.status).toBe(200);

    await User.updateOne({ email: 'login@example.com' }, { $set: { status: 'suspended' } });
    const suspended = await request(app).post('/api/v1/auth/login').send({
      email: 'login@example.com',
      password: 'Password123',
    });
    expect(suspended.status).toBe(403);
    expect(suspended.body.code).toBe('ACCOUNT_SUSPENDED');
  });

  it('supports multi-device sessions, refresh rotation, and revokes familyId on token reuse', async () => {
    const app = createApp(makeConfig(), { mailer: makeMailer() });

    const desktopAgent = request.agent(app);
    const mobileAgent = request.agent(app);

    await desktopAgent.post('/api/v1/auth/register').send({
      name: 'Multi Device',
      email: 'multi@example.com',
      password: 'Password123',
    });

    const mobileLogin = await mobileAgent.post('/api/v1/auth/login').send({
      email: 'multi@example.com',
      password: 'Password123',
    });
    expect(mobileLogin.status).toBe(200);

    // Capture old mobile refresh token before rotating
    const oldMobileRefresh = extractCookieValue(
      mobileLogin.headers['set-cookie'],
      'ar_refresh_token',
    );

    const rotated = await mobileAgent.post('/api/v1/auth/refresh');
    expect(rotated.status).toBe(200);

    // Desktop session remains unaffected
    const desktopMe = await desktopAgent.get('/api/v1/auth/me');
    expect(desktopMe.status).toBe(200);

    // Replay old rotated refresh token -> reuse detection revokes entire mobile family
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`ar_refresh_token=${oldMobileRefresh}`]);
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('TOKEN_REUSE_DETECTED');

    // New mobile token in the same compromised family is now rejected too
    const mobileAfterReuse = await mobileAgent.post('/api/v1/auth/refresh');
    expect(mobileAfterReuse.status).toBe(401);
  });

  it('rejects expired refresh session even before MongoDB TTL cleanup (M-1)', async () => {
    const app = createApp(makeConfig(), { mailer: makeMailer() });
    const agent = request.agent(app);

    const reg = await agent.post('/api/v1/auth/register').send({
      name: 'Expired Session',
      email: 'expired@example.com',
      password: 'Password123',
    });
    const refreshTok = extractCookieValue(reg.headers['set-cookie'], 'ar_refresh_token');

    await Session.updateOne(
      { tokenHash: hashToken(refreshTok) },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } },
    );

    const res = await agent.post('/api/v1/auth/refresh');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('verifies email, handles forgot/reset password, and revokes all sessions on reset', async () => {
    const app = createApp(makeConfig(), { mailer: makeMailer() });
    const agent = request.agent(app);

    await agent.post('/api/v1/auth/register').send({
      name: 'Verify User',
      email: 'verify@example.com',
      password: 'Password123',
    });

    const verifyToken = sentEmails[0].meta.token;
    const verifyRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: verifyToken });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.user.isEmailVerified).toBe(true);

    // Unknown email returns generic 200 (anti-enumeration)
    const unknownForgot = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'nobody@example.com' });
    expect(unknownForgot.status).toBe(200);

    // Known email dispatches reset token
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'verify@example.com' });
    const resetEmail = sentEmails.find((e) => e.meta.type === 'password_reset');
    expect(resetEmail).toBeDefined();

    const resetRes = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: resetEmail.meta.token, password: 'NewPassword456' });
    expect(resetRes.status).toBe(200);

    // Existing refresh session was revoked
    const staleRefresh = await agent.post('/api/v1/auth/refresh');
    expect(staleRefresh.status).toBe(401);

    // Login succeeds with new password
    const newLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'verify@example.com',
      password: 'NewPassword456',
    });
    expect(newLogin.status).toBe(200);
  });

  it('supports profile update, change password, logout, and logout-all', async () => {
    const app = createApp(makeConfig(), { mailer: makeMailer() });
    const agent = request.agent(app);

    await agent.post('/api/v1/auth/register').send({
      name: 'Profile User',
      email: 'profile@example.com',
      password: 'Password123',
    });

    // Strict Zod rejects privileged field injection
    const badPatch = await agent.patch('/api/v1/users/profile').send({ role: 'admin' });
    expect(badPatch.status).toBe(400);

    const okPatch = await agent
      .patch('/api/v1/users/profile')
      .send({ name: 'Updated Name', phone: '+919876543210' });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.data.user.name).toBe('Updated Name');

    const logoutAll = await agent.post('/api/v1/auth/logout-all');
    expect(logoutAll.status).toBe(200);
    expect(logoutAll.body.data.revokedCount).toBeGreaterThanOrEqual(1);

    // Log back in, then change password -> revokes all sessions & clears cookies
    await agent.post('/api/v1/auth/login').send({
      email: 'profile@example.com',
      password: 'Password123',
    });

    const chPass = await agent.patch('/api/v1/users/change-password').send({
      currentPassword: 'Password123',
      newPassword: 'ChangedPass99',
    });
    expect(chPass.status).toBe(200);

    const meAfterChange = await agent.get('/api/v1/auth/me');
    expect(meAfterChange.status).toBe(401);
  });

  it('enforces RBAC, email-verification guards, and CSRF origin checks', async () => {
    const app = createApp(makeConfig(), {
      mailer: makeMailer(),
      mountExtraRoutes(expressApp, { authenticate }) {
        expressApp.get('/test/admin-only', authenticate, requireRoles('admin'), (_req, res) =>
          sendSuccess(res, { data: { ok: true } }),
        );
        expressApp.get(
          '/test/verified-only',
          authenticate,
          requireEmailVerified,
          (_req, res) => sendSuccess(res, { data: { ok: true } }),
        );
      },
    });

    const unauth = await request(app).get('/test/admin-only');
    expect(unauth.status).toBe(401);

    const agent = request.agent(app);
    await agent.post('/api/v1/auth/register').send({
      name: 'Customer Guard',
      email: 'guard@example.com',
      password: 'Password123',
      role: 'customer',
    });

    const wrongRole = await agent.get('/test/admin-only');
    expect(wrongRole.status).toBe(403);
    expect(wrongRole.body.code).toBe('FORBIDDEN_ROLE');

    const unverified = await agent.get('/test/verified-only');
    expect(unverified.status).toBe(403);
    expect(unverified.body.code).toBe('EMAIL_NOT_VERIFIED');

    const csrfBlocked = await agent
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://attacker.example');
    expect(csrfBlocked.status).toBe(403);
  });

  it('allows only one winner when concurrent requests rotate the same refresh token', async () => {
    const app = createApp(makeConfig(), { mailer: makeMailer() });

    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Atomic Refresh',
      email: 'atomic@example.com',
      password: 'Password123',
    });
    const refreshTok = extractCookieValue(reg.headers['set-cookie'], 'ar_refresh_token');

    const results = await Promise.all(
      [1, 2, 3, 4].map(() =>
        request(app)
          .post('/api/v1/auth/refresh')
          .set('Cookie', [`ar_refresh_token=${refreshTok}`]),
      ),
    );

    const winners = results.filter((r) => r.status === 200);
    const rejected = results.filter((r) => r.status === 401);
    expect(winners).toHaveLength(1);
    expect(rejected).toHaveLength(3);
  });
});
