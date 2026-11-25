import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { asUser, createTestApp, loginStaff, resetDatabase, seedTwoTenants } from './helpers';

describe('request limits', () => {
  let t: Awaited<ReturnType<typeof seedTwoTenants>>;
  beforeEach(async () => {
    await resetDatabase();
    t = await seedTwoTenants();
  });

  it('limits every request per IP, but never health checks', async () => {
    const ctx = createTestApp({ limits: { perIp: { limit: 3, windowSeconds: 60 } } });
    for (let i = 0; i < 3; i += 1) {
      await request(ctx.app).get('/api/v1/public/hospitals/hospital-a').expect(200);
    }
    const blocked = await request(ctx.app).get('/api/v1/public/hospitals/hospital-a');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    await request(ctx.app).get('/api/v1/health/live').expect(200);
  });

  it('limits each signed-in account separately', async () => {
    const ctx = createTestApp({ limits: { perAccount: { limit: 2, windowSeconds: 60 } } });
    const reception = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
    const admin = asUser(ctx.app, (await loginStaff(ctx.app, 'admin@a.test')).accessToken);
    const path = `/api/v1/hospitals/${t.hospitalA.id}`;
    await reception.get(path).expect(200);
    await reception.get(path).expect(200);
    expect((await reception.get(path)).status).toBe(429);
    await admin.get(path).expect(200); // another account is unaffected
  });

  it('limits webhooks on their own counter', async () => {
    const ctx = createTestApp({
      limits: {
        webhooks: { limit: 2, windowSeconds: 60 },
        perIp: { limit: 100, windowSeconds: 60 },
      },
    });
    // Without a WhatsApp channel the webhook answers 404, but it is still counted.
    await request(ctx.app).post('/api/v1/webhooks/whatsapp').send({});
    await request(ctx.app).post('/api/v1/webhooks/whatsapp').send({});
    expect((await request(ctx.app).post('/api/v1/webhooks/whatsapp').send({})).status).toBe(429);
    // Other routes still pass.
    await request(ctx.app).get('/api/v1/public/hospitals/hospital-a').expect(200);
  });
});
