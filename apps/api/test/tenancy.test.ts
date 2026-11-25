/**
 * Phase 1 "done when": a Hospital A user gets 403 on Hospital B data.
 * Every tenant-scoped module adds its routes to this matrix (Invariant 4).
 */
import { randomUUID } from 'node:crypto';

import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  asUser,
  createDoctorFixture,
  createTestApp,
  loginPatient,
  loginStaff,
  resetDatabase,
  seedTwoTenants,
  testPrisma,
} from './helpers';

describe('multi-tenant isolation', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let fixture: Awaited<ReturnType<typeof seedTwoTenants>>;
  const tokens: Record<string, string> = {};

  const get = (path: string, who: string) =>
    request(ctx.app).get(path).set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    await resetDatabase();
    fixture = await seedTwoTenants();
    ctx = createTestApp();
    for (const [who, email] of [
      ['superAdmin', 'super@platform.test'],
      ['adminA', 'admin@a.test'],
      ['receptionA', 'reception@a.test'],
      ['doctorA', 'doctor@a.test'],
      ['adminB', 'admin@b.test'],
    ] as const) {
      tokens[who] = (await loginStaff(ctx.app, email)).accessToken;
    }
    tokens.patientA = (
      await loginPatient(ctx, 'hospital-a', 'p788000001@patient.test')
    ).accessToken;
  });

  describe('Hospital A staff and patients cannot reach Hospital B', () => {
    it.each(['adminA', 'receptionA', 'doctorA', 'patientA'])(
      '%s → GET /hospitals/{B} is 403 FORBIDDEN_TENANT',
      async (who) => {
        const res = await get(`/api/v1/hospitals/${fixture.hospitalB.id}`, who);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN_TENANT');
      },
    );

    it.each(['adminA', 'receptionA', 'doctorA', 'patientA'])(
      '%s → GET /hospitals/{B}/staff is 403 FORBIDDEN_TENANT',
      async (who) => {
        const res = await get(`/api/v1/hospitals/${fixture.hospitalB.id}/staff`, who);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN_TENANT');
        expect(JSON.stringify(res.body)).not.toContain('admin@b.test');
      },
    );

    it('Hospital B admin cannot reach Hospital A either', async () => {
      const res = await get(`/api/v1/hospitals/${fixture.hospitalA.id}/staff`, 'adminB');
      expect(res.status).toBe(403);
    });
  });

  describe('members of a hospital can reach their own hospital', () => {
    it.each(['adminA', 'receptionA', 'doctorA', 'patientA'])(
      '%s → GET /hospitals/{A} is 200',
      async (who) => {
        const res = await get(`/api/v1/hospitals/${fixture.hospitalA.id}`, who);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ id: fixture.hospitalA.id, slug: 'hospital-a' });
      },
    );

    it('only HOSPITAL_ADMIN can list staff (role check inside the tenant)', async () => {
      const path = `/api/v1/hospitals/${fixture.hospitalA.id}/staff`;
      const admin = await get(path, 'adminA');
      expect(admin.status).toBe(200);
      expect(admin.body.items.map((m: { email: string }) => m.email).sort()).toEqual([
        'admin@a.test',
        'doctor@a.test',
        'reception@a.test',
      ]);

      for (const who of ['receptionA', 'doctorA']) {
        const res = await get(path, who);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN_ROLE');
      }
    });
  });

  describe('super admin', () => {
    it('can reach every hospital', async () => {
      for (const hospital of [fixture.hospitalA, fixture.hospitalB]) {
        expect((await get(`/api/v1/hospitals/${hospital.id}/staff`, 'superAdmin')).status).toBe(
          200,
        );
      }
    });

    it('gets 404 for a hospital that does not exist', async () => {
      const res = await get(`/api/v1/hospitals/${randomUUID()}`, 'superAdmin');
      expect(res.status).toBe(404);
    });
  });

  describe('probing', () => {
    it('unknown and malformed hospital ids look the same as foreign ones (403)', async () => {
      for (const id of [randomUUID(), 'not-a-uuid', "1' OR '1'='1"]) {
        const res = await get(`/api/v1/hospitals/${encodeURIComponent(id)}`, 'doctorA');
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN_TENANT');
      }
    });

    it('requires authentication', async () => {
      const res = await request(ctx.app).get(`/api/v1/hospitals/${fixture.hospitalA.id}`);
      expect(res.status).toBe(401);
    });
  });

  describe('membership changes take effect immediately', () => {
    it('a deactivated membership loses access with a still-valid access token', async () => {
      const { accessToken } = await loginStaff(ctx.app, 'reception@a.test');
      await testPrisma.membership.updateMany({
        where: { userId: fixture.users.receptionA.id },
        data: { isActive: false },
      });
      const res = await request(ctx.app)
        .get(`/api/v1/hospitals/${fixture.hospitalA.id}`)
        .set('Authorization', `Bearer ${accessToken}`);
      expect(res.status).toBe(403);
    });
  });
});

