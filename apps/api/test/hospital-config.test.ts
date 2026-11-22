import { beforeEach, describe, expect, it } from 'vitest';

import { asUser, createTestApp, loginStaff, resetDatabase, seedTwoTenants } from './helpers';

describe('hospital configuration', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let base: string;
  let admin: ReturnType<typeof asUser>;
  let reception: ReturnType<typeof asUser>;

  beforeEach(async () => {
    await resetDatabase();
    const fixture = await seedTwoTenants();
    ctx = createTestApp();
    base = `/api/v1/hospitals/${fixture.hospitalA.id}`;
    admin = asUser(ctx.app, (await loginStaff(ctx.app, 'admin@a.test')).accessToken);
    reception = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
  });

  describe('profile', () => {
    it('admin updates the profile; empty strings clear optional fields', async () => {
      const res = await admin.patch(base, {
        name: 'Hospital A Renamed',
        address: 'KG 7 Ave, Kigali',
        email: '',
        defaultLocale: 'rw',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        name: 'Hospital A Renamed',
        address: 'KG 7 Ave, Kigali',
        email: null,
        defaultLocale: 'rw',
      });
    });

    it('non-admins cannot update it', async () => {
      const res = await reception.patch(base, { name: 'Nope' });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN_ROLE');
    });
  });

  describe('operating hours', () => {
    it('replaces the weekly hours and returns them sorted', async () => {
      const res = await admin.put(`${base}/operating-hours`, {
        days: [
          { weekday: 6, openMinute: 480, closeMinute: 780 },
          { weekday: 1, openMinute: 420, closeMinute: 1080 },
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body.days.map((d: { weekday: number }) => d.weekday)).toEqual([1, 6]);
      expect((await reception.get(`${base}/operating-hours`)).body.days).toHaveLength(2);
    });

    it.each([
      [
        'duplicate weekday',
        [
          { weekday: 1, openMinute: 420, closeMinute: 600 },
          { weekday: 1, openMinute: 700, closeMinute: 900 },
        ],
      ],
      ['opening after closing', [{ weekday: 1, openMinute: 900, closeMinute: 600 }]],
      ['weekday out of range', [{ weekday: 8, openMinute: 420, closeMinute: 600 }]],
    ])('rejects %s', async (_case, days) => {
      expect((await admin.put(`${base}/operating-hours`, { days })).status).toBe(400);
    });
  });

  describe('holidays', () => {
    it('creates, lists upcoming, rejects duplicates, and deletes', async () => {
      const created = await admin.post(`${base}/holidays`, {
        date: '2030-07-04',
        name: 'Liberation Day',
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ date: '2030-07-04', name: 'Liberation Day' });

      await admin.post(`${base}/holidays`, { date: '2020-01-01', name: 'Past' });
      const list = await reception.get(`${base}/holidays`);
      expect(list.body.items.map((h: { date: string }) => h.date)).toEqual(['2030-07-04']);

      const duplicate = await admin.post(`${base}/holidays`, { date: '2030-07-04', name: 'Again' });
      expect(duplicate.status).toBe(409);

      expect((await admin.delete(`${base}/holidays/${created.body.id}`)).status).toBe(204);
      expect((await admin.delete(`${base}/holidays/${created.body.id}`)).status).toBe(404);
    });

    it('rejects invalid dates', async () => {
      expect((await admin.post(`${base}/holidays`, { date: '2030-13-45', name: 'X' })).status).toBe(
        400,
      );
    });
  });

  describe('booking policy', () => {
    it('returns defaults until set, then the saved values', async () => {
      expect((await reception.get(`${base}/booking-policy`)).body).toEqual({
        horizonDays: 30,
        cancelCutoffMinutes: 120,
        holdMinutes: 5,
      });
      const policy = { horizonDays: 60, cancelCutoffMinutes: 1440, holdMinutes: 10 };
      expect((await admin.put(`${base}/booking-policy`, policy)).status).toBe(200);
      expect((await reception.get(`${base}/booking-policy`)).body).toEqual(policy);
    });

    it('enforces bounds', async () => {
      const res = await admin.put(`${base}/booking-policy`, {
        horizonDays: 0,
        cancelCutoffMinutes: 0,
        holdMinutes: 60,
      });
      expect(res.status).toBe(400);
    });
  });
});
