import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

import { Prisma } from '@mediagent/db';
import type { ApiError } from '@mediagent/shared';

import { DeliveryError } from '@/infra/messaging';
import { isExclusionViolation, isTransientConflict } from '@/lib/db-errors';
import { AppError } from '@/lib/errors';

/**
 * Formats every error into the shared `ApiError` shape. Registered last. Unexpected (5xx) errors
 * also go to `report` (Sentry when configured).
 */
export const createErrorHandler =
  (report?: (err: unknown) => void): ErrorRequestHandler =>
  (err: unknown, req, res, _next) => {
    let status = 500;
    let body: ApiError = { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } };

    if (err instanceof AppError) {
      status = err.status;
      body = { error: { code: err.code, message: err.message, details: err.details } };
    } else if (isExclusionViolation(err)) {
      // Safety net: services translate this themselves, but a booking overlap must never surface as a 500.
      status = 409;
      body = { error: { code: 'SLOT_UNAVAILABLE', message: 'That time is no longer available' } };
    } else if (
      isTransientConflict(err) ||
      (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2028')
    ) {
      // Deadlock, serialization conflict, or no transaction slot in time (heavy contention): nothing
      // was written, so it is safe to retry.
      status = 503;
      body = { error: { code: 'BUSY', message: 'The system is busy. Please try again.' } };
    } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      status = 409;
      body = { error: { code: 'CONFLICT', message: 'A record with these details already exists' } };
    } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
      status = 400;
      body = {
        error: { code: 'INVALID_REFERENCE', message: 'A referenced record does not exist' },
      };
    } else if (err instanceof DeliveryError) {
      // A synchronous message (login code, invitation) the provider couldn't take right now.
      status = 503;
      body = {
        error: {
          code: 'MESSAGE_NOT_SENT',
          message: 'We could not send the message. Please try again.',
        },
      };
    } else if (err instanceof ZodError) {
      status = 400;
      body = {
        error: { code: 'VALIDATION_ERROR', message: 'Invalid request', details: err.issues },
      };
    }

    if (status >= 500) {
      req.log.error({ err }, 'unhandled error');
      // Busy/delivery 503s are expected under load; only real faults are reported.
      if (status === 500) report?.(err);
    }

    res.status(status).json(body);
  };

export const errorHandler = createErrorHandler();
