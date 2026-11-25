import { createHmac, timingSafeEqual } from 'node:crypto';

import { Router, type RequestHandler } from 'express';

import type {
  ConversationModel as Conversation,
  Locale,
  MessageModel as Message,
  Prisma,
} from '@mediagent/db';

import type { Agent } from '@/agent/graph';
import { detectLanguage } from '@/agent/guardrails';
import { localePacks } from '@/agent/prompts';
import { WHATSAPP_TEXT_MAX, type WhatsAppSender } from '@/infra/whatsapp';
import type { Clock } from '@/lib/clock';
import { AppError } from '@/lib/errors';
import type { Logger } from '@/lib/logger';
import type { AssistantAccess } from '@/modules/billing/service';
import type { OutboundDelivery } from '@/modules/conversations/outbound';
import type { ConversationsService } from '@/modules/conversations/service';

import { handoverTranscript } from './handover';

/** The hospital as this channel needs it. */
export interface WhatsAppHospital {
  id: string;
  name: string;
  timezone: string;
  defaultLocale: Locale;
  whatsappPhoneNumberId: string | null;
}

export interface WhatsAppLookups {
  hospitalByNumber(phoneNumberId: string): Promise<WhatsAppHospital | null>;
  hospitalById(hospitalId: string): Promise<WhatsAppHospital | null>;
  resolveSender(
    hospitalId: string,
    sender: { phone: string | null; userId: string | null },
    options: { locale: Locale; at: Date },
  ): Promise<{ patientId: string | null; ambiguous: boolean }>;
  patientName(hospitalId: string, patientId: string): Promise<string | null>;
  /** Privacy notice (Law No. 058/2021): has the patient agreed to the current one? */
  hasConsent(hospitalId: string, patientId: string): Promise<boolean>;
  /** Records the patient's consent (idempotent). */
  recordConsent(hospitalId: string, patientId: string): Promise<void>;
  /** The privacy page in this language, for the notice. */
  privacyUrl(locale: Locale): string;
  /** A sent WhatsApp notification (template) failed; false when no notification has this id. */
  notificationFailed(externalId: string, error: string): Promise<boolean>;
  /** Keeps a failure for an id not stored yet; whoever stores the id applies it. */
  saveFailedStatus(externalId: string, error: string): Promise<void>;
  /** Drops waiting failures nobody claimed. */
  pruneFailedStatuses(olderThan: Date): Promise<void>;
}

/** Where a message to this conversation goes: the number, else the BSUID. */
const addressOf = (c: Conversation) => c.contactPhone ?? c.contactUserId;

const E164 = /^\+[1-9]\d{7,14}$/;
/** A WhatsApp message the assistant cannot read is stored as `[image]`, `[audio]`… */
const NON_TEXT = /^\[[a-z_]+\]$/;
/** Free times listed under a reply when the model did not write them. */
const LISTED_SLOTS = 5;
/** Rounds of "answer, then answer what arrived meanwhile" per drain. */
const MAX_ROUNDS = 3;
const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Splits a long reply into WhatsApp-sized messages, at paragraph or line breaks when possible. */
export function splitForWhatsApp(text: string, max = WHATSAPP_TEXT_MAX): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const cut = Math.max(rest.lastIndexOf('\n\n', max), rest.lastIndexOf('\n', max));
    const at = cut > max / 2 ? cut : max;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * Sends reception's lines and the join / leave / close notes to a WhatsApp patient. Notes are
 * skipped outside the 24-hour window (only templates may be sent then); staff replies are refused
 * earlier by the conversations service.
 */
export function createWhatsAppOutbound(deps: {
  sender: WhatsAppSender;
  lookups: Pick<WhatsAppLookups, 'hospitalById'>;
  clock: Clock;
}): OutboundDelivery {
  return {
    async deliver(conversation: Conversation, message: Message) {
      const to = addressOf(conversation);
      if (conversation.channel !== 'WHATSAPP' || !to) return null;
      const pack = localePacks[conversation.locale].messaging;
      let body: string;
      if (message.role === 'STAFF') {
        body = message.content;
      } else if (message.role === 'SYSTEM') {
        const open =
          conversation.lastPatientMessageAt &&
          deps.clock().getTime() - conversation.lastPatientMessageAt.getTime() < WINDOW_MS;
        if (!open) return null;
        body =
          message.event === 'STAFF_JOINED'
            ? pack.staffJoined
            : message.event === 'STAFF_LEFT'
              ? pack.staffLeft
              : pack.closed;
      } else {
        return null;
      }
      const hospital = await deps.lookups.hospitalById(conversation.hospitalId);
      if (!hospital?.whatsappPhoneNumberId) {
        throw new Error('This hospital has no WhatsApp number');
      }
      let last: string | null = null;
      for (const part of splitForWhatsApp(body)) {
        last = (
          await deps.sender.sendText({
            from: hospital.whatsappPhoneNumberId,
            to,
            body: part,
          })
        ).providerMessageId;
      }
      return last;
    },
  };
}