describe('Phase 2 routes: tenant isolation', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let fixture: Awaited<ReturnType<typeof seedTwoTenants>>;
  let adminA: ReturnType<typeof asUser>;
  let foreign: Awaited<ReturnType<typeof createDoctorFixture>>;
  let own: Awaited<ReturnType<typeof createDoctorFixture>>;

  beforeAll(async () => {
    await resetDatabase();
    fixture = await seedTwoTenants();
    ctx = createTestApp();
    own = await createDoctorFixture(fixture.hospitalA.id, fixture.users.doctorA.id);
    foreign = await createDoctorFixture(fixture.hospitalB.id, fixture.users.adminB.id);
    adminA = asUser(ctx.app, (await loginStaff(ctx.app, 'admin@a.test')).accessToken);
  });

  it.each([
    ['GET', 'staff'],
    ['GET', 'departments'],
    ['GET', 'doctors'],
    ['GET', 'operating-hours'],
    ['GET', 'holidays'],
    ['GET', 'booking-policy'],
  ])('Hospital A admin → %s /hospitals/{B}/%s is 403', async (_method, path) => {
    const res = await adminA.get(`/api/v1/hospitals/${fixture.hospitalB.id}/${path}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN_TENANT');
  });

  it('Hospital A admin cannot write to Hospital B', async () => {
    const b = `/api/v1/hospitals/${fixture.hospitalB.id}`;
    for (const res of [
      await adminA.patch(b, { name: 'Hijacked' }),
      await adminA.post(`${b}/departments`, { name: 'Injected' }),
      await adminA.put(`${b}/booking-policy`, {
        horizonDays: 1,
        cancelCutoffMinutes: 0,
        holdMinutes: 1,
      }),
      await adminA.post(`${b}/staff`, {
        email: 'spy@x.test',
        fullName: 'Spy',
        role: 'HOSPITAL_ADMIN',
      }),
    ]) {
      expect(res.status).toBe(403);
    }
    const hospitalB = await testPrisma.hospital.findUniqueOrThrow({
      where: { id: fixture.hospitalB.id },
    });
    expect(hospitalB.name).toBe('Hospital B');
  });

  it("Hospital B's resource ids are invisible through Hospital A's path (404, not 403)", async () => {
    const a = `/api/v1/hospitals/${fixture.hospitalA.id}`;
    expect((await adminA.get(`${a}/doctors/${foreign.doctor.id}`)).status).toBe(404);
    expect((await adminA.get(`${a}/doctors/${foreign.doctor.id}/schedule`)).status).toBe(404);
    expect(
      (
        await adminA.put(`${a}/doctors/${foreign.doctor.id}/schedule`, {
          workingHours: [],
          breaks: [],
        })
      ).status,
    ).toBe(404);
    expect(
      (await adminA.patch(`${a}/departments/${foreign.department.id}`, { name: 'Renamed' })).status,
    ).toBe(404);
    expect(
      (await adminA.patch(`${a}/doctors/${own.doctor.id}`, { departmentId: foreign.department.id }))
        .status,
    ).toBe(400);
    expect(
      (await adminA.patch(`${a}/staff/${fixture.users.adminB.id}`, { isActive: false })).status,
    ).toBe(404);

    const dept = await testPrisma.department.findUniqueOrThrow({
      where: { id: foreign.department.id },
    });
    expect(dept.name).toBe('Cardiology');
  });

  it("can't delete another hospital's time block via own doctor", async () => {
    const block = await testPrisma.timeBlock.create({
      data: {
        hospitalId: fixture.hospitalB.id,
        doctorId: foreign.doctor.id,
        startsAt: new Date('2030-01-01T08:00:00Z'),
        endsAt: new Date('2030-01-01T10:00:00Z'),
      },
    });
    const a = `/api/v1/hospitals/${fixture.hospitalA.id}`;
    expect(
      (await adminA.delete(`${a}/doctors/${own.doctor.id}/time-blocks/${block.id}`)).status,
    ).toBe(404);
    expect(await testPrisma.timeBlock.count({ where: { id: block.id } })).toBe(1);
  });

  it('the database refuses a schedule row that mixes hospitals (composite foreign key)', async () => {
    await expect(
      testPrisma.workingHours.create({
        data: {
          hospitalId: fixture.hospitalA.id,
          doctorId: foreign.doctor.id,
          weekday: 1,
          startMinute: 480,
          endMinute: 600,
        },
      }),
    ).rejects.toThrow(/Foreign key constraint/);
  });

  it('patients cannot read staff-only configuration of their own hospital', async () => {
    const patient = asUser(
      ctx.app,
      (await loginPatient(ctx, 'hospital-a', 'p788000009@patient.test')).accessToken,
    );
    const a = `/api/v1/hospitals/${fixture.hospitalA.id}`;
    for (const path of ['staff', 'departments', 'doctors', 'operating-hours', 'booking-policy']) {
      expect((await patient.get(`${a}/${path}`)).status).toBe(403);
    }
  });
});

describe('public hospital profile', () => {
  it('exposes only public fields, by slug, without auth', async () => {
    await resetDatabase();
    await seedTwoTenants();
    const { app } = createTestApp();
    const res = await request(app).get('/api/v1/public/hospitals/hospital-a');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: expect.any(String),
      slug: 'hospital-a',
      name: 'Hospital A',
      address: null,
      phone: null,
      timezone: 'Africa/Kigali',
      defaultLocale: 'en',
    });
    expect((await request(app).get('/api/v1/public/hospitals/unknown')).status).toBe(404);
  });
});

describe('Phase 3 routes: tenant isolation', () => {
  it('blocks cross-hospital availability, appointments, and foreign ids', async () => {
    const { bookingFixture, bookAs } = await import('./booking-helpers');
    const f = await bookingFixture();
    const b = `/api/v1/hospitals/${f.hospitalB.id}`;
    const day = f.dayFromNow(1);

    // A staff and A patients get 403 on Hospital B's booking routes.
    const patientA = asUser(
      f.ctx.app,
      (await loginPatient(f.ctx, 'hospital-a', 'p788200001@patient.test')).accessToken,
    );
    for (const client of [f.admin, f.reception, patientA]) {
      expect((await client.get(`${b}/appointments`)).status).toBe(403);
      expect(
        (await client.get(`${b}/availability?doctorId=${f.doctor.id}&from=${day}&to=${day}`))
          .status,
      ).toBe(403);
    }

    // Hospital B's doctor, patient and appointment, reached through Hospital A's path.
    const doctorB = await testPrisma.doctor.create({
      data: {
        hospitalId: f.hospitalB.id,
        userId: f.users.adminB.id,
        title: 'GP',
        minNoticeMinutes: 0,
      },
    });
    const patientB = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalB.id, phoneE164: '+250788200002', fullName: 'B Patient' },
    });
    const appointmentB = await testPrisma.appointment.create({
      data: {
        hospitalId: f.hospitalB.id,
        doctorId: doctorB.id,
        patientId: patientB.id,
        startsAt: new Date(f.at(1, '10:00')),
        endsAt: new Date(f.at(1, '10:30')),
        status: 'CONFIRMED',
        channel: 'RECEPTION',
        createdByType: 'SYSTEM',
      },
    });

    expect((await f.admin.get(`${f.base}/appointments/${appointmentB.id}`)).status).toBe(404);
    expect((await f.admin.post(`${f.base}/appointments/${appointmentB.id}/cancel`)).status).toBe(
      404,
    );
    expect(
      (
        await f.admin.post(`${f.base}/appointments/${appointmentB.id}/reschedule`, {
          startsAt: f.at(1, '11:00'),
        })
      ).status,
    ).toBe(404);
    expect(
      (await f.admin.get(`${f.base}/availability?doctorId=${doctorB.id}&from=${day}&to=${day}`))
        .status,
    ).toBe(404);

    const foreignDoctor = await f.reception.post(`${f.base}/appointments/holds`, {
      doctorId: doctorB.id,
      startsAt: f.at(1, '10:00'),
      patientId: f.patient.id,
    });
    expect(foreignDoctor.status).toBe(404);
    const foreignPatient = await f.reception.post(`${f.base}/appointments/holds`, {
      doctorId: f.doctor.id,
      startsAt: f.at(1, '10:00'),
      patientId: patientB.id,
    });
    expect(foreignPatient.status).toBe(404);
    expect(foreignPatient.body.error.code).toBe('PATIENT_NOT_FOUND');

    // A's list never includes B's appointments.
    await bookAs(f, f.at(1, '09:00'));
    const list = await f.admin.get(`${f.base}/appointments`);
    expect(list.body.items.map((a: { id: string }) => a.id)).not.toContain(appointmentB.id);
    const unchanged = await testPrisma.appointment.findUniqueOrThrow({
      where: { id: appointmentB.id },
    });
    expect(unchanged.status).toBe('CONFIRMED');
  });

  it('the database refuses an appointment mixing hospitals (composite foreign keys)', async () => {
    const { bookingFixture } = await import('./booking-helpers');
    const f = await bookingFixture();
    const patientB = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalB.id, phoneE164: '+250788200003', fullName: 'B Patient' },
    });
    await expect(
      testPrisma.appointment.create({
        data: {
          hospitalId: f.hospitalA.id,
          doctorId: f.doctor.id,
          patientId: patientB.id,
          startsAt: new Date(f.at(1, '10:00')),
          endsAt: new Date(f.at(1, '10:30')),
          status: 'CONFIRMED',
          channel: 'RECEPTION',
          createdByType: 'SYSTEM',
        },
      }),
    ).rejects.toThrow(/Foreign key constraint/);
  });
});

describe('Phase 4 routes: tenant isolation', () => {
  it('blocks cross-hospital patient records and foreign patient ids', async () => {
    const { bookingFixture } = await import('./booking-helpers');
    const f = await bookingFixture();
    const b = `/api/v1/hospitals/${f.hospitalB.id}`;
    const patientB = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalB.id, email: 'b@patient.test', fullName: 'B Patient' },
    });

    // Hospital A staff → Hospital B's patients routes: 403.
    for (const client of [f.admin, f.reception, f.doctorClient]) {
      expect((await client.get(`${b}/patients`)).status).toBe(403);
      expect((await client.get(`${b}/patients/${patientB.id}`)).status).toBe(403);
    }
    expect(
      (
        await f.reception.post(`${b}/patients`, {
          privacyConsent: true,
          email: 'x@y.test',
          fullName: 'X Y',
        })
      ).status,
    ).toBe(403);

    // Hospital B's patient through Hospital A's path: 404, and never listed.
    expect((await f.reception.get(`${f.base}/patients/${patientB.id}`)).status).toBe(404);
    expect(
      (await f.reception.patch(`${f.base}/patients/${patientB.id}`, { fullName: 'Hijack' })).status,
    ).toBe(404);
    const search = await f.reception.get(`${f.base}/patients?q=B%20Patient`);
    expect(search.body.items).toEqual([]);
    expect(
      (await testPrisma.patient.findUniqueOrThrow({ where: { id: patientB.id } })).fullName,
    ).toBe('B Patient');

    // The same email may exist in both hospitals (patients are per hospital).
    const sameEmail = await f.reception.post(`${f.base}/patients`, {
      privacyConsent: true,
      email: patientB.email,
      fullName: 'A Patient',
    });
    expect(sameEmail.status).toBe(201);
  });
});

describe('Phase 5 routes: tenant isolation', () => {
  it("keeps each hospital's notification log to itself", async () => {
    const { bookAs, bookingFixture } = await import('./booking-helpers');
    const f = await bookingFixture();
    const booked = await bookAs(f, f.at(3, '10:00'));
    const notification = await testPrisma.notification.create({
      data: {
        hospitalId: f.hospitalId,
        appointmentId: booked.id,
        patientId: f.patient.id,
        kind: 'BOOKING_CONFIRMED',
        status: 'FAILED',
        dedupeKey: `${booked.id}:BOOKING_CONFIRMED`,
        scheduledFor: new Date(),
      },
    });
    const b = `/api/v1/hospitals/${f.hospitalB.id}`;

    // Hospital A staff → Hospital B's notification routes: 403.
    for (const client of [f.admin, f.reception, f.doctorClient]) {
      expect((await client.get(`${b}/notifications`)).status).toBe(403);
      expect((await client.post(`${b}/notifications/${notification.id}/retry`)).status).toBe(403);
    }

    // Hospital B's admin sees none of A's messages and can't retry them through B's path.
    const adminB = asUser(f.ctx.app, (await loginStaff(f.ctx.app, 'admin@b.test')).accessToken);
    expect((await adminB.get(`${b}/notifications`)).body.items).toEqual([]);
    expect((await adminB.post(`${b}/notifications/${notification.id}/retry`)).status).toBe(404);
    expect(
      (await testPrisma.notification.findUniqueOrThrow({ where: { id: notification.id } })).status,
    ).toBe('FAILED');
  });
});
