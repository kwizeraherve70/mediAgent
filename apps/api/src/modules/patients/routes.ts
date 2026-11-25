import { Router, type Request } from 'express';
import { z } from 'zod';

import { getTenant, requireRole, STAFF_ROLES_ALL } from '@/middleware/guards';

import { createPatientsController } from './controller';
import type { PatientRightsService } from './rights';
import type { PatientsService } from './service';

/**
 * Mounted at /hospitals/:hospitalId/patients. Staff only (patients use /auth/patient/me).
 *   GET   /?q=&limit=     any staff (search by name, email, phone digits, or hospital patient id)
 *   GET   /:patientId     any staff
 *   POST  /               reception or admin (409 PATIENT_EXISTS with the existing id)
 *   PATCH /:patientId     reception or admin
 *   GET   /:patientId/export   admin: everything held about the patient (JSON download)
 *   POST  /:patientId/erase    admin, { confirm: true }: anonymise the patient, delete their chats
 */
export function createPatientsRouter(
  service: PatientsService,
  rights?: PatientRightsService,
): Router {
  const c = createPatientsController(service);
  const desk = requireRole('RECEPTIONIST', 'HOSPITAL_ADMIN');

  const router = Router({ mergeParams: true });
  router.get('/', requireRole(...STAFF_ROLES_ALL), c.search);
  router.get('/:patientId', requireRole(...STAFF_ROLES_ALL), c.get);
  router.post('/', desk, c.create);
  router.patch('/:patientId', desk, c.update);
  if (rights) {
    const admin = requireRole('HOSPITAL_ADMIN');
    const patientId = (req: Request) => z.uuid().parse(req.params.patientId);
    router.get('/:patientId/export', admin, async (req, res) => {
      const data = await rights.export(getTenant(req), patientId(req));
      res
        .set('Content-Disposition', `attachment; filename="patient-${data.patient.id}.json"`)
        .json(data);
    });
    router.post('/:patientId/erase', admin, async (req, res) => {
      z.object({ confirm: z.literal(true) }).parse(req.body);
      res.json(await rights.erase(getTenant(req), patientId(req)));
    });
  }
  return router;
}
