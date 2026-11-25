import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { PRIVACY_NOTICE_VERSION } from '@mediagent/shared';

import {
  asUser,
  createTestApp,
  loginStaff,
  resetDatabase,
  seedTwoTenants,
  testPrisma,
} from './helpers';

describe('privacy consent (Law No. 058/2021)', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let t: Awaited<ReturnType<typeof seedTwoTenants>>;
  const email = 'amina@patient.test';

  beforeEach(async () => {
    await resetDatabase();
    t = await seedTwoTenants();
    ctx = createTestApp();
  });

  async function code() {
    await request(ctx.app)
      .post('/api/v1/auth/patient/otp')
      .send({ hospitalSlug: 'hospital-a', email })
      .expect(202);
    return ctx.mailer.lastCode(email);
  }
  const verify = (body: object) =>
    request(ctx.app)
      .post('/api/v1/auth/patient/verify')
      .send({ hospitalSlug: 'hospital-a', email, ...body });

  it('web sign-in needs "I agree" once per notice version, and records it', async () => {
    const otp = await code();
    const refused = await verify({ code: otp });
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('CONSENT_REQUIRED');
    expect(await testPrisma.patient.count()).toBe(0);

    // The same code still works once the patient agrees.
    const ok = await verify({ code: otp, acceptPrivacy: true }).expect(200);
    expect(ok.body.patient.privacyConsentCurrent).toBe(true);
    const patient = await testPrisma.patient.findFirstOrThrow({ where: { email } });
    expect(patient.privacyConsentVersion).toBe(PRIVACY_NOTICE_VERSION);
    expect(await testPrisma.patientConsent.findMany()).toMatchObject([
      { patientId: patient.id, channel: 'WEB', version: PRIVACY_NOTICE_VERSION },
    ]);

    // Next time no box is needed …
    await verify({ code: await code() }).expect(200);
    expect(await testPrisma.patientConsent.count()).toBe(1);

    // … until the notice changes.
    await testPrisma.patient.update({
      where: { id: patient.id },
      data: { privacyConsentVersion: 'older-version' },
    });
    expect((await verify({ code: await code() })).body.error.code).toBe('CONSENT_REQUIRED');
  });

  it('reception records consent when registering a walk-in', async () => {
    const reception = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
    const path = `/api/v1/hospitals/${t.hospitalA.id}/patients`;
    await reception.post(path, { fullName: 'Walk In', phone: '+250788100555' }).expect(400);
    const created = await reception
      .post(path, { fullName: 'Walk In', phone: '+250788100555', privacyConsent: true })
      .expect(201);
    expect(created.body).toMatchObject({
      privacyConsentVersion: PRIVACY_NOTICE_VERSION,
      erased: false,
    });
    expect(await testPrisma.patientConsent.findMany()).toMatchObject([
      { channel: 'RECEPTION', recordedByUserId: t.users.receptionA.id },
    ]);
  });
});
