import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import {
  changePlanSchema,
  manualPaymentSchema,
  startCheckoutSchema,
  updateCardSubscriptionSchema,
  updateSubscriptionSchema,
} from '@mediagent/shared';

import { verifyDodoWebhook, WebhookSignatureError, type ProviderEvent } from '@/infra/payments';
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
 *   GET   /               subscription and usage (staff); payments too (admins)
 *   POST  /checkout       admin: start a card subscription { plan } → { checkoutUrl }
 *   POST  /plan           admin: change the subscription's plan { plan } (prorated)
 *   PATCH /subscription   admin: { cancelAtPeriodEnd } — cancel at period end, or undo
 *   POST  /portal         admin: Dodo's customer portal (card, invoices) → { url }
 */
export function createBillingRouter(service: BillingService): Router {
  const overview: RequestHandler = async (req, res) => {
    res.json(await service.overview(getTenant(req)));
  };
  const checkout: RequestHandler = async (req, res) => {
    res
      .status(201)
      .json(await service.startCheckout(getTenant(req), startCheckoutSchema.parse(req.body)));
  };
  const plan: RequestHandler = async (req, res) => {
    res.json(await service.changePlan(getTenant(req), changePlanSchema.parse(req.body)));
  };
  const subscription: RequestHandler = async (req, res) => {
    res.json(
      await service.updateCardSubscription(
        getTenant(req),
        updateCardSubscriptionSchema.parse(req.body),
      ),
    );
  };
  const portal: RequestHandler = async (req, res) => {
    res.json(await service.portal(getTenant(req)));
  };

  const router = Router({ mergeParams: true });
  router.get('/', requireRole(...STAFF_ROLES_ALL), overview);
  router.post('/checkout', requireRole('HOSPITAL_ADMIN'), checkout);
  router.post('/plan', requireRole('HOSPITAL_ADMIN'), plan);
  router.patch('/subscription', requireRole('HOSPITAL_ADMIN'), subscription);
  router.post('/portal', requireRole('HOSPITAL_ADMIN'), portal);
  return router;
}

/**
 * Mounted at /platform behind authenticate + requireSuperAdmin.
 *   GET   /hospitals                      every hospital with its subscription, and totals
 *   GET   /hospitals/:id                  one hospital and its payments
 *   PATCH /hospitals/:id                  change plan, dates, exemption, suspension
 *   POST  /hospitals/:id/payments         record money received outside the card subscription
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

/**
 * Dodo Payments' webhook, mounted at /webhooks/dodo with the raw body (the signature covers its
 * exact bytes). Standard Webhooks: `webhook-id`, `webhook-timestamp`, `webhook-signature`.
 * Answers 2xx once the event is applied (or ignored); 401 on a bad signature; 400 on a payload
 * it cannot read; a 5xx from our side makes Dodo retry. Without a secret it is off (404).
 */
export function createDodoWebhookRouter(deps: {
  service: Pick<BillingService, 'processWebhook'>;
  secret: string | undefined;
  logger: Logger;
}): Router {
  const router = Router();
  router.post('/', async (req, res) => {
    if (!deps.secret) throw new AppError('NOT_FOUND', 404, 'Payments webhook is not configured');
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    let event: ProviderEvent;
    try {
      event = verifyDodoWebhook(
        raw,
        {
          id: req.get('webhook-id'),
          signature: req.get('webhook-signature'),
          timestamp: req.get('webhook-timestamp'),
        },
        deps.secret,
      );
    } catch (error) {
      if (error instanceof WebhookSignatureError) {
        throw new AppError('UNAUTHORIZED', 401, 'Invalid signature');
      }
      // Signed by Dodo but not in the shape we expect: log it, and do not ask for retries.
      deps.logger.error(
        { err: error, webhookId: req.get('webhook-id') },
        'dodo payload unreadable',
      );
      throw new AppError('VALIDATION_ERROR', 400, 'Unreadable payload');
    }
    const { duplicate } = await deps.service.processWebhook(event);
    deps.logger.info({ type: event.type, webhookId: event.id, duplicate }, 'dodo webhook');
    res.status(200).json({ received: true });
  });
  return router;
}
