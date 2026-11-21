import type { RequestHandler } from 'express';

import { hospitalSlugSchema } from '@mediagent/shared';

import { getTenant } from '@/middleware/guards';

import type { HospitalsService } from './service';

export function createHospitalsController(service: HospitalsService) {
  const get: RequestHandler = async (req, res) => {
    res.json(await service.get(getTenant(req)));
  };

  const listMembers: RequestHandler = async (req, res) => {
    res.json({ items: await service.listMembers(getTenant(req)) });
  };

  const getPublic: RequestHandler = async (req, res) => {
    res.json(await service.getPublic(hospitalSlugSchema.parse(req.params.slug)));
  };

  return { get, listMembers, getPublic };
}