// ---------- Webhook payload (the parts this channel reads) ----------

/** WhatsApp's notice that a user's id changed (new number, or a username without a number). */
interface SystemNotice {
  type?: string;
  user_id?: string;
  previous_user_id?: string;
}

interface WebhookMessage {
  id?: string;
  from?: string;
  /** The sender's business-scoped user id (BSUID); `from` is omitted for some username users. */
  from_user_id?: string;
  system?: SystemNotice;
  user_id?: string;
  previous_user_id?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
}

interface WebhookValue {
  metadata?: { phone_number_id?: string };
  contacts?: { wa_id?: string; user_id?: string }[];
  messages?: WebhookMessage[];
  statuses?: {
    id?: string;
    status?: string;
    errors?: { code?: number; title?: string; message?: string }[];
  }[];
}

interface WebhookBody {
  object?: string;
  entry?: { changes?: { field?: string; value?: WebhookValue }[] }[];
}

/** What a patient wrote, as text; other kinds become `[image]`, `[audio]`… */
function contentOf(message: WebhookMessage): string {
  switch (message.type) {
    case 'text':
      return message.text?.body ?? '';
    case 'button':
      return message.button?.text ?? '[button]';
    case 'interactive':
      return (
        message.interactive?.button_reply?.title ??
        message.interactive?.list_reply?.title ??
        '[interactive]'
      );
    default:
      return `[${(message.type ?? 'unknown').replace(/[^a-z_]/g, '')}]`;
  }
}

