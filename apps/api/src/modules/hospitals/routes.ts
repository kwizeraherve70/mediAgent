import { Router } from 'express';

import type { Clock } from '@/lib/clock';
import { requireRole, STAFF_ROLES_ALL } from '@/middleware/guards';
import type { AuditLogger } from '@/modules/audit/service';

import { createHospitalsController } from './controller';
import type { HospitalsRepo } from './repo';
import { createHospitalsService } from './service';

export interface HospitalsModuleDeps {
  repo: HospitalsRepo;
  audit: AuditLogger;
  clock: Clock;
}

const build = (deps: HospitalsModuleDeps) =>
  createHospitalsController(createHospitalsService(deps));

/**
 * Mounted at /hospitals/:hospitalId behind `authenticate` + `tenant`.
 *   GET    /                      any member or patient of the hospital
 *   PATCH  /                      admin
 *   GET    /operating-hours       staff      PUT  admin
 *   GET    /holidays              staff      POST admin   DELETE /holidays/:holidayId admin
 *   GET    /booking-policy        staff      PUT  admin
 */
export function createHospitalsRouter(deps: HospitalsModuleDeps): Router {
  const c = build(deps);
  const staff = requireRole(...STAFF_ROLES_ALL);
  const admin = requireRole('HOSPITAL_ADMIN');

  const router = Router({ mergeParams: true });
  router.get('/', c.get);
  router.patch('/', admin, c.update);
  router.get('/operating-hours', staff, c.getOperatingHours);
  router.put('/operating-hours', admin, c.replaceOperatingHours);
  router.get('/holidays', staff, c.listHolidays);
  router.post('/holidays', admin, c.createHoliday);
  router.delete('/holidays/:holidayId', admin, c.deleteHoliday);
  router.get('/booking-policy', staff, c.getBookingPolicy);
  router.put('/booking-policy', admin, c.updateBookingPolicy);
  return router;
}

/** Mounted at /public/hospitals — no auth. GET /:slug → public profile for the booking page. */
export function createPublicHospitalsRouter(deps: HospitalsModuleDeps): Router {
  const c = build(deps);
  const router = Router();
  router.get('/:slug', c.getPublic);
  return router;
}
