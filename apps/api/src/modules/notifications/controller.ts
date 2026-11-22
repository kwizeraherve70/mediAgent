import type { RequestHandler } from 'express';
import { z } from 'zod';

import { listNotificationsQuerySchema } from '@mediagent/shared';

import { getTenant } from '@/middleware/guards';

import type { NotificationsService } from './service';

const idParam = z.uuid();

export function createNotificationsController(service: NotificationsService) {
  return {
    list: (async (req, res) => {
      res.json({
        items: await service.list(getTenant(req), listNotificationsQuerySchema.parse(req.query)),
      });
    }) satisfies RequestHandler,

    retry: (async (req, res) => {
      res.json(await service.retry(getTenant(req), idParam.parse(req.params.notificationId)));
    }) satisfies RequestHandler,
  };
}
