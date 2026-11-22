import { Router } from 'express';

import type { PrismaClient } from '@mediagent/db';

import type { Mailer, SmsSender } from '@/infra/messaging';
import type { Clock } from '@/lib/clock';
import type { TokenSigner } from '@/lib/jwt';
import type { Logger } from '@/lib/logger';
import type { RateLimiter } from '@/lib/rate-limiter';
import { createAuthenticate } from '@/middleware/authenticate';
import { createTenantMiddleware } from '@/middleware/tenant';
import { createAppointmentsRouter } from '@/modules/appointments/routes';
import { createAppointmentsService } from '@/modules/appointments/service';
import { createAuditRepo } from '@/modules/audit/repo';
import { createAuditLogger } from '@/modules/audit/service';
import { createAuthRepo } from '@/modules/auth/repo';
import { createAuthRouter } from '@/modules/auth/routes';
import { createAvailabilityRouter } from '@/modules/availability/routes';
import { createAvailabilityService } from '@/modules/availability/service';
import { createDepartmentsRepo } from '@/modules/departments/repo';
import { createDepartmentsRouter } from '@/modules/departments/routes';
import { createDepartmentsService } from '@/modules/departments/service';
import { createDoctorsRouter } from '@/modules/doctors/routes';
import { createDoctorsService } from '@/modules/doctors/service';
import { createHealthRouter } from '@/modules/health/routes';
import type { HealthCheck } from '@/modules/health/service';
import { createHospitalsRepo } from '@/modules/hospitals/repo';
import { createHospitalsRouter, createPublicHospitalsRouter } from '@/modules/hospitals/routes';
import { createPatientsRepo } from '@/modules/patients/repo';
import { createPatientsRouter } from '@/modules/patients/routes';
import { createPatientsService } from '@/modules/patients/service';
import { createPublicBookingRepo } from '@/modules/public-booking/repo';
import { createPublicBookingRouter } from '@/modules/public-booking/routes';
import { createPublicBookingService } from '@/modules/public-booking/service';
import { createStaffRouter } from '@/modules/staff/routes';
import { createStaffService } from '@/modules/staff/service';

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

  const staff = createStaffService({
    prisma: deps.prisma,
    audit,
    mailer: deps.mailer,
    clock: deps.clock,
    webUrl: deps.config.webUrl,
  });
  const departments = createDepartmentsService({
    repo: createDepartmentsRepo(deps.prisma),
    audit,
  });
  const doctors = createDoctorsService({ prisma: deps.prisma, staff, audit, clock: deps.clock });
  const hospitalsDeps = { repo: hospitalsRepo, audit, clock: deps.clock };
  const availability = createAvailabilityService({ prisma: deps.prisma, clock: deps.clock });
  const appointments = createAppointmentsService({ prisma: deps.prisma, audit, clock: deps.clock });
  const patients = createPatientsService({ repo: createPatientsRepo(deps.prisma), audit });
  const publicBooking = createPublicBookingService({
    repo: createPublicBookingRepo(deps.prisma),
  });

  // Every tenant-scoped router sits behind authenticate + tenant.
  const tenantRouter = Router({ mergeParams: true });
  tenantRouter.use(authenticate, tenant);
  tenantRouter.use('/staff', createStaffRouter(staff));
  tenantRouter.use('/departments', createDepartmentsRouter(departments));
  tenantRouter.use('/doctors', createDoctorsRouter(doctors));
  tenantRouter.use('/availability', createAvailabilityRouter(availability));
  tenantRouter.use('/appointments', createAppointmentsRouter(appointments));
  tenantRouter.use('/patients', createPatientsRouter(patients));
  tenantRouter.use('/', createHospitalsRouter(hospitalsDeps));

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
  router.use('/public/hospitals', createPublicHospitalsRouter(hospitalsDeps));
  router.use(
    '/public/hospitals/:slug',
    createPublicBookingRouter({
      service: publicBooking,
      availability,
      rateLimiter: deps.rateLimiter,
    }),
  );
  router.use('/hospitals/:hospitalId', tenantRouter);
  return router;
}
