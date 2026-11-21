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

const PHONE = '+250788123456';

describe('patient phone OTP authentication', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let fixture: Awaited<ReturnType<typeof seedTwoTenants>>;

  const requestOtp = (body: Record<string, unknown>) =>
    request(ctx.app).post('/api/v1/auth/patient/otp').send(body);
  const verifyOtp = (body: Record<string, unknown>) =>
    request(ctx.app).post('/api/v1/auth/patient/verify').send(body);

  beforeEach(async () => {
    await resetDatabase();
    fixture = await seedTwoTenants();
    ctx = createTestApp();
  });

  it('sends a 6-digit code by SMS in the hospital language and stores only its hash', async () => {
    const res = await requestOtp({ hospitalSlug: 'hospital-b', phone: PHONE });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ expiresIn: 300 });

    expect(ctx.sms.sent).toHaveLength(1);
    expect(ctx.sms.sent[0]?.to).toBe(PHONE);
    expect(ctx.sms.sent[0]?.body).toMatch(/code de connexion Hospital B/); // hospital B defaults to fr

    const stored = await testPrisma.otpCode.findFirstOrThrow();
    expect(stored.codeHash).not.toContain(ctx.sms.lastCode());
  });

  it('uses the requested locale when given', async () => {
    await requestOtp({ hospitalSlug: 'hospital-b', phone: PHONE, locale: 'rw' });
    expect(ctx.sms.sent[0]?.body).toMatch(/kode yawe yo kwinjira/);
  });

  it('creates the patient on first successful verification and issues a session', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', phone: PHONE });
    const res = await verifyOtp({
      hospitalSlug: 'hospital-a',
      phone: PHONE,
      code: ctx.sms.lastCode(),
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      tokenType: 'Bearer',
      patient: {
        hospitalId: fixture.hospitalA.id,
        phone: PHONE,
        fullName: null,
        hasCompletedProfile: false,
      },
    });
    expect(refreshCookie(res, 'ma_prt')).toMatch(/^ma_prt=/);

    const patient = await testPrisma.patient.findFirstOrThrow({ where: { phoneE164: PHONE } });
    expect(patient.phoneVerifiedAt).not.toBeNull();
  });

  it('reuses the same patient record on later logins', async () => {
    const first = await loginPatient(ctx, 'hospital-a', PHONE);
    const second = await loginPatient(ctx, 'hospital-a', PHONE);
    expect(second.patientId).toBe(first.patientId);
    expect(await testPrisma.patient.count()).toBe(1);
  });

  it('keeps patients separate per hospital (same phone, two records)', async () => {
    const a = await loginPatient(ctx, 'hospital-a', PHONE);
    const b = await loginPatient(ctx, 'hospital-b', PHONE);
    expect(a.patientId).not.toBe(b.patientId);
  });

  it('rejects a code issued for another hospital', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', phone: PHONE });
    const code = ctx.sms.lastCode();
    await requestOtp({ hospitalSlug: 'hospital-b', phone: PHONE });

    const res = await verifyOtp({ hospitalSlug: 'hospital-b', phone: PHONE, code });
    // The hospital-b code is different; the hospital-a code must not work there.
    if (code !== ctx.sms.lastCode()) {
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('OTP_INVALID');
    }
  });

  it('rejects a wrong code and locks the code after 5 attempts', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', phone: PHONE });
    const correct = ctx.sms.lastCode();
    const wrong = correct === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i++) {
      const res = await verifyOtp({ hospitalSlug: 'hospital-a', phone: PHONE, code: wrong });
      expect(res.status).toBe(400);
    }
    const locked = await verifyOtp({ hospitalSlug: 'hospital-a', phone: PHONE, code: correct });
    expect(locked.status).toBe(400);
    expect(locked.body.error.code).toBe('OTP_INVALID');
  });

  it('rejects an expired code', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', phone: PHONE });
    ctx.clock.advanceSeconds(301);
    const res = await verifyOtp({
      hospitalSlug: 'hospital-a',
      phone: PHONE,
      code: ctx.sms.lastCode(),
    });
    expect(res.status).toBe(400);
  });

  it('accepts a code only once', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', phone: PHONE });
    const body = { hospitalSlug: 'hospital-a', phone: PHONE, code: ctx.sms.lastCode() };
    expect((await verifyOtp(body)).status).toBe(200);
    expect((await verifyOtp(body)).status).toBe(400);
  });

  it('invalidates the previous code when a new one is requested', async () => {
    await requestOtp({ hospitalSlug: 'hospital-a', phone: PHONE });
    const old = ctx.sms.lastCode();
    await requestOtp({ hospitalSlug: 'hospital-a', phone: PHONE });
    if (old !== ctx.sms.lastCode()) {
      const res = await verifyOtp({ hospitalSlug: 'hospital-a', phone: PHONE, code: old });
      expect(res.status).toBe(400);
    }
  });

  it('rate-limits code requests per phone (3 per 10 minutes)', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await requestOtp({ hospitalSlug: 'hospital-a', phone: PHONE })).status).toBe(202);
    }
    const blocked = await requestOtp({ hospitalSlug: 'hospital-a', phone: PHONE });
    expect(blocked.status).toBe(429);
    expect(ctx.sms.sent).toHaveLength(3);
  });

  it('validates phone format and returns 404 for unknown or inactive hospitals', async () => {
    expect((await requestOtp({ hospitalSlug: 'hospital-a', phone: '0788123456' })).status).toBe(
      400,
    );
    expect((await requestOtp({ hospitalSlug: 'nope', phone: PHONE })).status).toBe(404);
    await testPrisma.hospital.update({
      where: { id: fixture.hospitalA.id },
      data: { isActive: false },
    });
    expect((await requestOtp({ hospitalSlug: 'hospital-a', phone: PHONE })).status).toBe(404);
  });

  it('GET /auth/patient/me returns the profile; staff tokens are rejected', async () => {
    const patient = await loginPatient(ctx, 'hospital-a', PHONE);
    const me = await request(ctx.app)
      .get('/api/v1/auth/patient/me')
      .set('Authorization', `Bearer ${patient.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: patient.patientId, phone: PHONE });

    const staffMe = await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${patient.accessToken}`);
    expect(staffMe.status).toBe(403);
  });

  it('refreshes and logs out patient sessions with their own cookie', async () => {
    const patient = await loginPatient(ctx, 'hospital-a', PHONE);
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
