import { beforeEach, describe, expect, it } from 'vitest';

import { asUser, createTestApp, loginStaff, resetDatabase, seedTwoTenants } from './helpers';

describe('departments', () => {
  let base: string;
  let admin: ReturnType<typeof asUser>;
  let doctor: ReturnType<typeof asUser>;

  beforeEach(async () => {
    await resetDatabase();
    const fixture = await seedTwoTenants();
    const { app } = createTestApp();
    base = `/api/v1/hospitals/${fixture.hospitalA.id}/departments`;
    admin = asUser(app, (await loginStaff(app, 'admin@a.test')).accessToken);
    doctor = asUser(app, (await loginStaff(app, 'doctor@a.test')).accessToken);
  });

  it('admin creates a department; keywords are lowercased and de-duplicated', async () => {
    const res = await admin.post(base, {
      name: 'Cardiology',
      description: 'Heart consultations',
      serviceKeywords: ['Heart', 'heart', ' Umutima '],
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: 'Cardiology',
      serviceKeywords: ['heart', 'umutima'],
      isActive: true,
      doctorCount: 0,
    });
  });

  it('rejects a duplicate name in the same hospital', async () => {
    await admin.post(base, { name: 'Dentistry' });
    const res = await admin.post(base, { name: 'Dentistry' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('staff can list; deactivated departments are hidden unless asked for', async () => {
    const created = await admin.post(base, { name: 'Pediatrics' });
    await admin.post(base, { name: 'Dentistry' });
    await admin.patch(`${base}/${created.body.id}`, { isActive: false });

    const visible = await doctor.get(base);
    expect(visible.status).toBe(200);
    expect(visible.body.items.map((d: { name: string }) => d.name)).toEqual(['Dentistry']);

    const all = await admin.get(`${base}?includeInactive=true`);
    expect(all.body.items).toHaveLength(2);
  });

  it('only admins can create or update', async () => {
    expect((await doctor.post(base, { name: 'Radiology' })).status).toBe(403);
  });

  it('returns 404 for an unknown department', async () => {
    const res = await admin.patch(`${base}/00000000-0000-7000-8000-000000000000`, {
      name: 'X Ray',
    });
    expect(res.status).toBe(404);
  });
});
