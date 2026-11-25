import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  createTestApp,
  loginPatient,
  refreshCookie,
  resetDatabase,
  seedTwoTenants,
  testPrisma,
} from './helpers';

const EMAIL = 'amina@patient.test';

describe('patient email code authentication', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let fixture: Awaited<ReturnType<typeof seedTwoTenants>>;

  const requestOtp = (body: Record<string, unknown>) =>
    request(ctx.app).post('/api/v1/auth/patient/otp').send(body);
  const verifyOtp = (body: Record<string, unknown>) =>
    request(ctx.app)
      .post('/api/v1/auth/patient/verify')
      .send({ acceptPrivacy: true, ...body });

  beforeEach(async () => {
    await resetDatabase();
    fixture = await seedTwoTenants();
    ctx = createTestApp();
  });

  it('sends a 6-digit code by email in the hospital language and stores only its hash', async () => {
    const res = await requestOtp({ hospitalSlug: 'hospital-b', email: EMAIL });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ expiresIn: 300 });

    expect(ctx.mailer.sent).toHaveLength(1);
    expect(ctx.mailer.sent[0]?.to).toBe(EMAIL);
    expect(ctx.mailer.sent[0]?.subject).toMatch(/code de connexion Hospital B/); // hospital B defaults to fr

    const stored = await testPrisma.otpCode.findFirstOrThrow();
    expect(stored.codeHash).not.toContain(ctx.mailer.lastCode());
  });

  it('uses the requested locale when given', async () => {
    await requestOtp({ hospitalSlug: 'hospital-b', email: EMAIL, locale: 'rw' });
    expect(ctx.mailer.sent[0]?.subject).toMatch(/kode yawe yo kwinjira/);
  });

  it('creates the patient on first successful verification and issues a session', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', email: EMAIL });
    const res = await verifyOtp({
      hospitalSlug: 'hospital-a',
      email: EMAIL,
      code: ctx.mailer.lastCode(),
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      tokenType: 'Bearer',
      patient: {
        hospitalId: fixture.hospitalA.id,
        email: EMAIL,
        phone: null,
        fullName: null,
        hasCompletedProfile: false,
      },
    });
    expect(refreshCookie(res, 'ma_prt')).toMatch(/^ma_prt=/);

    const patient = await testPrisma.patient.findFirstOrThrow({ where: { email: EMAIL } });
    expect(patient.emailVerifiedAt).not.toBeNull();
  });

  it('reuses the same patient record on later logins', async () => {
    const first = await loginPatient(ctx, 'hospital-a', EMAIL);
    const second = await loginPatient(ctx, 'hospital-a', EMAIL);
    expect(second.patientId).toBe(first.patientId);
    expect(await testPrisma.patient.count()).toBe(1);
  });

  it('keeps patients separate per hospital (same email, two records)', async () => {
    const a = await loginPatient(ctx, 'hospital-a', EMAIL);
    const b = await loginPatient(ctx, 'hospital-b', EMAIL);
    expect(a.patientId).not.toBe(b.patientId);
  });

  it('rejects a code issued for another hospital', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', email: EMAIL });
    const code = ctx.mailer.lastCode();
    await requestOtp({ hospitalSlug: 'hospital-b', email: EMAIL });

    const res = await verifyOtp({ hospitalSlug: 'hospital-b', email: EMAIL, code });
    // The hospital-b code is different; the hospital-a code must not work there.
    if (code !== ctx.mailer.lastCode()) {
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('OTP_INVALID');
    }
  });

  it('rejects a wrong code and locks the code after 5 attempts', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', email: EMAIL });
    const correct = ctx.mailer.lastCode();
    const wrong = correct === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i++) {
      const res = await verifyOtp({ hospitalSlug: 'hospital-a', email: EMAIL, code: wrong });
      expect(res.status).toBe(400);
    }
    const locked = await verifyOtp({ hospitalSlug: 'hospital-a', email: EMAIL, code: correct });
    expect(locked.status).toBe(400);
    expect(locked.body.error.code).toBe('OTP_INVALID');
  });

  it('rejects an expired code', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', email: EMAIL });
    ctx.clock.advanceSeconds(301);
    const res = await verifyOtp({
      hospitalSlug: 'hospital-a',
      email: EMAIL,
      code: ctx.mailer.lastCode(),
    });
    expect(res.status).toBe(400);
  });

  it('accepts a code only once', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', email: EMAIL });
    const body = { hospitalSlug: 'hospital-a', email: EMAIL, code: ctx.mailer.lastCode() };
    expect((await verifyOtp(body)).status).toBe(200);
    expect((await verifyOtp(body)).status).toBe(400);
  });

  it('invalidates the previous code when a new one is requested', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', email: EMAIL });
    const old = ctx.mailer.lastCode();
    await requestOtp({ hospitalSlug: 'hospital-a', email: EMAIL });
    if (old !== ctx.mailer.lastCode()) {
      const res = await verifyOtp({ hospitalSlug: 'hospital-a', email: EMAIL, code: old });
      expect(res.status).toBe(400);
    }
  });

  it('rate-limits code requests per email (3 per 10 minutes)', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await requestOtp({ hospitalSlug: 'hospital-a', email: EMAIL })).status).toBe(202);
    }
    const blocked = await requestOtp({ hospitalSlug: 'hospital-a', email: EMAIL });
    expect(blocked.status).toBe(429);
    expect(ctx.mailer.sent).toHaveLength(3);
  });

  it('validates the email and returns 404 for unknown or inactive hospitals', async () => {
    expect((await requestOtp({ hospitalSlug: 'hospital-a', email: 'not-an-email' })).status).toBe(
      400,
    );
    expect((await requestOtp({ hospitalSlug: 'nope', email: EMAIL })).status).toBe(404);
    await testPrisma.hospital.update({
      where: { id: fixture.hospitalA.id },
      data: { isActive: false },
    });
    expect((await requestOtp({ hospitalSlug: 'hospital-a', email: EMAIL })).status).toBe(404);
  });

  it('signs in to the record reception created for that email', async () => {
    const registered = await testPrisma.patient.create({
      data: { hospitalId: fixture.hospitalA.id, email: EMAIL, fullName: 'Amina Uwase' },
    });
    const session = await loginPatient(ctx, 'hospital-a', '  Amina@Patient.TEST ');
    expect(session.patientId).toBe(registered.id);
    expect(await testPrisma.patient.count()).toBe(1);
  });

  it('GET /auth/patient/me returns the profile; staff tokens are rejected', async () => {
    const patient = await loginPatient(ctx, 'hospital-a', EMAIL);
    const me = await request(ctx.app)
      .get('/api/v1/auth/patient/me')
      .set('Authorization', `Bearer ${patient.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: patient.patientId, email: EMAIL, phone: null });

    const staffMe = await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${patient.accessToken}`);
    expect(staffMe.status).toBe(403);
  });

  it('refreshes and logs out patient sessions with their own cookie', async () => {
    const patient = await loginPatient(ctx, 'hospital-a', EMAIL);
    const refreshed = await request(ctx.app)
      .post('/api/v1/auth/patient/refresh')
      .set('Cookie', patient.cookie);
    expect(refreshed.status).toBe(200);
    const rotated = refreshCookie(refreshed, 'ma_prt');

    // A patient refresh token can't be used on the staff endpoint.
    const crossed = await request(ctx.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', rotated.replace('ma_prt=', 'ma_rt='));
    expect(crossed.status).toBe(401);

    await request(ctx.app).post('/api/v1/auth/patient/logout').set('Cookie', rotated).expect(204);
    const after = await request(ctx.app)
      .post('/api/v1/auth/patient/refresh')
      .set('Cookie', rotated);
    expect(after.status).toBe(401);
  });
});
