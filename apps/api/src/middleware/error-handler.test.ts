import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { Prisma } from '@mediagent/db';

import { errorHandler } from './error-handler';

/** A Prisma error as the pg driver adapter reports a raw Postgres failure. */
const postgresError = (originalCode: string) =>
  new Prisma.PrismaClientKnownRequestError('driver adapter error', {
    code: 'P2010',
    clientVersion: 'test',
    meta: { driverAdapterError: { cause: { originalCode } } },
  });

function handle(err: unknown) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const req = { log: { error: vi.fn() } };
  errorHandler(err, req as unknown as Request, res as unknown as Response, () => undefined);
  return { status: res.status.mock.calls[0]?.[0], body: res.json.mock.calls[0]?.[0] };
}

describe('errorHandler', () => {
  it('answers a booking overlap with 409 SLOT_UNAVAILABLE', () => {
    expect(handle(postgresError('23P01'))).toMatchObject({
      status: 409,
      body: { error: { code: 'SLOT_UNAVAILABLE' } },
    });
  });

  it('answers a deadlock or serialization conflict with a retryable 503 BUSY, never a bare 500', () => {
    for (const code of ['40P01', '40001']) {
      expect(handle(postgresError(code))).toMatchObject({
        status: 503,
        body: { error: { code: 'BUSY' } },
      });
    }
  });
});
