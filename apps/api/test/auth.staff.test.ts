import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  createTestApp,
  loginStaff,
  refreshCookie,
  resetDatabase,
  seedTwoTenants,
  testPrisma,
  TEST_PASSWORD,
} from './helpers';

describe('staff authentication', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let fixture: Awaited<ReturnType<typeof seedTwoTenants>>;

  beforeEach(async () => {
    await resetDatabase();
    fixture = await seedTwoTenants();
    ctx = createTestApp();
  });

  describe('POST /auth/login', () => {
    it('returns an access token and sets an httpOnly refresh cookie', async () => {
      const res = await request(ctx.app)
        .post('/api/v1/auth/login')
        .send({ email: 'ADMIN@a.test ', password: TEST_PASSWORD });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body).not.toHaveProperty('refreshToken');

      const cookie = (res.headers['set-cookie'] as unknown as string[])[0] ?? '';
      expect(cookie).toMatch(/^ma_rt=/);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
      expect(cookie).toMatch(/SameSite=Lax/);
    });

    it('gives the same error for a wrong password and an unknown email', async () => {
      const wrongPassword = await request(ctx.app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@a.test', password: 'wrong-password' });
      const unknownEmail = await request(ctx.app)
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@a.test', password: 'wrong-password' });

      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(wrongPassword.body).toEqual(unknownEmail.body);
      expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('rejects deactivated accounts', async () => {
      await testPrisma.user.update({
        where: { id: fixture.users.adminA.id },
        data: { isActive: false },
      });
      const res = await request(ctx.app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@a.test', password: TEST_PASSWORD });
      expect(res.status).toBe(401);
    });

    it('validates the body', async () => {
      const res = await request(ctx.app).post('/api/v1/auth/login').send({ email: 'not-an-email' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('rate-limits repeated attempts on one account', async () => {
      const attempt = () =>
        request(ctx.app)
          .post('/api/v1/auth/login')
          .send({ email: 'admin@a.test', password: 'wrong-password' });
      for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401);

      const blocked = await attempt();
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('RATE_LIMITED');
      expect(blocked.headers['retry-after']).toBeDefined();
    });

    it('writes audit entries for success and failure', async () => {
      await request(ctx.app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@a.test', password: 'wrong-password' });
      await loginStaff(ctx.app, 'admin@a.test');

      const actions = await testPrisma.auditLog.findMany({
        where: { actorId: fixture.users.adminA.id },
        orderBy: { createdAt: 'asc' },
        select: { action: true },
      });
      expect(actions.map((a) => a.action)).toEqual(['auth.login_failed', 'auth.login']);
    });
  });

  describe('GET /auth/me', () => {
    it('returns the profile with hospital memberships', async () => {
      const { accessToken } = await loginStaff(ctx.app, 'doctor@a.test');
      const res = await request(ctx.app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        email: 'doctor@a.test',
        isSuperAdmin: false,
        memberships: [
          { hospitalId: fixture.hospitalA.id, hospitalSlug: 'hospital-a', role: 'DOCTOR' },
        ],
      });
      expect(res.body).not.toHaveProperty('passwordHash');
    });

    it('requires a valid access token', async () => {
      expect((await request(ctx.app).get('/api/v1/auth/me')).status).toBe(401);
      const tampered = await request(ctx.app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer not.a.jwt');
      expect(tampered.status).toBe(401);
      expect(tampered.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('POST /auth/refresh', () => {
    it('rotates the refresh token and issues a new access token', async () => {
      const { cookie } = await loginStaff(ctx.app, 'admin@a.test');
      const res = await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', cookie);

      expect(res.status).toBe(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
      const rotated = refreshCookie(res, 'ma_rt');
      expect(rotated).not.toBe(cookie);
    });

    it('detects reuse of a rotated token and revokes the whole session family', async () => {
      const { cookie: original } = await loginStaff(ctx.app, 'admin@a.test');
      const first = await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', original);
      const rotated = refreshCookie(first, 'ma_rt');

      // An attacker replays the original token...
      const replay = await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', original);
      expect(replay.status).toBe(401);
      expect(replay.body.error.code).toBe('INVALID_REFRESH_TOKEN');

      // ...so the legitimate, newer token is revoked too.
      const legit = await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', rotated);
      expect(legit.status).toBe(401);

      // Both presentations of a revoked token are recorded: the replay, then the now-revoked newer token.
      const audit = await testPrisma.auditLog.count({
        where: { action: 'auth.refresh_reuse_detected' },
      });
      expect(audit).toBe(2);
    });

    it('rejects a missing or unknown cookie', async () => {
      expect((await request(ctx.app).post('/api/v1/auth/refresh')).status).toBe(401);
      const unknown = await request(ctx.app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', 'ma_rt=made-up-token');
      expect(unknown.status).toBe(401);
    });

    it('rejects an expired refresh token', async () => {
      const { cookie } = await loginStaff(ctx.app, 'admin@a.test');
      ctx.clock.advanceSeconds(31 * 86_400);
      const res = await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', cookie);
      expect(res.status).toBe(401);
    });

    it('stops refreshing once the account is deactivated', async () => {
      const { cookie } = await loginStaff(ctx.app, 'admin@a.test');
      await testPrisma.user.update({
        where: { id: fixture.users.adminA.id },
        data: { isActive: false },
      });
      const res = await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', cookie);
      expect(res.status).toBe(401);
    });

    it('stores only hashes of refresh tokens', async () => {
      const { cookie } = await loginStaff(ctx.app, 'admin@a.test');
      const raw = cookie.split('=')[1] ?? '';
      const stored = await testPrisma.refreshToken.findMany({ select: { tokenHash: true } });
      expect(stored).toHaveLength(1);
      expect(stored[0]?.tokenHash).not.toBe(raw);
      expect(stored[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  describe('POST /auth/logout', () => {
    it('revokes the session and clears the cookie', async () => {
      const { cookie } = await loginStaff(ctx.app, 'admin@a.test');
      const res = await request(ctx.app).post('/api/v1/auth/logout').set('Cookie', cookie);
      expect(res.status).toBe(204);
      expect((res.headers['set-cookie'] as unknown as string[])[0]).toMatch(/ma_rt=;/);

      const after = await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', cookie);
      expect(after.status).toBe(401);
    });
  });
});
