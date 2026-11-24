import type { Env } from '@/config/env';
import type { Logger } from '@/lib/logger';
import { maskPhone } from '@/lib/mask';

import { DeliveryError, type SendReceipt } from './messaging';

/** Longest text body WhatsApp accepts. */
export const WHATSAPP_TEXT_MAX = 4096;
/** Free-form message outside the 24-hour customer service window: only a template may be sent. */
export const WHATSAPP_WINDOW_CLOSED = 131047;
/** Meta codes that mean "try again later" (throughput, pair rate limit, temporary failures). */
const RETRYABLE_CODES = new Set([130429, 131000, 131016, 131056, 133004]);

/**
 * Who a message goes to: an E.164 number (with the plus sign) goes in `to`; anything else is a
 * business-scoped user id (BSUID, e.g. `RW.1349…`, users with a username and no visible number)
 * and goes in `recipient`.
 */
function addressee(to: string) {
  return to.startsWith('+') ? { to } : { recipient: to };
}

export interface WhatsAppText {
  /** The hospital's phone number id (sends from that number). */
  from: string;
  /** The patient: E.164 with the plus sign, or their BSUID. */
  to: string;
  body: string;
}

export interface WhatsAppTemplate {
  from: string;
  to: string;
  /** The approved template's name and language code (e.g. `en`, `fr`, `rw_RW`). */
  name: string;
  language: string;
  /** Body parameters {{1}}, {{2}}… in order. */
  parameters: string[];
}

/** Outgoing WhatsApp messages. Implementations: Cloud API, the dev log, test fakes. */
export interface WhatsAppSender {
  sendText(message: WhatsAppText): Promise<SendReceipt>;
  sendTemplate(message: WhatsAppTemplate): Promise<SendReceipt>;
  /** Shows the patient's message as read (best effort). */
  markRead(from: string, messageId: string): Promise<void>;
}

/** Meta refused or failed to take a message; `code` is Meta's error code when it gave one. */
export class WhatsAppError extends DeliveryError {
  constructor(
    message: string,
    permanent: boolean,
    readonly code: number | null,
  ) {
    super(message, permanent);
    this.name = 'WhatsAppError';
  }

  get windowClosed(): boolean {
    return this.code === WHATSAPP_WINDOW_CLOSED;
  }
}

interface GraphErrorBody {
  error?: { message?: string; code?: number; error_data?: { details?: string } };
}

/** Sends through the WhatsApp Cloud API (Graph API) with the MediAgent app's access token. */
export function createCloudWhatsAppSender(options: {
  accessToken: string;
  graphVersion: string;
  /** Test seam; the global fetch otherwise. */
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): WhatsAppSender {
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  async function post(phoneNumberId: string, body: Record<string, unknown>) {
    let res: Response;
    try {
      res = await fetchFn(
        `https://graph.facebook.com/${options.graphVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${options.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
    } catch (error) {
      throw new WhatsAppError(
        `WhatsApp request failed: ${error instanceof Error ? error.message : String(error)}`,
        false,
        null,
      );
    }
    const data = (await res.json().catch(() => null)) as
      (GraphErrorBody & { messages?: { id?: string }[]; success?: boolean }) | null;
    if (!res.ok) {
      const code = data?.error?.code ?? null;
      const detail = data?.error?.error_data?.details ?? data?.error?.message ?? res.statusText;
      const retryable =
        res.status === 429 || res.status >= 500 || (code !== null && RETRYABLE_CODES.has(code));
      throw new WhatsAppError(
        `WhatsApp ${res.status}${code ? ` (${code})` : ''}: ${detail}`,
        !retryable,
        code,
      );
    }
    return data;
  }

  return {
    async sendText({ from, to, body }) {
      const data = await post(from, {
        recipient_type: 'individual',
        ...addressee(to),
        type: 'text',
        text: { body: body.slice(0, WHATSAPP_TEXT_MAX), preview_url: false },
      });
      return { providerMessageId: data?.messages?.[0]?.id ?? null };
    },

    async sendTemplate({ from, to, name, language, parameters }) {
      const data = await post(from, {
        recipient_type: 'individual',
        ...addressee(to),
        type: 'template',
        template: {
          name,
          language: { code: language },
          components: [
            { type: 'body', parameters: parameters.map((text) => ({ type: 'text', text })) },
          ],
        },
      });
      return { providerMessageId: data?.messages?.[0]?.id ?? null };
    },

    async markRead(from, messageId) {
      await post(from, { status: 'read', message_id: messageId });
    },
  };
}

/**
 * Development sender (WHATSAPP_PROVIDER=log): logs instead of sending. Bodies can hold patient
 * details, so they are logged only outside production.
 */
export function createLogWhatsAppSender(
  logger: Logger,
  options: { revealContent: boolean },
): WhatsAppSender {
  let counter = 0;
  const id = () => `wamid.dev-${Date.now()}-${++counter}`;
  return {
    async sendText({ from, to, body }) {
      logger.info(
        { from, to: maskPhone(to), ...(options.revealContent && { body }) },
        'whatsapp text (dev sender — not delivered)',
      );
      return { providerMessageId: id() };
    },
    async sendTemplate({ from, to, name, language, parameters }) {
      logger.info(
        { from, to: maskPhone(to), name, language, ...(options.revealContent && { parameters }) },
        'whatsapp template (dev sender — not delivered)',
      );
      return { providerMessageId: id() };
    },
    async markRead() {
      // nothing to show in development
    },
  };
}

/** Picks the WhatsApp sender from the environment: the Cloud API when configured, else the log. */
export function createWhatsAppSender(env: Env, logger: Logger): WhatsAppSender {
  if (env.WHATSAPP_PROVIDER === 'cloud' && env.WHATSAPP_ACCESS_TOKEN) {
    return createCloudWhatsAppSender({
      accessToken: env.WHATSAPP_ACCESS_TOKEN,
      graphVersion: env.WHATSAPP_GRAPH_VERSION,
    });
  }
  return createLogWhatsAppSender(logger, { revealContent: env.NODE_ENV !== 'production' });
}
