import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createTestApp } from './helpers';

const appWith = (healthChecks: Record<string, () => Promise<void>> = {}) =>
  createTestApp({ healthChecks }).app;

describe('GET /api/v1/health', () => {
  it('live returns ok without touching dependencies', async () => {
    const res = await request(appWith()).get('/api/v1/health/live');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('ready returns 200 when every dependency is up', async () => {
    const app = appWith({ database: async () => {}, redis: async () => {} });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.checks).toEqual({ database: 'up', redis: 'up' });
  });

  it('ready returns 503 and names the failing dependency', async () => {
    const app = appWith({
      database: async () => {},
      redis: async () => {
        throw new Error('connection refused');
      },
    });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: 'degraded',
      checks: { database: 'up', redis: 'down' },
    });
  });
});

describe('unknown routes', () => {
  it('return the shared error shape with 404', async () => {
    const res = await request(appWith()).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Route GET /api/v1/does-not-exist not found' },
    });
  });
});
