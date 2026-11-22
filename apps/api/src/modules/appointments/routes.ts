import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';

import {
  cancelAppointmentSchema,
  createHoldSchema,
  listAppointmentsQuerySchema,
  rescheduleSchema,
  updateAppointmentStatusSchema,
} from '@mediagent/shared';

import { getTenant, requireRole, STAFF_ROLES_ALL } from '@/middleware/guards';

import type { AppointmentsService } from './service';

const uuid = z.uuid();
const idempotencyKeySchema = z.string().trim().min(8).max(100).optional();
const idempotencyKey = (req: Request) => idempotencyKeySchema.parse(req.get('Idempotency-Key'));

/**
 * Mounted at /hospitals/:hospitalId/appointments. Staff and the hospital's patients unless noted.
 *   GET    /                    list (patients: own; doctors: own; others: all, filterable)
 *   POST   /holds               hold a slot for a few minutes        (Idempotency-Key supported)
 *   GET    /:id
 *   POST   /:id/confirm         hold → CONFIRMED, or PENDING when the doctor approves bookings
 *   DELETE /:id/hold            release a hold
 *   POST   /:id/cancel          patients respect the cancellation cutoff
 *   POST   /:id/reschedule      atomic move                           (Idempotency-Key supported)
 *   PATCH  /:id/status          staff: approve / reject / COMPLETED / NO_SHOW
 */
export function createAppointmentsRouter(service: AppointmentsService): Router {
  const id = (req: Request) => uuid.parse(req.params.appointmentId);

  const h = {
    list: (async (req, res) => {
      res.json({
        items: await service.list(getTenant(req), listAppointmentsQuerySchema.parse(req.query)),
      });
    }) satisfies RequestHandler,
    hold: (async (req, res) => {
      const { appointment, replayed } = await service.createHold(
        getTenant(req),
        createHoldSchema.parse(req.body),
        idempotencyKey(req),
      );
      res.status(replayed ? 200 : 201).json(appointment);
    }) satisfies RequestHandler,
    get: (async (req, res) => {
      res.json(await service.get(getTenant(req), id(req)));
    }) satisfies RequestHandler,
    confirm: (async (req, res) => {
      res.json(await service.confirm(getTenant(req), id(req)));
    }) satisfies RequestHandler,
    release: (async (req, res) => {
      await service.releaseHold(getTenant(req), id(req));
      res.status(204).end();
    }) satisfies RequestHandler,
    cancel: (async (req, res) => {
      const { reason } = cancelAppointmentSchema.parse(req.body ?? {});
      res.json(await service.cancel(getTenant(req), id(req), reason));
    }) satisfies RequestHandler,
    reschedule: (async (req, res) => {
      res.json(
        await service.reschedule(
          getTenant(req),
          id(req),
          rescheduleSchema.parse(req.body),
          idempotencyKey(req),
        ),
      );
    }) satisfies RequestHandler,
    status: (async (req, res) => {
      res.json(
        await service.updateStatus(
          getTenant(req),
          id(req),
          updateAppointmentStatusSchema.parse(req.body),
        ),
      );
    }) satisfies RequestHandler,
  };

  const router = Router({ mergeParams: true });
  router.get('/', h.list);
  router.post('/holds', h.hold);
  router.get('/:appointmentId', h.get);
  router.post('/:appointmentId/confirm', h.confirm);
  router.delete('/:appointmentId/hold', h.release);
  router.post('/:appointmentId/cancel', h.cancel);
  router.post('/:appointmentId/reschedule', h.reschedule);
  router.patch('/:appointmentId/status', requireRole(...STAFF_ROLES_ALL), h.status);
  return router;
}
