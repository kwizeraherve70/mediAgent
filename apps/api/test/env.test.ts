import { describe, expect, it } from 'vitest';

import { loadEnv } from '@/config/env';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
};

describe('loadEnv', () => {
  it('applies defaults and splits CORS origins', () => {
    const env = loadEnv({ ...valid, CORS_ORIGINS: 'http://a.test, http://b.test' });
    expect(env.API_PORT).toBe(4000);
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
  });

  it('fails fast with the missing variable named', () => {
    expect(() => loadEnv({ ...valid, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });

  it('rejects a short JWT secret', () => {
    expect(() => loadEnv({ ...valid, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('rejects the example placeholder secret in production', () => {
    expect(() =>
      loadEnv({
        ...valid,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'replace-me-with-at-least-32-random-characters',
      }),
    ).toThrow(/real secret/);
  });

  it('defaults to log senders and in-process workers', () => {
    const env = loadEnv(valid);
    expect(env.SMS_PROVIDER).toBe('log');
    expect(env.EMAIL_PROVIDER).toBe('log');
    expect(env.RUN_WORKERS).toBe(true);
    expect(loadEnv({ ...valid, RUN_WORKERS: 'false' }).RUN_WORKERS).toBe(false);
  });

  it('requires provider credentials once a real provider is chosen', () => {
    expect(() => loadEnv({ ...valid, SMS_PROVIDER: 'pindo' })).toThrow(/PINDO_API_TOKEN/);
    expect(() => loadEnv({ ...valid, EMAIL_PROVIDER: 'resend' })).toThrow(/RESEND_API_KEY/);
    expect(loadEnv({ ...valid, SMS_PROVIDER: 'pindo', PINDO_API_TOKEN: 't' }).SMS_PROVIDER).toBe(
      'pindo',
    );
  });
});
