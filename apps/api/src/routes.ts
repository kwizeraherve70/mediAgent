import { Router } from 'express';

import type { PrismaClient } from '@mediagent/db';

import type { Agent } from '@/agent/graph';
import { createVoiceChannel, type VoiceConfig } from '@/channels/voice';
import { createWebChatRouter } from '@/channels/web';
import {
  createWhatsAppChannel,
  createWhatsAppOutbound,
  type WhatsAppChannel,
  type WhatsAppLookups,
} from '@/channels/whatsapp';
import type { Mailer } from '@/infra/messaging';
import { createFakePaymentGateway, type PaymentGateway } from '@/infra/payments';
import type { WhatsAppSender } from '@/infra/whatsapp';
import type { Clock } from '@/lib/clock';
import type { TokenSigner } from '@/lib/jwt';
import type { Logger } from '@/lib/logger';
import type { RateLimiter } from '@/lib/rate-limiter';
import { createAuthenticate } from '@/middleware/authenticate';
import { requireSuperAdmin } from '@/middleware/guards';
import { rateLimit } from '@/middleware/rate-limit';
import { createTenantMiddleware } from '@/middleware/tenant';
import { createAppointmentsRouter } from '@/modules/appointments/routes';
import { createAppointmentsService } from '@/modules/appointments/service';
import { createAuditRepo } from '@/modules/audit/repo';
import { createAuditLogger } from '@/modules/audit/service';
import { createAuthRepo } from '@/modules/auth/repo';
import { createAuthRouter } from '@/modules/auth/routes';
import { createAvailabilityRouter } from '@/modules/availability/routes';
import { createAvailabilityService } from '@/modules/availability/service';
import {
  createBillingRouter,
  createPaypackWebhookRouter,
  createPlatformRouter,
} from '@/modules/billing/routes';
import { createBillingService } from '@/modules/billing/service';
import {
  createLocalConversationEvents,
  type ConversationEvents,
} from '@/modules/conversations/events';
import { createConversationsRouter } from '@/modules/conversations/routes';
import { createConversationsService } from '@/modules/conversations/service';
import { createDepartmentsRepo } from '@/modules/departments/repo';
import { createDepartmentsRouter } from '@/modules/departments/routes';
import { createDepartmentsService } from '@/modules/departments/service';
import { createDoctorsRouter } from '@/modules/doctors/routes';
import { createDoctorsService } from '@/modules/doctors/service';
import { createHealthRouter } from '@/modules/health/routes';
import type { HealthCheck } from '@/modules/health/service';
import { createHospitalsRepo } from '@/modules/hospitals/repo';
import { createHospitalsRouter, createPublicHospitalsRouter } from '@/modules/hospitals/routes';
import type { NotificationQueue, OutboxSignal } from '@/modules/notifications/queue';
import { createNotificationsRepo } from '@/modules/notifications/repo';
import { createNotificationsRouter } from '@/modules/notifications/routes';
import { createNotificationsService } from '@/modules/notifications/service';
import { hasCurrentConsent } from '@/modules/patients/consent';
import { createPatientsRepo } from '@/modules/patients/repo';
import { createPatientRightsService } from '@/modules/patients/rights';
import { createPatientsRouter } from '@/modules/patients/routes';
import { createPatientsService } from '@/modules/patients/service';
import { createPublicBookingRepo } from '@/modules/public-booking/repo';
import { createPublicBookingRouter } from '@/modules/public-booking/routes';
import { createPublicBookingService } from '@/modules/public-booking/service';
import { createReportsRouter } from '@/modules/reports/routes';
import { createReportsService } from '@/modules/reports/service';
import { createStaffRouter } from '@/modules/staff/routes';
import { createStaffService } from '@/modules/staff/service';
import { createWhatsAppStatusesRepo } from '@/modules/whatsapp-statuses/repo';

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
  mailer: Mailer;
  clock: Clock;
  config: ApiConfig;
  healthChecks: Record<string, HealthCheck>;
  /** Delivery queue (BullMQ) — used by the notification log's retry. */
  notificationQueue: NotificationQueue;
  /** Wakes the outbox relay after a booking change commits. */
  signalOutbox: OutboxSignal;
  /** The booking assistant, or null when no Groq key is configured (chat answers 503). */
  agent: Agent | null;
  /**
   * Live conversation changes (patient chat, reception inbox). Pass the same bus the agent's
   * services publish to; defaults to one inside this process.
   */
  conversationEvents?: ConversationEvents;
  /** How long a live stream stays open before the client reconnects (tests shorten it). */
  liveStreamMaxMs?: number;
  /**
   * The WhatsApp channel. Without it the webhook answers 404 and staff lines are not sent to
   * WhatsApp. `register` receives the channel so the composition root can run its sweep.
   */
  /** Overrides of the request limits (tests use small ones). */
  limits?: Partial<Record<keyof typeof API_LIMITS, { limit: number; windowSeconds: number }>>;
  /** The phone channel (Vapi). Without it the voice endpoints answer 404. */
  voice?: VoiceConfig;
  /**
   * Subscription payments (Phase 12): Paypack, or the fake gateway. Without a webhook secret the
   * Paypack webhook answers 404 and payments settle by polling. Default: a fake that never settles.
   */
  payments?: { gateway: PaymentGateway; webhookSecret?: string | undefined };
  whatsapp?: {
    sender: WhatsAppSender;
    appSecret?: string | undefined;
    verifyToken?: string | undefined;
    register?: (channel: WhatsAppChannel) => void;
  };
}

