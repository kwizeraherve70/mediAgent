import { Router } from 'express';

import { requireRole } from '@/middleware/guards';

import { createStaffController } from './controller';
import type { StaffService } from './service';

/**
 * Mounted at /hospitals/:hospitalId/staff. Admin only.
 *   GET   /                              list staff with status (ACTIVE / INVITED / INACTIVE)
 *   POST  /                              invite an admin or receptionist
 *   PATCH /:userId                       change role or deactivate
 *   POST  /:userId/resend-invitation
 */
export function createStaffRouter(service: StaffService): Router {
  const c = createStaffController(service);
  const router = Router({ mergeParams: true });
  router.use(requireRole('HOSPITAL_ADMIN'));
  router.get('/', c.list);
  router.post('/', c.invite);
  router.patch('/:userId', c.update);
  router.post('/:userId/resend-invitation', c.resendInvitation);
  return router;
}
