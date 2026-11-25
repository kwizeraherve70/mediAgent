import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import type { Env } from '@/config/env';
import type { Logger } from '@/lib/logger';

/**
 * Mobile-money collection (MTN MoMo, Airtel Money) through Paypack, the Rwandan aggregator
 * (docs.paypack.rw, read 2026-11-25). The flow: we ask Paypack to "cash in" an
 * amount from a phone number; the payer approves the prompt on their phone; Paypack reports the
 * result with a signed `transaction:processed` webhook, and `find` can be polled.
 */
export type GatewayStatus = 'pending' | 'successful' | 'failed';

export interface CashinResult {
  ref: string;
  status: GatewayStatus;
}

export interface TransactionResult {
  ref: string;
  status: GatewayStatus;
  /** mtn / airtel, when known. */
  provider: string | null;
  fee: number | null;
}

export interface PaymentGateway {
  readonly name: 'paypack' | 'fake';
  /** `phone` is local (07XXXXXXXX); `idempotencyKey` at most 32 characters. */
  cashin(input: { amount: number; phone: string; idempotencyKey: string }): Promise<CashinResult>;
  /** Null when the provider does not know the ref (yet). */
  find(ref: string): Promise<TransactionResult | null>;
}

/** Paypack's status words, normalised ("success" appears once in their docs). */
export function normaliseStatus(status: unknown): GatewayStatus {
  if (status === 'successful' || status === 'success') return 'successful';
  if (status === 'failed') return 'failed';
  return 'pending';
}

/**
 * Checks `X-Paypack-Signature`: base64 HMAC-SHA256 of the raw body with the webhook secret.
 * (The Node.js example in Paypack's docs accepts any non-HEAD request; this does not.)
 */
export function verifyPaypackSignature(
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
) {
  if (!signature) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  let given: Buffer;
  try {
    given = Buffer.from(signature, 'base64');
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const PAYPACK_API = 'https://payments.paypack.rw/api';

export function createPaypackGateway(config: {
  clientId: string;
  clientSecret: string;
  /** Must match the webhook's mode on the Paypack dashboard. */
  webhookMode: 'development' | 'production';
  baseUrl?: string;
  fetch?: typeof fetch;
  logger: Logger;
}): PaymentGateway {
  const base = (config.baseUrl ?? PAYPACK_API).replace(/\/+$/, '');
  const doFetch = config.fetch ?? fetch;
  let token: { access: string; refresh: string; expiresAt: number } | null = null;

  async function call<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<{ status: number; body: T }> {
    const res = await doFetch(`${base}${path}`, {
      ...init,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...init.headers },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { message: text.slice(0, 200) };
    }
    return { status: res.status, body: body as T };
  }

  type Tokens = { access?: string; refresh?: string };
  const remember = (t: Tokens) => {
    if (!t.access || !t.refresh) throw new Error('Paypack did not return tokens');
    // Access tokens last about 15 minutes; renew a little early. (`expires` is undocumented.)
    token = { access: t.access, refresh: t.refresh, expiresAt: Date.now() + 12 * 60_000 };
    return token.access;
  };

  async function authorize(): Promise<string> {
    const res = await call<Tokens>('/auth/agents/authorize', {
      method: 'POST',
      body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret }),
    });
    if (res.status >= 400) throw new Error(`Paypack sign-in failed (${res.status})`);
    return remember(res.body);
  }

  async function accessToken(): Promise<string> {
    if (token && Date.now() < token.expiresAt) return token.access;
    if (token) {
      const refreshed = await call<Tokens>(
        `/auth/agents/refresh/${encodeURIComponent(token.refresh)}`,
      ).catch(() => null);
      if (refreshed && refreshed.status < 400) return remember(refreshed.body);
    }
    return authorize();
  }

  /** One retry with a fresh sign-in when the token was refused. */
  async function authed<T>(path: string, init: RequestInit = {}) {
    const run = async () =>
      call<T>(path, {
        ...init,
        headers: { Authorization: `Bearer ${await accessToken()}`, ...init.headers },
      });
    let res = await run();
    if (res.status === 401) {
      token = null;
      res = await run();
    }
    return res;
  }

  return {
    name: 'paypack',

    async cashin({ amount, phone, idempotencyKey }) {
      const res = await authed<{ ref?: string; status?: string; message?: string }>(
        '/transactions/cashin',
        {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey, 'X-Webhook-Mode': config.webhookMode },
          body: JSON.stringify({ amount, number: phone }),
        },
      );
      if (res.status >= 400 || !res.body?.ref) {
        config.logger.warn(
          { status: res.status, message: res.body?.message },
          'paypack cashin refused',
        );
        throw new Error(res.body?.message ?? `Paypack refused the request (${res.status})`);
      }
      return { ref: res.body.ref, status: normaliseStatus(res.body.status) };
    },

    async find(ref) {
      const res = await authed<{ ref?: string; status?: string; fee?: number; provider?: string }>(
        `/transactions/find/${encodeURIComponent(ref)}`,
      );
      if (res.status === 404) return null;
      if (res.status >= 400 || !res.body?.ref) {
        throw new Error(`Paypack lookup failed (${res.status})`);
      }
      return {
        ref: res.body.ref,
        status: normaliseStatus(res.body.status),
        provider: res.body.provider ?? null,
        fee: typeof res.body.fee === 'number' ? res.body.fee : null,
      };
    },
  };
}

