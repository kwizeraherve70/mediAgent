import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { bookAs, bookingFixture } from './booking-helpers';
import { testPrisma } from './helpers';

const pub = '/api/v1/public/hospitals';

describe('public booking page API', () => {
  it('returns the profile with its id, and the directory of listed doctors', async () => {
    const f = await bookingFixture();
    const cardiology = await testPrisma.department.create({
      data: { hospitalId: f.hospitalId, name: 'Cardiology' },
    });
    const closed = await testPrisma.department.create({
      data: { hospitalId: f.hospitalId, name: 'Closed ward', isActive: false },
    });
    await testPrisma.doctor.update({
      where: { id: f.doctor.id },
      data: { departmentId: cardiology.id },
    });
    // Unlisted: a doctor in an inactive department, and one who isn't bookable.
    await testPrisma.doctor.create({
      data: {
        hospitalId: f.hospitalId,
        userId: f.users.adminA.id,
        title: 'GP',
        departmentId: closed.id,
      },
    });
    await testPrisma.doctor.create({
      data: {
        hospitalId: f.hospitalId,
        userId: f.users.receptionA.id,
        title: 'GP',
        isBookable: false,
      },
    });

    const profile = await request(f.ctx.app).get(`${pub}/hospital-a`);
    expect(profile.status).toBe(200);
    expect(profile.body.id).toBe(f.hospitalId);

    const res = await request(f.ctx.app).get(`${pub}/hospital-a/directory`);
    expect(res.status).toBe(200);
    expect(res.body.departments).toEqual([
      { id: cardiology.id, name: 'Cardiology', description: null, serviceKeywords: [] },
    ]);
    expect(res.body.doctors).toHaveLength(1);
    expect(res.body.doctors[0]).toMatchObject({
      id: f.doctor.id,
      title: 'Cardiologist',
      departmentId: cardiology.id,
      slotMinutes: 30,
      requiresApproval: false,
    });
    // Only public fields: no email, user id, or limits.
    expect(Object.keys(res.body.doctors[0]).sort()).toEqual(
      ['departmentId', 'fullName', 'id', 'requiresApproval', 'slotMinutes', 'title'].sort(),
    );
  });

  it('serves free slots without auth, hiding booked ones', async () => {
    const f = await bookingFixture();
    await bookAs(f, f.at(1, '09:00'));
    const day = f.dayFromNow(1);

    const res = await request(f.ctx.app).get(
      `${pub}/hospital-a/availability?doctorId=${f.doctor.id}&from=${day}&to=${day}`,
    );
    expect(res.status).toBe(200);
    const starts = (res.body.slots as { startsAt: string }[]).map((s) => s.startsAt);
    expect(starts).toContain(f.at(1, '08:30'));
    expect(starts).not.toContain(f.at(1, '09:00'));
    // The response carries no patient data at all.
    expect(JSON.stringify(res.body)).not.toContain(f.patient.id);
  });

  it('404s unknown hospitals, unlisted doctors, and doctors of another hospital', async () => {
    const f = await bookingFixture();
    const day = f.dayFromNow(1);
    const q = `from=${day}&to=${day}`;

    expect((await request(f.ctx.app).get(`${pub}/nope/directory`)).status).toBe(404);
    // Hospital A's doctor through Hospital B's slug.
    expect(
      (await request(f.ctx.app).get(`${pub}/hospital-b/availability?doctorId=${f.doctor.id}&${q}`))
        .status,
    ).toBe(404);

    await testPrisma.doctor.update({ where: { id: f.doctor.id }, data: { isBookable: false } });
    expect(
      (await request(f.ctx.app).get(`${pub}/hospital-a/availability?doctorId=${f.doctor.id}&${q}`))
        .status,
    ).toBe(404);
  });

  it('validates the query like the tenant route', async () => {
    const f = await bookingFixture();
    const res = await request(f.ctx.app).get(
      `${pub}/hospital-a/availability?from=2030-01-01&to=2030-01-01`,
    );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
