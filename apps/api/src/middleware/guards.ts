import type { Request, RequestHandler } from 'express';

import type { StaffRole } from '@mediagent/shared';

import { AppError } from '@/lib/errors';
import type { AuthContext, TenantContext } from '@/types/auth';

type StaffAuth = Extract<AuthContext, { type: 'staff' }>;
type PatientAuth = Extract<AuthContext, { type: 'patient' }>;

export function getAuth(req: Request): AuthContext {
  if (!req.auth) throw new AppError('UNAUTHORIZED', 401, 'Authentication required');
  return req.auth;
}

export function getStaffAuth(req: Request): StaffAuth {
  const auth = getAuth(req);
  if (auth.type !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff access only');
  return auth;
}

export function getPatientAuth(req: Request): PatientAuth {
  const auth = getAuth(req);
  if (auth.type !== 'patient') throw new AppError('FORBIDDEN', 403, 'Patient access only');
  return auth;
}

export function getTenant(req: Request): TenantContext {
  if (!req.tenant) throw new Error('getTenant() used on a route without the tenant middleware');
  return req.tenant;
}

export const requireStaff: RequestHandler = (req, _res, next) => {
  getStaffAuth(req);
  next();
};

export const requirePatient: RequestHandler = (req, _res, next) => {
  getPatientAuth(req);
  next();
};

export const requireSuperAdmin: RequestHandler = (req, _res, next) => {
  if (!getStaffAuth(req).isSuperAdmin) {
    throw new AppError('FORBIDDEN', 403, 'Super admin access only');
  }
  next();
};

/** Any staff member of the hospital (excludes patients). */
export const STAFF_ROLES_ALL: StaffRole[] = ['HOSPITAL_ADMIN', 'RECEPTIONIST', 'DOCTOR'];

/**
 * Allows the given hospital roles. Must run after the tenant middleware.
 * Super admins are always allowed (they manage every hospital).
 */
export function requireRole(...roles: StaffRole[]): RequestHandler {
  return (req, _res, next) => {
    const { role } = getTenant(req);
    if (role !== 'SUPER_ADMIN' && !(roles as string[]).includes(role)) {
      throw new AppError('FORBIDDEN_ROLE', 403, 'Your role does not allow this action');
    }
    next();
  };
}
