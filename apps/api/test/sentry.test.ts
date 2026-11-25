import { describe, expect, it, vi } from 'vitest';

import { loadEnv } from '@/config/env';
import { createSentry, scrub } from '@/infra/sentry';
import { AppError } from '@/lib/errors';
import { createErrorHandler } from '@/middleware/error-handler';

const env = (extra: Record<string, string> = {}) =>
  loadEnv({
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    REDIS_URL: 'redis://localhost:6379',
    JWT_ACCESS_SECRET: 'x'.repeat(40),
    ...extra,
  });

function run(err: unknown) {
  const report = vi.fn();
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const req = { log: { error: vi.fn() } };
  createErrorHandler(report)(err, req as never, res as never, () => undefined);
  return { report, status: res.status.mock.calls[0]?.[0] as number };
}

describe('error reporting', () => {
  it('is off without a DSN', () => {
    expect(createSentry(env())).toBeNull();
    expect(createSentry(env({ SENTRY_DSN: '' }))).toBeNull();
  });

  it('masks emails and phone numbers in text', () => {
    expect(scrub('No patient amina@patient.test (+250 788 123 456)')).toBe(
      'No patient [email] ([phone])',
    );
  });

  it('reports unexpected errors only', () => {
    expect(run(new Error('boom'))).toMatchObject({ status: 500 });
    expect(run(new Error('boom')).report).toHaveBeenCalledOnce();
    expect(run(new AppError('NOT_FOUND', 404, 'x')).report).not.toHaveBeenCalled();
    expect(run(new AppError('BUSY', 503, 'x')).report).not.toHaveBeenCalled();
  });
});

describe('load-test switch', () => {
  it('cannot switch request limits off in production', () => {
    expect(env({ RATE_LIMITS: 'off' }).RATE_LIMITS).toBe('off');
    expect(() => env({ RATE_LIMITS: 'off', NODE_ENV: 'production' })).toThrow(/RATE_LIMITS/);
  });
});
