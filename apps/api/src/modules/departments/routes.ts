import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { createDepartmentSchema, updateDepartmentSchema } from '@mediagent/shared';

import { getTenant, requireRole, STAFF_ROLES_ALL } from '@/middleware/guards';

import type { DepartmentsService } from './service';

const idParam = z.uuid();

/**
 * Mounted at /hospitals/:hospitalId/departments.
 *   GET   /         staff (?includeInactive=true for admins' management view)
 *   POST  /         admin
 *   PATCH /:id      admin (deactivate with { isActive: false })
 */
export function createDepartmentsRouter(service: DepartmentsService): Router {
  const list: RequestHandler = async (req, res) => {
    const includeInactive = req.query.includeInactive === 'true';
    res.json({ items: await service.list(getTenant(req), { includeInactive }) });
  };
  const create: RequestHandler = async (req, res) => {
    res
      .status(201)
      .json(await service.create(getTenant(req), createDepartmentSchema.parse(req.body)));
  };
  const update: RequestHandler = async (req, res) => {
    res.json(
      await service.update(
        getTenant(req),
        idParam.parse(req.params.departmentId),
        updateDepartmentSchema.parse(req.body),
      ),
    );
  };

  const router = Router({ mergeParams: true });
  router.get('/', requireRole(...STAFF_ROLES_ALL), list);
  router.post('/', requireRole('HOSPITAL_ADMIN'), create);
  router.patch('/:departmentId', requireRole('HOSPITAL_ADMIN'), update);
  return router;
}
