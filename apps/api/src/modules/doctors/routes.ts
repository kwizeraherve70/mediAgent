import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import {
  createDoctorSchema,
  createTimeBlockSchema,
  updateDoctorSchema,
  weeklyScheduleSchema,
} from '@mediagent/shared';

import { getTenant, requireRole, STAFF_ROLES_ALL } from '@/middleware/guards';

import type { DoctorsService } from './service';

const uuid = z.uuid();

/**
 * Mounted at /hospitals/:hospitalId/doctors. All routes are staff-only; finer rules live in the service.
 *   GET    /                              list (?departmentId=)
 *   GET    /me                            the caller's own doctor profile
 *   POST   /                              admin — creates the profile, inviting the person if new
 *   GET    /:doctorId                     PATCH admin
 *   GET    /:doctorId/schedule            PUT  admin or the doctor themself
 *   GET    /:doctorId/time-blocks         POST / DELETE /:blockId  admin, receptionist, or the doctor themself
 */
export function createDoctorsRouter(service: DoctorsService): Router {
  const doctorId = (req: Parameters<RequestHandler>[0]) => uuid.parse(req.params.doctorId);

  const handlers = {
    list: (async (req, res) => {
      const departmentId =
        typeof req.query.departmentId === 'string' ? uuid.parse(req.query.departmentId) : undefined;
      res.json({ items: await service.list(getTenant(req), { departmentId }) });
    }) satisfies RequestHandler,
    mine: (async (req, res) => {
      res.json(await service.getMine(getTenant(req)));
    }) satisfies RequestHandler,
    create: (async (req, res) => {
      res
        .status(201)
        .json(await service.create(getTenant(req), createDoctorSchema.parse(req.body)));
    }) satisfies RequestHandler,
    get: (async (req, res) => {
      res.json(await service.get(getTenant(req), doctorId(req)));
    }) satisfies RequestHandler,
    update: (async (req, res) => {
      res.json(
        await service.update(getTenant(req), doctorId(req), updateDoctorSchema.parse(req.body)),
      );
    }) satisfies RequestHandler,
    getSchedule: (async (req, res) => {
      res.json(await service.getSchedule(getTenant(req), doctorId(req)));
    }) satisfies RequestHandler,
    replaceSchedule: (async (req, res) => {
      res.json(
        await service.replaceSchedule(
          getTenant(req),
          doctorId(req),
          weeklyScheduleSchema.parse(req.body),
        ),
      );
    }) satisfies RequestHandler,
    listTimeBlocks: (async (req, res) => {
      res.json({ items: await service.listTimeBlocks(getTenant(req), doctorId(req)) });
    }) satisfies RequestHandler,
    createTimeBlock: (async (req, res) => {
      res
        .status(201)
        .json(
          await service.createTimeBlock(
            getTenant(req),
            doctorId(req),
            createTimeBlockSchema.parse(req.body),
          ),
        );
    }) satisfies RequestHandler,
    deleteTimeBlock: (async (req, res) => {
      await service.deleteTimeBlock(getTenant(req), doctorId(req), uuid.parse(req.params.blockId));
      res.status(204).end();
    }) satisfies RequestHandler,
  };

  const router = Router({ mergeParams: true });
  router.use(requireRole(...STAFF_ROLES_ALL));
  router.get('/', handlers.list);
  router.get('/me', handlers.mine);
  router.post('/', requireRole('HOSPITAL_ADMIN'), handlers.create);
  router.get('/:doctorId', handlers.get);
  router.patch('/:doctorId', requireRole('HOSPITAL_ADMIN'), handlers.update);
  router.get('/:doctorId/schedule', handlers.getSchedule);
  router.put('/:doctorId/schedule', handlers.replaceSchedule);
  router.get('/:doctorId/time-blocks', handlers.listTimeBlocks);
  router.post('/:doctorId/time-blocks', handlers.createTimeBlock);
  router.delete('/:doctorId/time-blocks/:blockId', handlers.deleteTimeBlock);
  return router;
}