/**
 * Request limits (Phase 11). Generous for normal use — a clinic's staff may share one IP — and
 * there to stop floods and scripted abuse. Login, codes, booking and chat keep their own,
 * stricter limits.
 */
export const API_LIMITS = {
  /** Every request but health checks, per client IP. */
  perIp: { limit: 1500, windowSeconds: 300 },
  /** Every signed-in request, per account (staff member or patient). */
  perAccount: { limit: 900, windowSeconds: 300 },
  /** Provider webhooks (WhatsApp, Vapi), per sender IP: batches and retries arrive in bursts. */
  webhooks: { limit: 1200, windowSeconds: 60 },
} as const;

/** Wires repositories, shared middleware, and every feature module under /api/v1. */
export function createApiRouter(deps: ApiRouterDeps): Router {
  const limits = { ...API_LIMITS, ...deps.limits };
  const authRepo = createAuthRepo(deps.prisma);
  const hospitalsRepo = createHospitalsRepo(deps.prisma);
  const audit = createAuditLogger(createAuditRepo(deps.prisma), deps.logger);

  const authenticate = createAuthenticate(deps.signer);
  const tenant = createTenantMiddleware(authRepo.findActiveMembershipRole);
  const billing = createBillingService({
    prisma: deps.prisma,
    gateway: deps.payments?.gateway ?? createFakePaymentGateway({ settleAfterMs: null }),
    audit,
    mailer: deps.mailer,
    clock: deps.clock,
    logger: deps.logger,
    webUrl: deps.config.webUrl,
  });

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
  const doctors = createDoctorsService({
    prisma: deps.prisma,
    staff,
    audit,
    clock: deps.clock,
    assertDoctorPlace: billing.assertDoctorPlace,
  });
  const hospitalsDeps = {
    repo: hospitalsRepo,
    audit,
    clock: deps.clock,
    assertChannel: billing.assertChannel,
  };
  const availability = createAvailabilityService({ prisma: deps.prisma, clock: deps.clock });
  const appointments = createAppointmentsService({
    prisma: deps.prisma,
    audit,
    clock: deps.clock,
    signalOutbox: deps.signalOutbox,
    assertOnlineBooking: billing.assertOnlineBooking,
  });
  const notifications = createNotificationsService({
    repo: createNotificationsRepo(deps.prisma),
    queue: deps.notificationQueue,
    audit,
    clock: deps.clock,
    logger: deps.logger,
  });
  const patientsRepo = createPatientsRepo(deps.prisma);
  const patients = createPatientsService({ repo: patientsRepo, audit });
  const publicBooking = createPublicBookingService({
    repo: createPublicBookingRepo(deps.prisma),
  });
  const conversationEvents = deps.conversationEvents ?? createLocalConversationEvents();
  const notificationsRepo = createNotificationsRepo(deps.prisma);
  const whatsappStatuses = createWhatsAppStatusesRepo(deps.prisma);
  const whatsappLookups: WhatsAppLookups = {
    hospitalByNumber: (id) => hospitalsRepo.findByWhatsAppNumber(id),
    hospitalById: (id) => hospitalsRepo.findById(id),
    resolveSender: (hospitalId, phone, options) =>
      patients.resolveWhatsAppSender(hospitalId, phone, options),
    patientName: async (hospitalId, patientId) =>
      (await patientsRepo.findById(hospitalId, patientId))?.fullName ?? null,
    hasConsent: async (hospitalId, patientId) => {
      const patient = await patientsRepo.findById(hospitalId, patientId);
      return patient ? hasCurrentConsent(patient) : false;
    },
    recordConsent: async (hospitalId, patientId) => {
      await patientsRepo.recordConsent({
        hospitalId,
        patientId,
        channel: 'WHATSAPP',
        at: deps.clock(),
      });
    },
    privacyUrl: (locale) => `${deps.config.webUrl.replace(/\/+$/, '')}/${locale}/privacy`,
    notificationFailed: async (externalId, error) =>
      (await notificationsRepo.failByProviderMessageId(externalId, error)) > 0,
    saveFailedStatus: async (externalId, error) => {
      await whatsappStatuses.saveFailed(externalId, error, deps.clock());
    },
    pruneFailedStatuses: async (olderThan) => {
      await whatsappStatuses.prune(olderThan);
    },
  };
  const conversations = createConversationsService({
    prisma: deps.prisma,
    clock: deps.clock,
    events: conversationEvents,
    audit,
    logger: deps.logger,
    ...(deps.whatsapp && {
      outbound: createWhatsAppOutbound({
        sender: deps.whatsapp.sender,
        lookups: whatsappLookups,
        clock: deps.clock,
      }),
    }),
  });

  // Every tenant-scoped router sits behind authenticate + tenant.
  const tenantRouter = Router({ mergeParams: true });
  tenantRouter.use(
    authenticate,
    rateLimit(deps.rateLimiter, {
      name: 'account',
      ...limits.perAccount,
      key: (req) =>
        req.auth?.type === 'staff' ? `u:${req.auth.userId}` : `p:${req.auth?.patientId ?? '-'}`,
    }),
    tenant,
  );
  tenantRouter.use('/staff', createStaffRouter(staff));
  tenantRouter.use('/departments', createDepartmentsRouter(departments));
  tenantRouter.use('/doctors', createDoctorsRouter(doctors));
  tenantRouter.use('/availability', createAvailabilityRouter(availability));
  tenantRouter.use('/appointments', createAppointmentsRouter(appointments));
  tenantRouter.use(
    '/patients',
    createPatientsRouter(
      patients,
      createPatientRightsService({ prisma: deps.prisma, audit, clock: deps.clock }),
    ),
  );
  tenantRouter.use('/notifications', createNotificationsRouter(notifications));
  tenantRouter.use(
    '/reports',
    createReportsRouter(createReportsService({ prisma: deps.prisma, clock: deps.clock })),
  );
  tenantRouter.use(
    '/conversations',
    createConversationsRouter({
      service: conversations,
      events: conversationEvents,
      logger: deps.logger,
      streamMaxMs: deps.liveStreamMaxMs,
    }),
  );
  tenantRouter.use('/billing', createBillingRouter(billing));
  tenantRouter.use('/', createHospitalsRouter(hospitalsDeps));

  const router = Router();
  router.use('/health', createHealthRouter({ checks: deps.healthChecks }));
  router.use('/webhooks', rateLimit(deps.rateLimiter, { name: 'webhooks', ...limits.webhooks }));
  router.use((req, res, next) =>
    req.path.startsWith('/webhooks/')
      ? next()
      : rateLimit(deps.rateLimiter, { name: 'ip', ...limits.perIp })(req, res, next),
  );
  router.use(
    '/auth',
    createAuthRouter({
      repo: authRepo,
      audit,
      signer: deps.signer,
      rateLimiter: deps.rateLimiter,
      mailer: deps.mailer,
      clock: deps.clock,
      authenticate,
      config: deps.config,
    }),
  );
  router.use(
    '/platform',
    authenticate,
    rateLimit(deps.rateLimiter, {
      name: 'account',
      ...limits.perAccount,
      key: (req) => (req.auth?.type === 'staff' ? `u:${req.auth.userId}` : 'p:-'),
    }),
    requireSuperAdmin,
    createPlatformRouter(billing),
  );
  router.use(
    '/webhooks/paypack',
    createPaypackWebhookRouter({
      service: billing,
      secret: deps.payments?.webhookSecret,
      logger: deps.logger,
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
  router.use(
    '/public/hospitals/:slug/chat',
    createWebChatRouter({
      agent: deps.agent,
      directory: publicBooking,
      conversations,
      events: conversationEvents,
      streamMaxMs: deps.liveStreamMaxMs,
      signer: deps.signer,
      rateLimiter: deps.rateLimiter,
      logger: deps.logger,
      access: billing.access,
    }),
  );
  if (deps.whatsapp) {
    const whatsapp = createWhatsAppChannel({
      agent: deps.agent,
      conversations,
      lookups: whatsappLookups,
      sender: deps.whatsapp.sender,
      logger: deps.logger,
      clock: deps.clock,
      appSecret: deps.whatsapp.appSecret,
      verifyToken: deps.whatsapp.verifyToken,
      access: billing.access,
    });
    router.use('/webhooks/whatsapp', whatsapp.router);
    deps.whatsapp.register?.(whatsapp);
  }
  if (deps.voice) {
    const voice = createVoiceChannel({
      agent: deps.agent,
      conversations,
      lookups: {
        hospitalByVapiNumber: (id) => hospitalsRepo.findByVapiNumber(id),
        hospitalById: (id) => hospitalsRepo.findById(id),
        patientsByPhone: (hospitalId, phone) => patientsRepo.findByPhone(hospitalId, phone),
        patientName: async (hospitalId, patientId) =>
          (await patientsRepo.findById(hospitalId, patientId))?.fullName ?? null,
        recordConsent: async (hospitalId, patientId) => {
          await patientsRepo.recordConsent({
            hospitalId,
            patientId,
            channel: 'VOICE',
            at: deps.clock(),
          });
        },
      },
      config: deps.voice,
      logger: deps.logger,
      clock: deps.clock,
      access: billing.access,
    });
    router.use('/webhooks/vapi', voice.webhooks);
    router.use('/voice/llm', voice.llm);
  }
  router.use('/hospitals/:hospitalId', tenantRouter);
  return router;
}
