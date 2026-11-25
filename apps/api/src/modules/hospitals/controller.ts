import type { RequestHandler } from 'express';
import { z } from 'zod';

import {
  bookingPolicySchema,
  createHolidaySchema,
  hospitalSlugSchema,
  operatingHoursSchema,
  updateHospitalSchema,
} from '@mediagent/shared';

import { getTenant } from '@/middleware/guards';

import type { HospitalsService } from './service';

const idParam = z.uuid();

export function createHospitalsController(service: HospitalsService) {
  return {
    get: (async (req, res) => {
      res.json(await service.get(getTenant(req)));
    }) satisfies RequestHandler,

    update: (async (req, res) => {
      res.json(await service.update(getTenant(req), updateHospitalSchema.parse(req.body)));
    }) satisfies RequestHandler,

    onboarding: (async (req, res) => {
      res.json(await service.onboarding(getTenant(req)));
    }) satisfies RequestHandler,

    goLive: (async (req, res) => {
      res.json(await service.goLive(getTenant(req)));
    }) satisfies RequestHandler,

    getPublic: (async (req, res) => {
      res.json(await service.getPublic(hospitalSlugSchema.parse(req.params.slug)));
    }) satisfies RequestHandler,

    getOperatingHours: (async (req, res) => {
      res.json(await service.getOperatingHours(getTenant(req)));
    }) satisfies RequestHandler,

    replaceOperatingHours: (async (req, res) => {
      res.json(
        await service.replaceOperatingHours(getTenant(req), operatingHoursSchema.parse(req.body)),
      );
    }) satisfies RequestHandler,

    listHolidays: (async (req, res) => {
      res.json({ items: await service.listHolidays(getTenant(req)) });
    }) satisfies RequestHandler,

    createHoliday: (async (req, res) => {
      res
        .status(201)
        .json(await service.createHoliday(getTenant(req), createHolidaySchema.parse(req.body)));
    }) satisfies RequestHandler,

    deleteHoliday: (async (req, res) => {
      await service.deleteHoliday(getTenant(req), idParam.parse(req.params.holidayId));
      res.status(204).end();
    }) satisfies RequestHandler,

    getBookingPolicy: (async (req, res) => {
      res.json(await service.getBookingPolicy(getTenant(req)));
    }) satisfies RequestHandler,

    updateBookingPolicy: (async (req, res) => {
      res.json(
        await service.updateBookingPolicy(getTenant(req), bookingPolicySchema.parse(req.body)),
      );
    }) satisfies RequestHandler,
  };
}
