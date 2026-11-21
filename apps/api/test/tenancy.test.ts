/**
 * Phase 1 "done when": a Hospital A user gets 403 on Hospital B data.
 * Every tenant-scoped module adds its routes to this matrix (Invariant 4).
 */
import { randomUUID } from 'node:crypto';

import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

import {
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
    tokens.patientA = (await loginPatient(ctx, 'hospital-a', '+250788000001')).accessToken;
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
      '%s → GET /hospitals/{B}/members is 403 FORBIDDEN_TENANT',
      async (who) => {
        const res = await get(`/api/v1/hospitals/${fixture.hospitalB.id}/members`, who);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN_TENANT');
        expect(JSON.stringify(res.body)).not.toContain('admin@b.test');
      },
    );

    it('Hospital B admin cannot reach Hospital A either', async () => {
      const res = await get(`/api/v1/hospitals/${fixture.hospitalA.id}/members`, 'adminB');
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

    it('only HOSPITAL_ADMIN can list members (role check inside the tenant)', async () => {
      const path = `/api/v1/hospitals/${fixture.hospitalA.id}/members`;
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
        expect((await get(`/api/v1/hospitals/${hospital.id}/members`, 'superAdmin')).status).toBe(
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

describe('public hospital profile', () => {
  it('exposes only public fields, by slug, without auth', async () => {
    await resetDatabase();
    await seedTwoTenants();
    const { app } = createTestApp();
    const res = await request(app).get('/api/v1/public/hospitals/hospital-a');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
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
