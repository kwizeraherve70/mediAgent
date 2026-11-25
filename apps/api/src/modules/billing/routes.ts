import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import {
  createPaymentSchema,
  manualPaymentSchema,
  updateSubscriptionSchema,
} from '@mediagent/shared';

import { verifyPaypackSignature } from '@/infra/payments';
import { AppError } from '@/lib/errors';
import type { Logger } from '@/lib/logger';
import { getStaffAuth, getTenant, requireRole, STAFF_ROLES_ALL } from '@/middleware/guards';

import type { BillingService } from './service';

const idSchema = z.uuid();
const idParam = (value: unknown, code: string) => {
  const parsed = idSchema.safeParse(value);
  if (!parsed.success) throw new AppError(code, 404, 'Not found');
  return parsed.data;
};

/**
 * Mounted at /hospitals/:hospitalId/billing.
 *   GET  /                       subscription and usage (staff); payments too (admins)
 *   POST /payments               admin: request a MoMo / Airtel payment { plan, months, phone }
 *   GET  /payments/:paymentId    admin: one payment (asks the provider while pending)
 */
export function createBillingRouter(service: BillingService): Router {
  const overview: RequestHandler = async (req, res) => {
    res.json(await service.overview(getTenant(req)));
  };
  const pay: RequestHandler = async (req, res) => {
    res
      .status(201)
      .json(await service.startPayment(getTenant(req), createPaymentSchema.parse(req.body)));
  };
  const payment: RequestHandler = async (req, res) => {
    res.json(
      await service.getPayment(getTenant(req), idParam(req.params.paymentId, 'PAYMENT_NOT_FOUND')),
    );
  };

  const router = Router({ mergeParams: true });
  router.get('/', requireRole(...STAFF_ROLES_ALL), overview);
  router.post('/payments', requireRole('HOSPITAL_ADMIN'), pay);
  router.get('/payments/:paymentId', requireRole('HOSPITAL_ADMIN'), payment);
  return router;
}

/**
 * Mounted at /platform behind authenticate + requireSuperAdmin.
 *   GET   /hospitals                      every hospital with its subscription, and totals
 *   GET   /hospitals/:id                  one hospital and its payments
 *   PATCH /hospitals/:id                  change plan, dates, exemption, suspension
 *   POST  /hospitals/:id/payments         record money received outside mobile money
 */
export function createPlatformRouter(service: BillingService): Router {
  const hospitalId = (req: Parameters<RequestHandler>[0]) =>
    idParam(req.params.hospitalId, 'HOSPITAL_NOT_FOUND');

  const router = Router();
  router.get('/hospitals', async (_req, res) => {
    res.json(await service.platformOverview());
  });
  router.get('/hospitals/:hospitalId', async (req, res) => {
    res.json(await service.platformHospital(hospitalId(req)));
  });
  router.patch('/hospitals/:hospitalId', async (req, res) => {
    res.json(
      await service.updateSubscription(
        getStaffAuth(req).userId,
        hospitalId(req),
        updateSubscriptionSchema.parse(req.body),
      ),
    );
  });
  router.post('/hospitals/:hospitalId/payments', async (req, res) => {
    res
      .status(201)
      .json(
        await service.recordManualPayment(
          getStaffAuth(req).userId,
          hospitalId(req),
          manualPaymentSchema.parse(req.body),
        ),
      );
  });
  return router;
}

interface PaypackEvent {
  kind?: string;
  data?: { ref?: string; kind?: string; status?: string; provider?: string; fee?: number };
}

/**
 * Paypack's webhook, mounted at /webhooks/paypack (raw body). Paypack first sends a HEAD to check
 * the URL is reachable. Each POST is signed: `X-Paypack-Signature` = base64 HMAC-SHA256 of the
 * raw body with the webhook secret. Without a secret the webhook is off (404) and payments are
 * settled by polling.
 */
export function createPaypackWebhookRouter(deps: {
  service: BillingService;
  secret: string | undefined;
  logger: Logger;
}): Router {
  const router = Router();
  router.head('/', (_req, res) => {
    res.status(deps.secret ? 200 : 404).end();
  });
  router.post('/', async (req, res) => {
    if (!deps.secret) throw new AppError('NOT_FOUND', 404, 'Payments webhook is not configured');
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!verifyPaypackSignature(raw, req.get('x-paypack-signature'), deps.secret)) {
      throw new AppError('UNAUTHORIZED', 401, 'Invalid signature');
    }
    let event: PaypackEvent;
    try {
      event = JSON.parse(raw.toString('utf8')) as PaypackEvent;
    } catch {
      throw new AppError('VALIDATION_ERROR', 400, 'Invalid JSON');
    }
    if (
      event.kind === 'transaction:processed' &&
      event.data?.ref &&
      event.data.kind !== 'CASHOUT'
    ) {
      await deps.service.providerEvent({
        ref: event.data.ref,
        status: event.data.status,
        provider: event.data.provider,
        fee: event.data.fee,
      });
    } else {
      deps.logger.info({ kind: event.kind }, 'paypack event ignored');
    }
    res.status(200).json({ received: true });
  });
  return router;
}
