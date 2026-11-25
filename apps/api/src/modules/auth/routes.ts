import { Router, type Request, type RequestHandler } from 'express';

import type { Mailer } from '@/infra/messaging';
import type { Clock } from '@/lib/clock';
import type { TokenSigner } from '@/lib/jwt';
import type { RateLimiter } from '@/lib/rate-limiter';
import { requirePatient, requireStaff } from '@/middleware/guards';
import { rateLimit } from '@/middleware/rate-limit';
import type { AuditLogger } from '@/modules/audit/service';

import { createAuthController } from './controller';
import { createCookieWriter } from './cookies';
import { createPatientAuthService } from './patient.service';
import type { AuthRepo } from './repo';
import { createSessionService } from './session.service';
import { createStaffAuthService } from './staff.service';

export interface AuthModuleDeps {
  repo: AuthRepo;
  audit: AuditLogger;
  signer: TokenSigner;
  rateLimiter: RateLimiter;
  mailer: Mailer;
  clock: Clock;
  authenticate: RequestHandler;
  config: { webUrl: string; secureCookies: boolean; refreshTokenTtlDays: number };
}

const bodyField = (req: Request, field: string): string => {
  const value: unknown = (req.body as Record<string, unknown> | undefined)?.[field];
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
};

/**
 * Staff:   POST /signup (new hospital + its admin, signed in) · POST /login · /refresh · /logout · /password/forgot · /password/reset · /email/verify
 *          POST /invitation/accept (sets the first password and signs in)
 *          GET /me · POST /email/verification (authenticated)
 * Patient: POST /patient/otp · /patient/verify · /patient/refresh · /patient/logout · GET|PATCH /patient/me
 */
export function createAuthRouter(deps: AuthModuleDeps): Router {
  const sessions = createSessionService({
    repo: deps.repo,
    signer: deps.signer,
    audit: deps.audit,
    clock: deps.clock,
    refreshTtlDays: deps.config.refreshTokenTtlDays,
  });
  const controller = createAuthController({
    sessions,
    cookies: createCookieWriter({ secure: deps.config.secureCookies }),
    staff: createStaffAuthService({
      repo: deps.repo,
      sessions,
      audit: deps.audit,
      mailer: deps.mailer,
      clock: deps.clock,
      webUrl: deps.config.webUrl,
    }),
    patients: createPatientAuthService({
      repo: deps.repo,
      sessions,
      audit: deps.audit,
      mailer: deps.mailer,
      clock: deps.clock,
    }),
  });

  const limit = (
    name: string,
    max: number,
    windowSeconds: number,
    key?: (req: Request) => string,
  ) => rateLimit(deps.rateLimiter, { name, limit: max, windowSeconds, ...(key && { key }) });
  const ip = (req: Request) => req.ip ?? 'unknown';
  const emailKey = (req: Request) => `${bodyField(req, 'hospitalSlug')}:${bodyField(req, 'email')}`;

  const router = Router();

  // ---------- staff ----------
  router.post(
    '/login',
    limit('login:ip', 50, 15 * 60),
    limit('login:account', 10, 15 * 60, (req) => `${ip(req)}:${bodyField(req, 'email')}`),
    controller.login,
  );
  // Self-serve hospital sign-up: few per address, since each creates a workspace.
  router.post(
    '/signup',
    limit('signup:ip', 5, 60 * 60),
    limit('signup:email', 3, 24 * 60 * 60, (req) => bodyField(req, 'email')),
    controller.signup,
  );
  router.post('/refresh', limit('refresh', 60, 15 * 60), controller.refresh);
  router.post('/logout', controller.logout);
  router.get('/me', deps.authenticate, requireStaff, controller.me);
  router.post(
    '/password/forgot',
    limit('forgot', 5, 60 * 60, (req) => `${ip(req)}:${bodyField(req, 'email')}`),
    controller.forgotPassword,
  );
  router.post('/password/reset', limit('reset', 10, 15 * 60), controller.resetPassword);
  router.post('/invitation/accept', limit('invitation', 10, 15 * 60), controller.acceptInvitation);
  router.post(
    '/email/verification',
    deps.authenticate,
    requireStaff,
    limit('verify-send', 5, 60 * 60),
    controller.sendEmailVerification,
  );
  router.post('/email/verify', limit('verify', 20, 15 * 60), controller.verifyEmail);

  // ---------- patient ----------
  router.post(
    '/patient/otp',
    limit('otp:ip', 20, 60 * 60),
    limit('otp:email', 3, 10 * 60, emailKey),
    controller.requestPatientOtp,
  );
  router.post(
    '/patient/verify',
    limit('otp-verify:email', 10, 10 * 60, emailKey),
    controller.verifyPatientOtp,
  );
  router.post('/patient/refresh', limit('refresh', 60, 15 * 60), controller.refreshPatient);
  router.post('/patient/logout', controller.logoutPatient);
  router.get('/patient/me', deps.authenticate, requirePatient, controller.patientMe);
  router.patch('/patient/me', deps.authenticate, requirePatient, controller.updatePatientMe);

  return router;
}
