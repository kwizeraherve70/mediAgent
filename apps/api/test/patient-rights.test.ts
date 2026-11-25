import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { bookAs, bookingFixture, type BookingFixture } from './booking-helpers';
import { asUser, loginPatient, loginStaff, testPrisma } from './helpers';

describe('patient data rights (access and erasure)', () => {
  let f: BookingFixture;
  let path: string;

  beforeEach(async () => {
    f = await bookingFixture();
    path = `${f.base}/patients/${f.patient.id}`;
  });

  async function withHistory() {
    const booked = await bookAs(f, f.at(3, '10:00'));
    const conversation = await testPrisma.conversation.create({
      data: { hospitalId: f.hospitalId, patientId: f.patient.id, channel: 'WEB' },
    });
    await testPrisma.message.create({
      data: {
        hospitalId: f.hospitalId,
        conversationId: conversation.id,
        role: 'PATIENT',
        content: 'I need a cardiologist',
      },
    });
    await testPrisma.patientConsent.create({
      data: { hospitalId: f.hospitalId, patientId: f.patient.id, version: 'v1', channel: 'WEB' },
    });
    return { booked, conversation };
  }

  it('an admin downloads everything held about the patient', async () => {
    await withHistory();
    const res = await f.admin.get(`${path}/export`).expect(200);
    expect(res.headers['content-disposition']).toContain(`patient-${f.patient.id}.json`);
    expect(res.body).toMatchObject({
      hospital: 'Hospital A',
      patient: {
        id: f.patient.id,
        fullName: 'Peter Patient',
        email: 'peter@patient.test',
        consents: [{ version: 'v1', channel: 'WEB' }],
        conversations: [{ channel: 'WEB', messages: [{ content: 'I need a cardiologist' }] }],
      },
      appointments: [{ status: 'CONFIRMED', channel: 'RECEPTION' }],
    });
    expect(await testPrisma.auditLog.count({ where: { action: 'patient.exported' } })).toBe(1);
  });

  it('is for admins of the patient’s hospital only', async () => {
    await f.reception.get(`${path}/export`).expect(403);
    await f.reception.post(`${path}/erase`, { confirm: true }).expect(403);
    const otherAdmin = asUser(f.ctx.app, (await loginStaff(f.ctx.app, 'admin@b.test')).accessToken);
    await otherAdmin.get(`${path}/export`).expect(403);
    await f.admin.get(`${f.base}/patients/00000000-0000-7000-8000-000000000000/export`).expect(404);
  });

  it('erases personal data once upcoming appointments are cancelled, keeping statistics', async () => {
    const { booked, conversation } = await withHistory();
    const session = await loginPatient(f.ctx, 'hospital-a', 'peter@patient.test');

    await f.admin.post(`${path}/erase`, {}).expect(400); // explicit confirmation
    const blocked = await f.admin.post(`${path}/erase`, { confirm: true });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('PATIENT_HAS_UPCOMING');

    await f.reception.post(`${f.base}/appointments/${booked.id}/cancel`, { reason: 'Erasure' });
    const erased = await f.admin.post(`${path}/erase`, { confirm: true }).expect(200);
    expect(erased.body).toEqual({ erased: true, conversationsDeleted: 1 });

    const patient = await testPrisma.patient.findUniqueOrThrow({ where: { id: f.patient.id } });
    expect(patient).toMatchObject({ fullName: null, email: null, phoneE164: null });
    expect(patient.erasedAt).not.toBeNull();
    expect(await testPrisma.conversation.count({ where: { id: conversation.id } })).toBe(0);
    expect(await testPrisma.appointment.count({ where: { patientId: f.patient.id } })).toBe(1);
    // Both consent records stay: the seeded one and the sign-in above.
    expect(await testPrisma.patientConsent.count({ where: { patientId: f.patient.id } })).toBe(2);
    expect(await testPrisma.auditLog.count({ where: { action: 'patient.erased' } })).toBe(1);

    // Their sessions end, nobody can book under the erased record, and it is not erased twice.
    await request(f.ctx.app)
      .post('/api/v1/auth/patient/refresh')
      .set('Cookie', session.cookie)
      .expect(401);
    const hold = await f.reception.post(`${f.base}/appointments/holds`, {
      doctorId: f.doctor.id,
      startsAt: f.at(4, '10:00'),
      patientId: f.patient.id,
      channel: 'RECEPTION',
    });
    expect(hold.body.error.code).toBe('PATIENT_ERASED');
    expect((await f.admin.post(`${path}/erase`, { confirm: true })).body.error.code).toBe(
      'PATIENT_ERASED',
    );
    const dto = (await f.reception.get(path).expect(200)).body;
    expect(dto).toMatchObject({ erased: true, fullName: null });
  });
});
