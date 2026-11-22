import type { RequestHandler } from 'express';
import { z } from 'zod';

import type { StaffRole } from '@mediagent/shared';

import { AppError } from '@/lib/errors';

import { getAuth } from './guards';

/** Returns the caller's active role in the hospital, or null if they are not an active member. */
export type MembershipLookup = (userId: string, hospitalId: string) => Promise<StaffRole | null>;

const uuidSchema = z.uuid();

const forbidden = () =>
  new AppError('FORBIDDEN_TENANT', 403, 'You do not have access to this hospital');

/**
 * Resolves `:hospitalId` into `req.tenant` and rejects callers who don't belong to it.
 * Mount on paths containing `:hospitalId`, after `authenticate`.
 * Unknown and foreign hospitals get the same 403, so ids can't be probed.
 */
export function createTenantMiddleware(lookupMembership: MembershipLookup): RequestHandler {
  return async (req, _res, next) => {
    const auth = getAuth(req);
    const hospitalId = req.params.hospitalId;
    if (typeof hospitalId !== 'string' || !uuidSchema.safeParse(hospitalId).success) {
      throw forbidden();
    }

    if (auth.type === 'patient') {
      if (auth.hospitalId !== hospitalId) throw forbidden();
      req.tenant = { hospitalId, role: 'PATIENT', actorId: auth.patientId };
      return next();
    }

    if (auth.isSuperAdmin) {
      req.tenant = { hospitalId, role: 'SUPER_ADMIN', actorId: auth.userId };
      return next();
    }

    const role = await lookupMembership(auth.userId, hospitalId);
    if (!role) throw forbidden();
    req.tenant = { hospitalId, role, actorId: auth.userId };
    next();
  };
}
