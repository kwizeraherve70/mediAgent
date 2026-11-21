import type { RequestHandler } from 'express';

import type { HealthService } from './service';

export function createHealthController(service: HealthService) {
  const live: RequestHandler = (_req, res) => {
    res.json(service.live());
  };

  const ready: RequestHandler = async (_req, res) => {
    const result = await service.ready();
    res.status(result.status === 'ok' ? 200 : 503).json(result);
  };

  return { live, ready };
}
