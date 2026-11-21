import { Router } from 'express';

import { createHealthController } from './controller';
import { createHealthService, type HealthCheck } from './service';

export interface HealthModuleDeps {
  checks: Record<string, HealthCheck>;
}

/** GET /health/live — process is up. GET /health/ready — dependencies reachable. */
export function createHealthRouter(deps: HealthModuleDeps): Router {
  const controller = createHealthController(createHealthService(deps.checks));
  const router = Router();
  router.get('/live', controller.live);
  router.get('/ready', controller.ready);
  return router;
}
