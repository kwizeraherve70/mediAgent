import { Router } from 'express';

import { requireRole, STAFF_ROLES_ALL } from '@/middleware/guards';

import { createPatientsController } from './controller';
import type { PatientsService } from './service';

/**
 * Mounted at /hospitals/:hospitalId/patients. Staff only (patients use /auth/patient/me).
 *   GET   /?q=&limit=     any staff (search by name, email, phone digits, or hospital patient id)
 *   GET   /:patientId     any staff
 *   POST  /               reception or admin (409 PATIENT_EXISTS with the existing id)
 *   PATCH /:patientId     reception or admin
 */
export function createPatientsRouter(service: PatientsService): Router {
  const c = createPatientsController(service);
  const desk = requireRole('RECEPTIONIST', 'HOSPITAL_ADMIN');

  const router = Router({ mergeParams: true });
  router.get('/', requireRole(...STAFF_ROLES_ALL), c.search);
  router.get('/:patientId', requireRole(...STAFF_ROLES_ALL), c.get);
  router.post('/', desk, c.create);
  router.patch('/:patientId', desk, c.update);
  return router;
}
