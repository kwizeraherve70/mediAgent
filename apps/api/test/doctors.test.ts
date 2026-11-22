import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  asUser,
  createDoctorFixture,
  createTestApp,
  loginStaff,
  refreshCookie,
  resetDatabase,
  seedTwoTenants,
  testPrisma,
} from './helpers';

const MONDAY_9_TO_5 = {
  workingHours: [{ weekday: 1, startMinute: 540, endMinute: 1020 }],
  breaks: [{ weekday: 1, startMinute: 720, endMinute: 780 }],
};

describe('doctors', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let fixture: Awaited<ReturnType<typeof seedTwoTenants>>;
  let base: string;
  let admin: ReturnType<typeof asUser>;
  let reception: ReturnType<typeof asUser>;
  let doctorA: ReturnType<typeof asUser>;
  let doctorProfileId: string;
  let departmentId: string;

  beforeEach(async () => {
    await resetDatabase();
    fixture = await seedTwoTenants();
    ctx = createTestApp();
    base = `/api/v1/hospitals/${fixture.hospitalA.id}/doctors`;
    const seeded = await createDoctorFixture(fixture.hospitalA.id, fixture.users.doctorA.id);
    doctorProfileId = seeded.doctor.id;
    departmentId = seeded.department.id;
    admin = asUser(ctx.app, (await loginStaff(ctx.app, 'admin@a.test')).accessToken);
    reception = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
    doctorA = asUser(ctx.app, (await loginStaff(ctx.app, 'doctor@a.test')).accessToken);
  });

  describe('creating doctors', () => {
    it('invites a new person and the invitation sets their password and signs them in', async () => {
      const res = await admin.post(base, {
        email: 'New.Doctor@A.test',
        fullName: 'Dr. Alice Smith',
        departmentId,
        title: 'Cardiologist',
        slotMinutes: 20,
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        email: 'new.doctor@a.test',
        departmentName: 'Cardiology',
        slotMinutes: 20,
        minNoticeMinutes: 120,
        accountStatus: 'INVITED',
      });

      expect(ctx.mailer.sent).toHaveLength(1);
      expect(ctx.mailer.sent[0]?.subject).toContain('Hospital A');
      expect(ctx.mailer.sent[0]?.text).toContain('/en/accept-invitation?token=');

      const membership = await testPrisma.membership.findFirstOrThrow({
        where: { user: { email: 'new.doctor@a.test' } },
      });
      expect(membership.role).toBe('DOCTOR');

      const accept = await request(ctx.app)
        .post('/api/v1/auth/invitation/accept')
        .send({ token: ctx.mailer.lastToken(), password: 'first-password-123' });
      expect(accept.status).toBe(200);
      expect(accept.body.accessToken).toEqual(expect.any(String));
      expect(refreshCookie(accept, 'ma_rt')).toMatch(/^ma_rt=/);

      await loginStaff(ctx.app, 'new.doctor@a.test', 'first-password-123');
      const again = await request(ctx.app)
        .post('/api/v1/auth/invitation/accept')
        .send({ token: ctx.mailer.lastToken(), password: 'another-password-1' });
      expect(again.status).toBe(400);
    });

    it('gives an existing staff member (the admin) a doctor profile without inviting', async () => {
      const res = await admin.post(base, {
        email: 'admin@a.test',
        fullName: 'ignored',
        title: 'General Practitioner',
      });
      expect(res.status).toBe(201);
      expect(res.body.accountStatus).toBe('ACTIVE');
      expect(ctx.mailer.sent).toHaveLength(0);
      const membership = await testPrisma.membership.findFirstOrThrow({
        where: { userId: fixture.users.adminA.id, hospitalId: fixture.hospitalA.id },
      });
      expect(membership.role).toBe('HOSPITAL_ADMIN'); // role unchanged
    });

    it('rejects a second profile for the same person', async () => {
      const res = await admin.post(base, {
        email: 'doctor@a.test',
        fullName: 'Again',
        title: 'Cardiologist',
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ALREADY_DOCTOR');
    });

    it("rejects another hospital's department", async () => {
      const foreign = await createDoctorFixture(fixture.hospitalB.id, fixture.users.adminB.id);
      const res = await admin.post(base, {
        email: 'x@a.test',
        fullName: 'Dr X',
        title: 'GP',
        departmentId: foreign.department.id,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('DEPARTMENT_NOT_FOUND');
      expect(await testPrisma.user.count({ where: { email: 'x@a.test' } })).toBe(0);
    });

    it('validates settings', async () => {
      const res = await admin.post(base, {
        email: 'y@a.test',
        fullName: 'Dr Y',
        title: 'GP',
        slotMinutes: 7,
      });
      expect(res.status).toBe(400);
    });

    it('only admins create or edit profiles', async () => {
      expect(
        (await reception.post(base, { email: 'z@a.test', fullName: 'Z', title: 'GP' })).status,
      ).toBe(403);
      expect((await doctorA.patch(`${base}/${doctorProfileId}`, { title: 'Chief' })).status).toBe(
        403,
      );
    });
  });

  it('lists, filters by department, and returns the caller’s own profile', async () => {
    const list = await reception.get(base);
    expect(list.body.items).toHaveLength(1);
    expect((await reception.get(`${base}?departmentId=${departmentId}`)).body.items).toHaveLength(
      1,
    );

    const mine = await doctorA.get(`${base}/me`);
    expect(mine.status).toBe(200);
    expect(mine.body.id).toBe(doctorProfileId);
    expect((await reception.get(`${base}/me`)).status).toBe(404);
  });

  describe('weekly schedule', () => {
    it('admin replaces the schedule', async () => {
      const res = await admin.put(`${base}/${doctorProfileId}/schedule`, MONDAY_9_TO_5);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(MONDAY_9_TO_5);
      expect((await reception.get(`${base}/${doctorProfileId}/schedule`)).body).toEqual(
        MONDAY_9_TO_5,
      );
    });

    it('a doctor can edit their own schedule but not a colleague’s', async () => {
      expect((await doctorA.put(`${base}/${doctorProfileId}/schedule`, MONDAY_9_TO_5)).status).toBe(
        200,
      );

      const colleague = await admin.post(base, {
        email: 'c@a.test',
        fullName: 'Dr C',
        title: 'GP',
      });
      const res = await doctorA.put(`${base}/${colleague.body.id}/schedule`, MONDAY_9_TO_5);
      expect(res.status).toBe(403);
    });

    it('receptionists cannot change weekly schedules', async () => {
      expect(
        (await reception.put(`${base}/${doctorProfileId}/schedule`, MONDAY_9_TO_5)).status,
      ).toBe(403);
    });

    it.each([
      [
        'overlapping working hours',
        {
          workingHours: [
            { weekday: 1, startMinute: 480, endMinute: 720 },
            { weekday: 1, startMinute: 700, endMinute: 900 },
          ],
          breaks: [],
        },
      ],
      [
        'a break outside working hours',
        {
          workingHours: [{ weekday: 1, startMinute: 480, endMinute: 720 }],
          breaks: [{ weekday: 2, startMinute: 600, endMinute: 630 }],
        },
      ],
      [
        'end before start',
        {
          workingHours: [{ weekday: 1, startMinute: 900, endMinute: 480 }],
          breaks: [],
        },
      ],
    ])('rejects %s', async (_case, schedule) => {
      expect((await admin.put(`${base}/${doctorProfileId}/schedule`, schedule)).status).toBe(400);
    });
  });

  describe('time blocks', () => {
    const block = {
      startsAt: '2030-03-10T06:00:00.000Z',
      endsAt: '2030-03-12T15:00:00.000Z',
      reason: 'Conference',
    };

    it('receptionist adds a block; doctor sees and removes it', async () => {
      const created = await reception.post(`${base}/${doctorProfileId}/time-blocks`, block);
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject(block);

      const list = await doctorA.get(`${base}/${doctorProfileId}/time-blocks`);
      expect(list.body.items).toHaveLength(1);

      expect(
        (await doctorA.delete(`${base}/${doctorProfileId}/time-blocks/${created.body.id}`)).status,
      ).toBe(204);
      expect((await doctorA.get(`${base}/${doctorProfileId}/time-blocks`)).body.items).toHaveLength(
        0,
      );
    });

    it('rejects end before start and blocks longer than 90 days', async () => {
      const path = `${base}/${doctorProfileId}/time-blocks`;
      expect(
        (await admin.post(path, { startsAt: block.endsAt, endsAt: block.startsAt })).status,
      ).toBe(400);
      expect(
        (
          await admin.post(path, {
            startsAt: '2030-01-01T00:00:00Z',
            endsAt: '2030-06-01T00:00:00Z',
          })
        ).status,
      ).toBe(400);
    });

    it('past blocks are not listed', async () => {
      await admin.post(`${base}/${doctorProfileId}/time-blocks`, {
        startsAt: '2020-01-01T00:00:00Z',
        endsAt: '2020-01-02T00:00:00Z',
      });
      expect((await admin.get(`${base}/${doctorProfileId}/time-blocks`)).body.items).toHaveLength(
        0,
      );
    });
  });

  it('records audit entries for configuration changes', async () => {
    await admin.put(`${base}/${doctorProfileId}/schedule`, MONDAY_9_TO_5);
    const entry = await testPrisma.auditLog.findFirst({
      where: { action: 'doctor.schedule_updated' },
    });
    expect(entry).toMatchObject({
      hospitalId: fixture.hospitalA.id,
      actorId: fixture.users.adminA.id,
      entityId: doctorProfileId,
    });
  });
});