/** True when `signature` (X-Hub-Signature-256) is the app secret's HMAC of the raw body. */
export function validSignature(raw: Buffer, signature: string | undefined, secret: string) {
  if (!signature?.startsWith('sha256=')) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'));
  const given = Buffer.from(signature.slice('sha256='.length));
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * The WhatsApp channel: the Cloud API webhook (verify + signed events), and the loop that answers
 * a conversation's unanswered lines with the same agent as the web chat. Identity = the number.
 */
export function createWhatsAppChannel(deps: {
  agent: Agent | null;
  conversations: ConversationsService;
  lookups: WhatsAppLookups;
  sender: WhatsAppSender;
  logger: Logger;
  clock: Clock;
  appSecret: string | undefined;
  verifyToken: string | undefined;
  /** Subscription and plan check (Phase 12); everything is allowed without it. */
  access?: AssistantAccess;
}) {
  const { agent, conversations, lookups, sender, logger } = deps;

  async function send(
    hospital: WhatsAppHospital,
    conversation: Conversation,
    message: Message,
    text: string,
  ) {
    try {
      const to = addressOf(conversation);
      if (!hospital.whatsappPhoneNumberId || !to) {
        throw new Error('No WhatsApp number to send from or to');
      }
      let last: string | null = null;
      for (const part of splitForWhatsApp(text)) {
        last = (
          await sender.sendText({
            from: hospital.whatsappPhoneNumberId,
            to,
            body: part,
          })
        ).providerMessageId;
      }
      if (last) await conversations.recordDelivery(hospital.id, message.id, { externalId: last });
    } catch (error) {
      logger.warn({ err: error, conversationId: conversation.id }, 'whatsapp reply not sent');
      await conversations.recordDelivery(hospital.id, message.id, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Answers the conversation's unanswered lines once. Returns true when more arrived meanwhile. */
  async function answer(hospitalId: string, conversationId: string): Promise<boolean> {
    const conversation = await conversations.get(hospitalId, conversationId);
    if (conversation.state !== 'AI') return false; // reception is answering
    const lines = await conversations.unansweredLines(hospitalId, conversationId);
    if (lines.length === 0) return false;
    const hospital = await lookups.hospitalById(hospitalId);
    if (!hospital) return false;

    const texts = lines.map((l) => l.content).filter((c) => !NON_TEXT.test(c));
    const pack = localePacks[detectLanguage(texts.join('\n')) ?? conversation.locale];

    // Paused subscription, a plan without WhatsApp, or the month's conversations used up: the
    // same as no assistant — reception answers from the inbox.
    const allowed =
      !deps.access || (await deps.access.check(hospitalId, 'WHATSAPP', conversation)).allowed;
    if (!agent || !allowed) {
      // Tell the patient once; reception sees the conversation in the inbox.
      if (conversation.handoffReason) return false;
      await conversations.flagForHandoff(hospitalId, conversationId, 'ASSISTANT_UNAVAILABLE');
      const note = await conversations.addMessage(hospitalId, conversationId, {
        role: 'ASSISTANT',
        content: pack.messaging.unavailable,
      });
      await send(hospital, conversation, note, note.content);
      return false;
    }

    let reply: string;
    let extra: { toolCalls?: Prisma.InputJsonValue; event?: string } = {};
    if (texts.length === 0) {
      reply = pack.messaging.textOnly;
    } else {
      const text = texts.join('\n');
      const handover = handoverTranscript(
        await conversations.history(hospitalId, conversationId),
        lines.map((l) => l.id),
      );
      const result = await agent.runTurn({
        conversation: {
          id: conversation.id,
          hospitalId,
          locale: conversation.locale,
          channel: 'WHATSAPP',
          patientId: conversation.patientId,
        },
        hospital: { name: hospital.name, timeZone: hospital.timezone },
        patientName: conversation.patientId
          ? await lookups.patientName(hospitalId, conversation.patientId)
          : null,
        text,
        ...(handover && { handover }),
      });
      reply = result.reply;
      // No cards on WhatsApp: list the free times if the reply does not show them.
      const slots = result.ui.slots ?? [];
      if (slots.length > 0 && !slots.some((s) => reply.includes(s.local.slice(-5)))) {
        const list = slots
          .slice(0, LISTED_SLOTS)
          .map((s) => `• ${s.local}${s.doctor ? ` — ${s.doctor}` : ''}`)
          .join('\n');
        reply = `${reply}\n\n${pack.messaging.freeTimes}\n${list}`;
      }
      extra = {
        ...(result.toolLog.length > 0 && {
          toolCalls: result.toolLog as unknown as Prisma.InputJsonValue,
        }),
        ...(result.guardrail && { event: result.guardrail }),
      };
      if (result.guardrail) {
        await conversations.flagForReview(hospitalId, conversationId, result.guardrail);
      }
    }

    // The privacy notice, once per conversation, unless the patient already agreed to it.
    if (!conversation.privacyNoticeAt) {
      const agreed = conversation.patientId
        ? await lookups.hasConsent(hospitalId, conversation.patientId)
        : false;
      if (!agreed) {
        const notice = pack.messaging.privacyNotice.replace(
          '{url}',
          lookups.privacyUrl(conversation.locale),
        );
        reply = `${notice}\n\n${reply}`;
        await conversations.markPrivacyNotice(hospitalId, conversationId);
      }
    }

    const stored = await conversations.addMessage(hospitalId, conversationId, {
      role: 'ASSISTANT',
      content: reply,
      ...extra,
    });
    await send(hospital, conversation, stored, reply);
    const lastIn = lines.at(-1)?.externalId;
    if (lastIn && hospital.whatsappPhoneNumberId) {
      await sender
        .markRead(hospital.whatsappPhoneNumberId, lastIn)
        .catch((error: unknown) => logger.debug({ err: error }, 'whatsapp mark-read failed'));
    }
    return (await conversations.unansweredLines(hospitalId, conversationId)).length > 0;
  }

  /**
   * Answers what the patient wrote. One turn at a time per conversation (the database turn
   * lock); messages that arrive during a turn are answered together in the next round.
   */
  async function drain(hospitalId: string, conversationId: string): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const release = await conversations.lockTurn(hospitalId, conversationId);
      if (!release) return; // the running turn picks up new lines
      let more = false;
      try {
        more = await answer(hospitalId, conversationId);
      } catch (error) {
        logger.error({ err: error, conversationId }, 'whatsapp turn failed');
      } finally {
        await release().catch((err: unknown) =>
          logger.error({ err, conversationId }, 'failed to release whatsapp turn'),
        );
      }
      if (!more) return;
    }
  }

  /** Stores one webhook delivery. Returns the conversations that need an answer. */
  async function receive(body: WebhookBody): Promise<{ hospitalId: string; id: string }[]> {
    const touched = new Map<string, string>();
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field !== 'messages' || !change.value) continue;
        const value = change.value;

        for (const status of value.statuses ?? []) {
          if (status.status !== 'failed' || !status.id) continue;
          const e = status.errors?.[0];
          const error = e
            ? `WhatsApp ${e.code ?? ''}: ${e.title ?? e.message ?? 'failed'}`.trim()
            : 'failed';
          // A chat line, else a notification, else an id not stored yet (applied when it is).
          if (await conversations.deliveryFailed(status.id, error)) continue;
          if (await lookups.notificationFailed(status.id, error)) continue;
          await lookups.saveFailedStatus(status.id, error);
        }

        const messages = value.messages ?? [];
        if (messages.length === 0) continue;
        const numberId = value.metadata?.phone_number_id;
        const hospital = numberId ? await lookups.hospitalByNumber(numberId) : null;
        if (!hospital) {
          logger.warn({ phoneNumberId: numberId }, 'whatsapp message for an unknown number');
          continue;
        }
        for (const message of messages) {
          // A user who changed number or adopted a username gets a new BSUID: follow it.
          if (message.type === 'system') {
            const previous = message.system?.previous_user_id ?? message.previous_user_id;
            const next = message.system?.user_id ?? message.user_id;
            if (previous && next && previous !== next) {
              await conversations.remapWhatsAppUser(previous, next);
            }
            continue;
          }
          const contact = value.contacts?.[0];
          const waId = message.from ?? contact?.wa_id;
          const digits = waId ? `+${waId.replace(/\D/g, '')}` : null;
          const phone = digits && E164.test(digits) ? digits : null;
          const userId = message.from_user_id ?? contact?.user_id ?? null;
          if (!message.id || (!phone && !userId)) {
            logger.warn({ hospitalId: hospital.id }, 'whatsapp message without a sender');
            continue;
          }
          const content = contentOf(message);
          const locale = NON_TEXT.test(content) ? null : detectLanguage(content);
          // Without a number (a WhatsApp username), reception confirms who it is.
          const sender = await lookups.resolveSender(
            hospital.id,
            { phone, userId },
            { locale: locale ?? hospital.defaultLocale, at: deps.clock() },
          );
          const stored = await conversations.receiveWhatsApp(hospital.id, {
            contactPhone: phone,
            contactUserId: userId,
            patientId: sender.patientId,
            locale,
            defaultLocale: hospital.defaultLocale,
            externalId: message.id,
            content,
          });
          if (!stored) continue; // already stored (Meta retried)
          // Writing again after the privacy notice counts as agreeing to it.
          if (stored.conversation.privacyNoticeAt && stored.conversation.patientId) {
            await lookups.recordConsent(hospital.id, stored.conversation.patientId);
          }
          if (sender.ambiguous && !stored.conversation.patientId) {
            await conversations.flagForHandoff(
              hospital.id,
              stored.conversation.id,
              'IDENTITY_UNCLEAR',
            );
          }
          touched.set(stored.conversation.id, hospital.id);
        }
      }
    }
    return [...touched].map(([id, hospitalId]) => ({ id, hospitalId }));
  }

  const verify: RequestHandler = (req, res) => {
    if (!deps.verifyToken) throw new AppError('NOT_FOUND', 404, 'WhatsApp is not configured');
    const ok =
      req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === deps.verifyToken;
    if (!ok) throw new AppError('FORBIDDEN', 403, 'Verification failed');
    res
      .status(200)
      .type('text/plain')
      .send(String(req.query['hub.challenge'] ?? ''));
  };

  const webhook: RequestHandler = async (req, res) => {
    if (!deps.appSecret) throw new AppError('NOT_FOUND', 404, 'WhatsApp is not configured');
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!validSignature(raw, req.get('x-hub-signature-256'), deps.appSecret)) {
      throw new AppError('UNAUTHORIZED', 401, 'Invalid signature');
    }
    let body: WebhookBody;
    try {
      body = JSON.parse(raw.toString('utf8')) as WebhookBody;
    } catch {
      throw new AppError('VALIDATION_ERROR', 400, 'Invalid JSON');
    }
    // Store first (a failure answers 500 and Meta delivers again), answer after replying 200.
    const touched = await receive(body);
    res.status(200).json({ received: true });
    for (const c of touched) void drain(c.hospitalId, c.id);
  };

  const router = Router();
  router.get('/', verify);
  router.post('/', webhook);

  return {
    router,
    drain,
    /** Answers WhatsApp conversations left unanswered (a process stopped mid-turn). */
    async sweep() {
      await lookups.pruneFailedStatuses(new Date(deps.clock().getTime() - 24 * 3600_000));
      for (const c of await conversations.unansweredWhatsApp(20_000)) {
        await drain(c.hospitalId, c.id);
      }
    },
  };
}

export type WhatsAppChannel = ReturnType<typeof createWhatsAppChannel>;
