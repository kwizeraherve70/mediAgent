import type { RequestHandler } from 'express';
import { z } from 'zod';

import { inviteStaffSchema, updateStaffSchema } from '@mediagent/shared';

import { getTenant } from '@/middleware/guards';

import type { StaffService } from './service';

const userIdParam = z.uuid();

export function createStaffController(service: StaffService) {
  return {
    list: (async (req, res) => {
      res.json({ items: await service.list(getTenant(req)) });
    }) satisfies RequestHandler,

    invite: (async (req, res) => {
      res.status(201).json(await service.invite(getTenant(req), inviteStaffSchema.parse(req.body)));
    }) satisfies RequestHandler,

    update: (async (req, res) => {
      await service.update(
        getTenant(req),
        userIdParam.parse(req.params.userId),
        updateStaffSchema.parse(req.body),
      );
      res.status(204).end();
    }) satisfies RequestHandler,

    resendInvitation: (async (req, res) => {
      await service.resendInvitation(getTenant(req), userIdParam.parse(req.params.userId));
      res.status(202).json({ status: 'accepted' });
    }) satisfies RequestHandler,
  };
}
