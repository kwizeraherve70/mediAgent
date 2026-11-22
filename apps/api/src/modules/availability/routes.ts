import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { availabilityQuerySchema } from '@mediagent/shared';

import { AppError } from '@/lib/errors';
import { getTenant } from '@/middleware/guards';

import type { AvailabilityService } from './service';

const querySchema = z.object({
  doctorId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
});

/**
 * Mounted at /hospitals/:hospitalId/availability. Staff and the hospital's patients.
 *   GET /?doctorId=…&from=YYYY-MM-DD&to=YYYY-MM-DD       one doctor
 *   GET /?departmentId=…&from=…&to=…                     every bookable doctor in a department
 * Dates are local to the hospital; at most 31 days per request.
 */
export function createAvailabilityRouter(service: AvailabilityService): Router {
  const get: RequestHandler = async (req, res) => {
    const { doctorId, departmentId } = querySchema.parse(req.query);
    const range = availabilityQuerySchema.parse(req.query);
    if (Boolean(doctorId) === Boolean(departmentId)) {
      throw new AppError('VALIDATION_ERROR', 400, 'Pass exactly one of doctorId or departmentId');
    }
    const ctx = getTenant(req);
    res.json(
      doctorId
        ? await service.forDoctor(ctx, doctorId, range)
        : await service.forDepartment(ctx, departmentId as string, range),
    );
  };

  const router = Router({ mergeParams: true });
  router.get('/', get);
  return router;
}
