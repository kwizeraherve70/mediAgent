import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  createTestApp,
  loginStaff,
  resetDatabase,
  seedTwoTenants,
  testPrisma,
  TEST_PASSWORD,
} from './helpers';

const NEW_PASSWORD = 'a-brand-new-password-99';

describe('password reset', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let fixture: Awaited<ReturnType<typeof seedTwoTenants>>;

  beforeEach(async () => {
    await resetDatabase();
    fixture = await seedTwoTenants();
    ctx = createTestApp();
  });

  const forgot = (email: string) =>
    request(ctx.app).post('/api/v1/auth/password/forgot').send({ email });
  const reset = (token: string, password = NEW_PASSWORD) =>
    request(ctx.app).post('/api/v1/auth/password/reset').send({ token, password });

  it('answers 202 for unknown emails without sending anything', async () => {
    const res = await forgot('nobody@a.test');
    expect(res.status).toBe(202);
    expect(ctx.mailer.sent).toHaveLength(0);
  });

  it('emails a reset link to the web app', async () => {
    expect((await forgot('admin@a.test')).status).toBe(202);
    expect(ctx.mailer.sent).toHaveLength(1);
    expect(ctx.mailer.sent[0]?.to).toBe('admin@a.test');
    expect(ctx.mailer.sent[0]?.text).toContain('http://localhost:3000/en/reset-password?token=');
  });

  it('sets the new password, signs out every session, and is single-use', async () => {
    const session = await loginStaff(ctx.app, 'admin@a.test');
    await forgot('admin@a.test');
    const token = ctx.mailer.lastToken();

    expect((await reset(token)).status).toBe(204);

    // Old password no longer works, new one does.
    const oldLogin = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@a.test', password: TEST_PASSWORD });
    expect(oldLogin.status).toBe(401);
    await loginStaff(ctx.app, 'admin@a.test', NEW_PASSWORD);

    // Existing sessions were revoked.
    const refresh = await request(ctx.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', session.cookie);
    expect(refresh.status).toBe(401);

    // The link can't be used twice.
    const again = await reset(token, 'yet-another-password-1');
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('TOKEN_INVALID');
  });

  it('rejects expired links and weak passwords', async () => {
    await forgot('admin@a.test');
    const token = ctx.mailer.lastToken();

    const weak = await reset(token, 'short');
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');

    ctx.clock.advanceSeconds(31 * 60);
    expect((await reset(token)).status).toBe(400);
  });

  it('only the newest reset link works', async () => {
    await forgot('admin@a.test');
    const first = ctx.mailer.lastToken();
    await forgot('admin@a.test');
    expect((await reset(first)).status).toBe(400);
    expect((await reset(ctx.mailer.lastToken())).status).toBe(204);
    expect(fixture.users.adminA.email).toBe('admin@a.test');
  });
});

describe('email verification', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let fixture: Awaited<ReturnType<typeof seedTwoTenants>>;

  beforeEach(async () => {
    await resetDatabase();
    fixture = await seedTwoTenants();
    ctx = createTestApp();
  });

  it('sends a verification link to the signed-in user and verifies on use', async () => {
    const { accessToken } = await loginStaff(ctx.app, 'doctor@a.test');
    const send = await request(ctx.app)
      .post('/api/v1/auth/email/verification')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(send.status).toBe(202);
    expect(ctx.mailer.sent[0]?.text).toContain('/en/verify-email?token=');

    const verify = await request(ctx.app)
      .post('/api/v1/auth/email/verify')
      .send({ token: ctx.mailer.lastToken() });
    expect(verify.status).toBe(204);

    const user = await testPrisma.user.findUniqueOrThrow({
      where: { id: fixture.users.doctorA.id },
    });
    expect(user.emailVerifiedAt).not.toBeNull();

    const me = await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(me.body.emailVerified).toBe(true);
  });

  it('a password-reset token cannot verify an email', async () => {
    await request(ctx.app).post('/api/v1/auth/password/forgot').send({ email: 'doctor@a.test' });
    const res = await request(ctx.app)
      .post('/api/v1/auth/email/verify')
      .send({ token: ctx.mailer.lastToken() });
    expect(res.status).toBe(400);
  });

  it('requires authentication to request a link', async () => {
    expect((await request(ctx.app).post('/api/v1/auth/email/verification')).status).toBe(401);
  });
});
