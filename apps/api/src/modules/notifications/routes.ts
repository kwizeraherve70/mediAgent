import { Router } from 'express';

import { requireRole } from '@/middleware/guards';

import { createNotificationsController } from './controller';
import type { NotificationsService } from './service';

/**
 * Mounted at /hospitals/:hospitalId/notifications. Reception and admins only.
 *   GET  /?status=&appointmentId=&limit=   the notification log, newest first
 *   POST /:notificationId/retry             FAILED → QUEUED (409 INVALID_TRANSITION otherwise)
 */
export function createNotificationsRouter(service: NotificationsService): Router {
  const c = createNotificationsController(service);
  const desk = requireRole('RECEPTIONIST', 'HOSPITAL_ADMIN');

  const router = Router({ mergeParams: true });
  router.get('/', desk, c.list);
  router.post('/:notificationId/retry', desk, c.retry);
  return router;
}
