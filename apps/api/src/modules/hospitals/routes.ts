import { Router } from 'express';

import { requireRole } from '@/middleware/guards';

import { createHospitalsController } from './controller';
import type { HospitalsRepo } from './repo';
import { createHospitalsService } from './service';

export interface HospitalsModuleDeps {
  repo: HospitalsRepo;
}

function build(deps: HospitalsModuleDeps) {
  return createHospitalsController(createHospitalsService(deps.repo));
}

/**
 * Mounted at /hospitals/:hospitalId behind `authenticate` + `tenant`.
 *   GET /           any member of the hospital, or one of its patients
 *   GET /members    HOSPITAL_ADMIN (and super admin)
 */
export function createHospitalsRouter(deps: HospitalsModuleDeps): Router {
  const controller = build(deps);
  const router = Router({ mergeParams: true });
  router.get('/', controller.get);
  router.get('/members', requireRole('HOSPITAL_ADMIN'), controller.listMembers);
  return router;
}

/** Mounted at /public/hospitals — no auth. GET /:slug → public profile for the booking page. */
export function createPublicHospitalsRouter(deps: HospitalsModuleDeps): Router {
  const controller = build(deps);
  const router = Router();
  router.get('/:slug', controller.getPublic);
  return router;
}
