import { Router } from 'express';

import type { PrismaClient } from '@mediagent/db';

import type { Mailer, SmsSender } from '@/infra/messaging';
import type { Clock } from '@/lib/clock';
import type { TokenSigner } from '@/lib/jwt';
import type { Logger } from '@/lib/logger';
import type { RateLimiter } from '@/lib/rate-limiter';
import { createAuthenticate } from '@/middleware/authenticate';
import { createTenantMiddleware } from '@/middleware/tenant';
import { createAuditRepo } from '@/modules/audit/repo';
import { createAuditLogger } from '@/modules/audit/service';
import { createAuthRepo } from '@/modules/auth/repo';
import { createAuthRouter } from '@/modules/auth/routes';
import { createHealthRouter } from '@/modules/health/routes';
import type { HealthCheck } from '@/modules/health/service';
import { createHospitalsRepo } from '@/modules/hospitals/repo';
import { createHospitalsRouter, createPublicHospitalsRouter } from '@/modules/hospitals/routes';

export interface ApiConfig {
  webUrl: string;
  secureCookies: boolean;
  refreshTokenTtlDays: number;
}

export interface ApiRouterDeps {
  logger: Logger;
  prisma: PrismaClient;
  signer: TokenSigner;
  rateLimiter: RateLimiter;
  sms: SmsSender;
  mailer: Mailer;
  clock: Clock;
  config: ApiConfig;
  healthChecks: Record<string, HealthCheck>;
}

/** Wires repositories, shared middleware, and every feature module under /api/v1. */
export function createApiRouter(deps: ApiRouterDeps): Router {
  const authRepo = createAuthRepo(deps.prisma);
  const hospitalsRepo = createHospitalsRepo(deps.prisma);
  const audit = createAuditLogger(createAuditRepo(deps.prisma), deps.logger);

  const authenticate = createAuthenticate(deps.signer);
  const tenant = createTenantMiddleware(authRepo.findActiveMembershipRole);

  const router = Router();
  router.use('/health', createHealthRouter({ checks: deps.healthChecks }));
  router.use(
    '/auth',
    createAuthRouter({
      repo: authRepo,
      audit,
      signer: deps.signer,
      rateLimiter: deps.rateLimiter,
      sms: deps.sms,
      mailer: deps.mailer,
      clock: deps.clock,
      authenticate,
      config: deps.config,
    }),
  );
  router.use('/public/hospitals', createPublicHospitalsRouter({ repo: hospitalsRepo }));
  router.use(
    '/hospitals/:hospitalId',
    authenticate,
    tenant,
    createHospitalsRouter({ repo: hospitalsRepo }),
  );
  return router;
}
