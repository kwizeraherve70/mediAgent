import { Prisma } from '@mediagent/db';

/**
 * The original PostgreSQL error code behind a Prisma error, if any.
 * Prisma 7 + driver adapters wrap constraint failures it has no dedicated code for (e.g. exclusion
 * constraints) as P2039 with the Postgres code in `meta.driverAdapterError.cause.originalCode`.
 */
export function postgresCode(error: unknown): string | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  const meta = error.meta as
    { driverAdapterError?: { cause?: { originalCode?: string; code?: string } } } | undefined;
  return meta?.driverAdapterError?.cause?.originalCode ?? meta?.driverAdapterError?.cause?.code;
}

/** 23P01: an exclusion constraint rejected the row — for appointments, the slot is taken. */
export const isExclusionViolation = (error: unknown) => postgresCode(error) === '23P01';

/** P2002: a unique constraint rejected the row. */
export const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
