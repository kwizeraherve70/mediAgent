import { Router, type RequestHandler } from 'express';

import { reportQuerySchema } from '@mediagent/shared';

import { getTenant, requireRole } from '@/middleware/guards';

import type { ReportsService } from './service';

/**
 * Mounted at /hospitals/:hospitalId/reports. Hospital admins.
 *   GET /?from=YYYY-MM-DD&to=YYYY-MM-DD   the report for those local days (default: last 30)
 */
export function createReportsRouter(service: ReportsService): Router {
  const get: RequestHandler = async (req, res) => {
    res.json(await service.report(getTenant(req).hospitalId, reportQuerySchema.parse(req.query)));
  };
  const router = Router({ mergeParams: true });
  router.get('/', requireRole('HOSPITAL_ADMIN'), get);
  return router;
}
