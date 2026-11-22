import type { RequestHandler } from 'express';
import { z } from 'zod';

import {
  createPatientSchema,
  searchPatientsQuerySchema,
  updatePatientSchema,
} from '@mediagent/shared';

import { getTenant } from '@/middleware/guards';

import type { PatientsService } from './service';

const idParam = z.uuid();

export function createPatientsController(service: PatientsService) {
  return {
    search: (async (req, res) => {
      res.json({
        items: await service.search(getTenant(req), searchPatientsQuerySchema.parse(req.query)),
      });
    }) satisfies RequestHandler,

    get: (async (req, res) => {
      res.json(await service.get(getTenant(req), idParam.parse(req.params.patientId)));
    }) satisfies RequestHandler,

    create: (async (req, res) => {
      res
        .status(201)
        .json(await service.create(getTenant(req), createPatientSchema.parse(req.body)));
    }) satisfies RequestHandler,

    update: (async (req, res) => {
      res.json(
        await service.update(
          getTenant(req),
          idParam.parse(req.params.patientId),
          updatePatientSchema.parse(req.body),
        ),
      );
    }) satisfies RequestHandler,
  };
}