/**
 * Development and tests: no money moves. A request settles `settleAfterMs` after it was made —
 * successful, except numbers ending in 0000 (failed) or 9999 (never settles). Tests pass
 * `settleAfterMs: null` and call `settle` themselves.
 */
export function createFakePaymentGateway(options: { settleAfterMs?: number | null } = {}) {
  const settleAfterMs = options.settleAfterMs === undefined ? 5_000 : options.settleAfterMs;
  const transactions = new Map<
    string,
    { phone: string; amount: number; at: number; status: GatewayStatus }
  >();
  const byKey = new Map<string, string>();

  const gateway = {
    name: 'fake' as const,
    requests: [] as { amount: number; phone: string; idempotencyKey: string }[],

    async cashin(input: { amount: number; phone: string; idempotencyKey: string }) {
      gateway.requests.push(input);
      const existing = byKey.get(input.idempotencyKey);
      if (existing) return { ref: existing, status: transactions.get(existing)!.status };
      const ref = randomUUID();
      byKey.set(input.idempotencyKey, ref);
      transactions.set(ref, { ...input, at: Date.now(), status: 'pending' });
      return { ref, status: 'pending' as GatewayStatus };
    },

    async find(ref: string): Promise<TransactionResult | null> {
      const t = transactions.get(ref);
      if (!t) return null;
      if (
        t.status === 'pending' &&
        settleAfterMs !== null &&
        Date.now() - t.at >= settleAfterMs &&
        !t.phone.endsWith('9999')
      ) {
        t.status = t.phone.endsWith('0000') ? 'failed' : 'successful';
      }
      const provider = /^07[89]/.test(t.phone) ? 'mtn' : 'airtel';
      return { ref, status: t.status, provider, fee: t.status === 'successful' ? 0 : null };
    },

    /** Tests: decide a request's outcome. */
    settle(ref: string, status: Exclude<GatewayStatus, 'pending'>) {
      const t = transactions.get(ref);
      if (t) t.status = status;
    },
  };
  return gateway satisfies PaymentGateway;
}
export type FakePaymentGateway = ReturnType<typeof createFakePaymentGateway>;

/** The gateway the environment asks for (composition root and worker). */
export function createPaymentGatewayFromEnv(env: Env, logger: Logger): PaymentGateway {
  if (env.PAYMENTS_PROVIDER === 'paypack') {
    return createPaypackGateway({
      clientId: env.PAYPACK_CLIENT_ID!,
      clientSecret: env.PAYPACK_CLIENT_SECRET!,
      webhookMode: env.PAYPACK_WEBHOOK_MODE,
      logger,
    });
  }
  return createFakePaymentGateway();
}
