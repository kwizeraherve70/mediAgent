/** The database itself rejects invalid data, independent of application code. */
import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import { resetDatabase, seedTwoTenants, testPrisma } from './helpers';

describe('database constraints', () => {
  let fixture: Awaited<ReturnType<typeof seedTwoTenants>>;

  beforeEach(async () => {
    await resetDatabase();
    fixture = await seedTwoTenants();
  });

  it('a refresh token must belong to exactly one subject matching its type', async () => {
    const base = {
      tokenHash: 'x'.repeat(64),
      familyId: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
    };
    await expect(
      testPrisma.refreshToken.create({ data: { ...base, subject: 'STAFF' } }),
    ).rejects.toThrow(/refresh_tokens_subject_check/);
    await expect(
      testPrisma.refreshToken.create({
        data: { ...base, subject: 'PATIENT', userId: fixture.users.adminA.id },
      }),
    ).rejects.toThrow(/refresh_tokens_subject_check/);
  });

  it('emails must be stored lowercase', async () => {
    await expect(
      testPrisma.user.create({ data: { email: 'Mixed@Case.test', fullName: 'X' } }),
    ).rejects.toThrow(/users_email_lowercase_check/);
  });

  it('patient phones must be E.164 but may be shared (families)', async () => {
    await expect(
      testPrisma.patient.create({
        data: { hospitalId: fixture.hospitalA.id, phoneE164: '0788123456' },
      }),
    ).rejects.toThrow(/patients_phone_e164_check/);

    const data = { hospitalId: fixture.hospitalA.id, phoneE164: '+250788123456' };
    await testPrisma.patient.create({ data });
    await testPrisma.patient.create({ data });
  });

  it('patient emails are lowercase and unique per hospital', async () => {
    await expect(
      testPrisma.patient.create({ data: { hospitalId: fixture.hospitalA.id, email: 'A@b.test' } }),
    ).rejects.toThrow(/patients_email_lowercase_check/);

    const data = { hospitalId: fixture.hospitalA.id, email: 'same@patient.test' };
    await testPrisma.patient.create({ data });
    await expect(testPrisma.patient.create({ data })).rejects.toThrow(/Unique constraint/);
    // The same email at another hospital is a different patient.
    await testPrisma.patient.create({ data: { ...data, hospitalId: fixture.hospitalB.id } });
  });

  it('one membership per user per hospital', async () => {
    await expect(
      testPrisma.membership.create({
        data: {
          userId: fixture.users.adminA.id,
          hospitalId: fixture.hospitalA.id,
          role: 'DOCTOR',
        },
      }),
    ).rejects.toThrow(/Unique constraint/);
  });
});
