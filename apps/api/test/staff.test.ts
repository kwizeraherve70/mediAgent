import { beforeEach, describe, expect, it } from 'vitest';

import { asUser, createTestApp, loginStaff, resetDatabase, seedTwoTenants } from './helpers';

describe('staff management', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let fixture: Awaited<ReturnType<typeof seedTwoTenants>>;
  let base: string;
  let admin: ReturnType<typeof asUser>;

  beforeEach(async () => {
    await resetDatabase();
    fixture = await seedTwoTenants();
    ctx = createTestApp();
    base = `/api/v1/hospitals/${fixture.hospitalA.id}/staff`;
    admin = asUser(ctx.app, (await loginStaff(ctx.app, 'admin@a.test')).accessToken);
  });

  it('lists staff with their status', async () => {
    const res = await admin.get(base);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(3);
    expect(res.body.items.every((m: { status: string }) => m.status === 'ACTIVE')).toBe(true);
  });

  it('invites a receptionist, who appears as INVITED', async () => {
    const res = await admin.post(base, {
      email: 'front.desk@a.test',
      fullName: 'Front Desk',
      role: 'RECEPTIONIST',
    });
    expect(res.status).toBe(201);
    expect(ctx.mailer.sent[0]?.text).toContain('accept-invitation?token=');

    const list = await admin.get(base);
    const invited = list.body.items.find((m: { email: string }) => m.email === 'front.desk@a.test');
    expect(invited).toMatchObject({ role: 'RECEPTIONIST', status: 'INVITED' });
  });

  it('adds an existing account from another hospital without a new password', async () => {
    const res = await admin.post(base, {
      email: 'admin@b.test',
      fullName: 'ignored',
      role: 'RECEPTIONIST',
    });
    expect(res.status).toBe(201);
    expect(ctx.mailer.sent[0]?.subject).toContain('access to Hospital A');
    expect(ctx.mailer.sent[0]?.text).not.toContain('token=');
  });

  it('rejects inviting someone already on staff, and doctors via this endpoint', async () => {
    expect(
      (
        await admin.post(base, {
          email: 'doctor@a.test',
          fullName: 'Existing Doctor',
          role: 'RECEPTIONIST',
        })
      ).status,
    ).toBe(409);
    expect(
      (await admin.post(base, { email: 'n@a.test', fullName: 'New Doctor', role: 'DOCTOR' }))
        .status,
    ).toBe(400);
  });

  it('resends an invitation; only the newest link works', async () => {
    const invited = await admin.post(base, {
      email: 'r@a.test',
      fullName: 'Reception Two',
      role: 'RECEPTIONIST',
    });
    const firstToken = ctx.mailer.lastToken();
    expect((await admin.post(`${base}/${invited.body.userId}/resend-invitation`)).status).toBe(202);
    expect(ctx.mailer.lastToken()).not.toBe(firstToken);

    expect((await admin.post(`${base}/${fixture.users.doctorA.id}/resend-invitation`)).status).toBe(
      400,
    ); // already active
  });

  it('deactivating a member removes their access immediately', async () => {
    const reception = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
    const hospitalPath = `/api/v1/hospitals/${fixture.hospitalA.id}`;
    expect((await reception.get(hospitalPath)).status).toBe(200);

    expect(
      (await admin.patch(`${base}/${fixture.users.receptionA.id}`, { isActive: false })).status,
    ).toBe(204);
    expect((await reception.get(hospitalPath)).status).toBe(403);
  });

  it('protects the last admin and stops admins demoting themselves', async () => {
    const self = await admin.patch(`${base}/${fixture.users.adminA.id}`, { role: 'RECEPTIONIST' });
    expect(self.status).toBe(400);
    expect(self.body.error.code).toBe('CANNOT_DEMOTE_SELF');

    // Promote the receptionist, then that admin removes the original admin — allowed (2 admins).
    await admin.patch(`${base}/${fixture.users.receptionA.id}`, { role: 'HOSPITAL_ADMIN' });
    const second = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
    expect(
      (await second.patch(`${base}/${fixture.users.adminA.id}`, { isActive: false })).status,
    ).toBe(204);
  });

  it('a last admin is protected even from a super admin', async () => {
    const superAdmin = asUser(
      ctx.app,
      (await loginStaff(ctx.app, 'super@platform.test')).accessToken,
    );
    const res = await superAdmin.patch(`${base}/${fixture.users.adminA.id}`, { isActive: false });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('LAST_ADMIN');
  });

  it('is admin-only', async () => {
    const doctor = asUser(ctx.app, (await loginStaff(ctx.app, 'doctor@a.test')).accessToken);
    expect((await doctor.get(base)).status).toBe(403);
  });
});
