import { describe, expect, it } from 'vitest';

import { bookingFixture } from './booking-helpers';
import { asUser, loginPatient, testPrisma } from './helpers';

describe('patients (staff)', () => {
  it('reception registers a patient who can then be booked', async () => {
    const f = await bookingFixture();
    const res = await f.reception.post(`${f.base}/patients`, {
      phone: '+250788300001',
      fullName: 'Walk In',
      hospitalPatientId: 'CC-0042',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      fullName: 'Walk In',
      phone: '+250788300001',
      preferredChannel: 'SMS',
      locale: 'en',
      hospitalPatientId: 'CC-0042',
      phoneVerified: false,
    });

    const hold = await f.reception.post(`${f.base}/appointments/holds`, {
      doctorId: f.doctor.id,
      startsAt: f.at(1, '09:00'),
      patientId: res.body.id,
      channel: 'RECEPTION',
    });
    expect(hold.status).toBe(201);
    const audit = await testPrisma.auditLog.findFirst({ where: { action: 'patient.created' } });
    expect(audit?.entityId).toBe(res.body.id);
  });

  it('refuses a duplicate phone and points to the existing record', async () => {
    const f = await bookingFixture();
    const res = await f.reception.post(`${f.base}/patients`, {
      phone: f.patient.phoneE164,
      fullName: 'Someone Else',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PATIENT_EXISTS');
    expect(res.body.error.details).toEqual({ patientId: f.patient.id });
  });

  it('refuses a hospital patient id that another patient already has', async () => {
    const f = await bookingFixture();
    await testPrisma.patient.update({
      where: { id: f.patient.id },
      data: { hospitalPatientId: 'CC-1' },
    });
    const created = await f.reception.post(`${f.base}/patients`, {
      phone: '+250788300020',
      fullName: 'New Person',
      hospitalPatientId: 'CC-1',
    });
    expect(created.status).toBe(409);
    expect(created.body.error).toMatchObject({
      code: 'HOSPITAL_PATIENT_ID_TAKEN',
      details: { patientId: f.patient.id },
    });

    const other = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788300021', fullName: 'Other' },
    });
    const updated = await f.reception.patch(`${f.base}/patients/${other.id}`, {
      hospitalPatientId: 'CC-1',
    });
    expect(updated.status).toBe(409);
    expect(updated.body.error.code).toBe('HOSPITAL_PATIENT_ID_TAKEN');
    // Saving a patient with their own unchanged id is fine.
    const same = await f.reception.patch(`${f.base}/patients/${f.patient.id}`, {
      hospitalPatientId: 'CC-1',
      fullName: 'Peter Patient',
    });
    expect(same.status).toBe(200);
  });

  it('searches by name, phone digits, and hospital patient id', async () => {
    const f = await bookingFixture();
    await testPrisma.patient.create({
      data: {
        hospitalId: f.hospitalId,
        phoneE164: '+250722555666',
        fullName: 'Alice Uwase',
        hospitalPatientId: 'CC-7',
      },
    });
    const names = async (q: string) =>
      (
        (await f.reception.get(`${f.base}/patients?q=${encodeURIComponent(q)}`)).body.items as {
          fullName: string;
        }[]
      ).map((p) => p.fullName);

    expect(await names('alice')).toEqual(['Alice Uwase']);
    expect(await names('555 666')).toEqual(['Alice Uwase']);
    expect(await names('+250788100001')).toEqual(['Peter Patient']);
    expect(await names('cc-7')).toEqual(['Alice Uwase']);
    expect(await names('nobody')).toEqual([]);
    expect((await names('')).sort()).toEqual(['Alice Uwase', 'Peter Patient']);
  });

  it('updates details; a phone change clears verification and must stay unique', async () => {
    const f = await bookingFixture();
    await testPrisma.patient.update({
      where: { id: f.patient.id },
      data: { phoneVerifiedAt: new Date() },
    });
    const other = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788300009', fullName: 'Other' },
    });

    const taken = await f.reception.patch(`${f.base}/patients/${f.patient.id}`, {
      phone: other.phoneE164,
    });
    expect(taken.status).toBe(409);

    const res = await f.reception.patch(`${f.base}/patients/${f.patient.id}`, {
      fullName: 'Peter Renamed',
      phone: '+250788300010',
      email: 'peter@example.test',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      fullName: 'Peter Renamed',
      phone: '+250788300010',
      email: 'peter@example.test',
      phoneVerified: false,
    });
  });

  it('lets doctors read but not write, and keeps patients out', async () => {
    const f = await bookingFixture();
    expect((await f.doctorClient.get(`${f.base}/patients`)).status).toBe(200);
    expect((await f.doctorClient.get(`${f.base}/patients/${f.patient.id}`)).status).toBe(200);
    expect(
      (await f.doctorClient.post(`${f.base}/patients`, { phone: '+250788300002', fullName: 'X Y' }))
        .status,
    ).toBe(403);
    expect(
      (await f.doctorClient.patch(`${f.base}/patients/${f.patient.id}`, { fullName: 'X Y' }))
        .status,
    ).toBe(403);

    const patient = asUser(
      f.ctx.app,
      (await loginPatient(f.ctx, 'hospital-a', '+250788300003')).accessToken,
    );
    expect((await patient.get(`${f.base}/patients`)).status).toBe(403);
    expect((await patient.get(`${f.base}/patients/${f.patient.id}`)).status).toBe(403);
  });

  it('validates input', async () => {
    const f = await bookingFixture();
    const res = await f.reception.post(`${f.base}/patients`, { phone: '0788', fullName: 'A' });
    expect(res.status).toBe(400);
  });
});
