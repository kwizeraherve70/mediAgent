import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { Router, type Request, type RequestHandler, type Response } from 'express';

import type { Locale, Prisma } from '@mediagent/db';

import type { Agent } from '@/agent/graph';
import { detectLanguage } from '@/agent/guardrails';
import { localePacks } from '@/agent/prompts';
import type { Clock } from '@/lib/clock';
import { AppError } from '@/lib/errors';
import type { Logger } from '@/lib/logger';
import type { AssistantAccess } from '@/modules/billing/service';
import type { ConversationsService } from '@/modules/conversations/service';

import { handoverTranscript } from './handover';

export interface VoiceHospital {
  id: string;
  name: string;
  timezone: string;
  defaultLocale: Locale;
  voiceTransferNumber: string | null;
}

export interface VoiceLookups {
  hospitalByVapiNumber(vapiPhoneNumberId: string): Promise<VoiceHospital | null>;
  hospitalById(hospitalId: string): Promise<VoiceHospital | null>;
  /** Patients with this phone at the hospital (at most 2). */
  patientsByPhone(
    hospitalId: string,
    phoneE164: string,
  ): Promise<{ id: string; fullName: string | null }[]>;
  patientName(hospitalId: string, patientId: string): Promise<string | null>;
  /** Records the caller's consent to the privacy notice (idempotent). */
  recordConsent(hospitalId: string, patientId: string): Promise<void>;
}

export interface VoiceConfig {
  /** Shared with Vapi: authenticates its server messages and signs each call's LLM URL. */
  webhookSecret: string | undefined;
  /** Optional key on Vapi's custom-LLM credential; checked when Vapi sends one. */
  llmApiKey?: string | undefined;
  /** Public HTTPS base URL of this API, e.g. https://api.example.com */
  publicApiUrl: string | undefined;
  voice: { provider: string; voiceId: string };
  transcriber: { provider: string; model: string; language: string };
}

const E164 = /^\+[1-9]\d{7,14}$/;
/** How long a voice request waits for the previous turn of the same call to finish. */
const TURN_WAIT_MS = 25_000;
const MODEL_NAME = 'mediagent-agent';

/** Voice speaks English or French; a hospital whose default is Kinyarwanda greets in English. */
const voiceLocale = (locale: Locale): Locale => (locale === 'fr' ? 'fr' : 'en');

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** `conversationId.signature`: the per-call path segment of the LLM URL Vapi is given. */
export function signCallToken(conversationId: string, secret: string): string {
  const signature = createHmac('sha256', secret)
    .update(`voice:${conversationId}`)
    .digest('base64url');
  return `${conversationId}.${signature}`;
}

export function verifyCallToken(token: string, secret: string): string | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const conversationId = token.slice(0, dot);
  return safeEqual(signCallToken(conversationId, secret), token) ? conversationId : null;
}

/** The caller's latest words from an OpenAI-style message list. */
function lastUserText(messages: unknown): string | null {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i] as { role?: string; content?: unknown };
    if (m?.role !== 'user') continue;
    if (typeof m.content === 'string') return m.content.trim() || null;
    if (Array.isArray(m.content)) {
      const text = m.content
        .map((p: { type?: string; text?: string }) => (p?.type === 'text' ? (p.text ?? '') : ''))
        .join(' ')
        .trim();
      return text || null;
    }
    return null;
  }
  return null;
}

/** Spoken text: no list markers or line breaks for the voice to read out. */
function forSpeech(text: string): string {
  return text
    .replace(/^\s*[•*-]\s+/gm, '')
    .replace(/\s*\n+\s*/g, ' ')
    .trim();
}

/**
 * The phone channel (Vapi). Two entry points:
 *   POST /webhooks/vapi                       Vapi's server messages (assistant-request, end of
 *                                             call, transfer destination); secret in a header
 *   POST /voice/llm/:token[/chat/completions] the "custom LLM" Vapi calls for every caller turn,
 *                                             OpenAI-compatible, streamed; the token is per call
 * Identity: the caller ID points to at most one patient, who must say their name
 * (confirmCallerName). People: a transfer to the hospital's reception number, else a callback.
 */
export function createVoiceChannel(deps: {
  agent: Agent | null;
  conversations: ConversationsService;
  lookups: VoiceLookups;
  config: VoiceConfig;
  logger: Logger;
  clock: Clock;
  /** Subscription and plan check (Phase 12): when refused, callers go to a person. */
  access?: AssistantAccess;
}) {
  const { agent, conversations, lookups, config, logger } = deps;

  const requireSecret = (req: Request) => {
    const secret = config.webhookSecret;
    if (!secret) throw new AppError('NOT_FOUND', 404, 'Voice is not configured');
    const bearer = req.get('authorization');
    const given = bearer?.startsWith('Bearer ')
      ? bearer.slice('Bearer '.length)
      : req.get('x-vapi-secret');
    if (!given || !safeEqual(given, secret)) {
      throw new AppError('UNAUTHORIZED', 401, 'Invalid Vapi secret');
    }
    return secret;
  };

  /** The assistant Vapi runs for this call: our agent behind a per-call URL. */
  function assistantFor(hospital: VoiceHospital, conversationId: string, locale: Locale) {
    const pack = localePacks[locale];
    const token = signCallToken(conversationId, config.webhookSecret!);
    const base = config.publicApiUrl!.replace(/\/+$/, '');
    const transfer = hospital.voiceTransferNumber;
    return {
      name: `${hospital.name} appointments`.slice(0, 40),
      // The privacy notice is part of the greeting; staying on the line means agreeing.
      firstMessage: `${pack.voice.greeting.replace('{hospital}', hospital.name)} ${pack.voice.privacy}`,
      firstMessageMode: 'assistant-speaks-first',
      endCallMessage: pack.voice.goodbye,
      silenceTimeoutSeconds: 30,
      maxDurationSeconds: 900,
      model: {
        provider: 'custom-llm',
        url: `${base}/api/v1/voice/llm/${token}`,
        model: MODEL_NAME,
        ...(transfer && {
          tools: [
            {
              type: 'transferCall',
              destinations: [
                { type: 'number', number: transfer, message: pack.voice.transferring },
              ],
            },
          ],
        }),
      },
      voice: { provider: config.voice.provider, voiceId: config.voice.voiceId },
      transcriber: {
        provider: config.transcriber.provider,
        model: config.transcriber.model,
        language: config.transcriber.language,
      },
      serverMessages: ['status-update', 'end-of-call-report', 'transfer-destination-request'],
    };
  }

  interface VapiMessage {
    type?: string;
    status?: string;
    call?: { id?: string; phoneNumberId?: string; customer?: { number?: string } };
    phoneNumber?: { id?: string };
  }

  const webhook: RequestHandler = async (req, res) => {
    requireSecret(req);
    const message = (req.body as { message?: VapiMessage } | undefined)?.message;
    const callId = message?.call?.id;

    switch (message?.type) {
      case 'assistant-request': {
        const numberId = message.call?.phoneNumberId ?? message.phoneNumber?.id;
        const hospital = numberId ? await lookups.hospitalByVapiNumber(numberId) : null;
        if (!hospital || !callId || !config.publicApiUrl) {
          logger.warn({ phoneNumberId: numberId }, 'vapi call for an unknown or unready line');
          res.json({ error: 'This phone line is not set up for appointments.' });
          return;
        }
        const caller = message.call?.customer?.number;
        const locale = voiceLocale(hospital.defaultLocale);
        const conversation = await conversations.startVoice(hospital.id, {
          callId,
          contactPhone: caller && E164.test(caller) ? caller : null,
          locale,
        });
        res.json({ assistant: assistantFor(hospital, conversation.id, locale) });
        return;
      }
      case 'transfer-destination-request': {
        const conversation = callId ? await conversations.findByCall(callId) : null;
        const hospital = conversation ? await lookups.hospitalById(conversation.hospitalId) : null;
        if (!hospital?.voiceTransferNumber) {
          res.json({ error: 'No reception number to transfer to.' });
          return;
        }
        const pack = localePacks[conversation!.locale];
        res.json({
          destination: { type: 'number', number: hospital.voiceTransferNumber },
          message: { type: 'request-start', message: pack.voice.transferring },
        });
        return;
      }
      case 'end-of-call-report':
      case 'status-update': {
        if (message.type === 'status-update' && message.status !== 'ended') break;
        const conversation = callId ? await conversations.findByCall(callId) : null;
        if (conversation) await conversations.endCall(conversation.hospitalId, conversation.id);
        break;
      }
      default:
        break;
    }
    res.json({});
  };

  /** Waits for the previous turn of this call (Vapi may send the next words while we answer). */
  async function lockTurn(hospitalId: string, conversationId: string) {
    const end = Date.now() + TURN_WAIT_MS;
    for (;;) {
      const release = await conversations.lockTurn(hospitalId, conversationId);
      if (release || Date.now() > end) return release;
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  interface Spoken {
    text: string;
    /** Transfer the caller to this number after speaking. */
    transferTo: string | null;
  }

  /** One caller turn through the agent: what to say, and whether to transfer. */
  async function answer(conversationId: string, text: string): Promise<Spoken> {
    let conversation = await conversations.getById(conversationId);
    if (!conversation || conversation.channel !== 'VOICE') {
      throw new AppError('CONVERSATION_NOT_FOUND', 404, 'Unknown call');
    }
    const hospital = await lookups.hospitalById(conversation.hospitalId);
    if (!hospital) throw new AppError('CONVERSATION_NOT_FOUND', 404, 'Unknown call');
    const transfer = hospital.voiceTransferNumber;
    const pack = localePacks[conversation.locale];
    if (conversation.state === 'CLOSED') return { text: pack.voice.goodbye, transferTo: null };

    const hospitalId = hospital.id;
    const line = await conversations.addMessage(hospitalId, conversation.id, {
      role: 'PATIENT',
      content: text,
    });
    await conversations.markPatientSpoke(hospitalId, conversation.id);

    const reply = async (
      spoken: Spoken,
      extra: Partial<Prisma.MessageUncheckedCreateInput> = {},
    ) => {
      await conversations.addMessage(hospitalId, conversation!.id, {
        role: 'ASSISTANT',
        content: spoken.text,
        ...(extra.toolCalls !== undefined && {
          toolCalls: extra.toolCalls as Prisma.InputJsonValue,
        }),
        ...(typeof extra.event === 'string' && { event: extra.event }),
      });
      return spoken;
    };

    // No Kinyarwanda on the phone line yet: hand the caller to a person.
    if (detectLanguage(text) === 'rw') {
      await conversations.flagForHandoff(hospitalId, conversation.id, 'LANGUAGE_UNSUPPORTED');
      const rw = localePacks.rw.voice;
      const en = localePacks.en.voice;
      return reply({
        text: transfer ? `${rw.transferring} ${en.transferring}` : `${rw.callback} ${en.callback}`,
        transferTo: transfer,
      });
    }

    const allowed =
      !deps.access || (await deps.access.check(hospitalId, 'VOICE', conversation)).allowed;
    if (!agent || !allowed) {
      await conversations.flagForHandoff(hospitalId, conversation.id, 'ASSISTANT_UNAVAILABLE');
      return reply({
        text: transfer ? pack.voice.transferring : pack.voice.callback,
        transferTo: transfer,
      });
    }

    // The caller ID may point to one patient, who must still say their name.
    let callerCandidateId: string | null = null;
    if (!conversation.patientId && conversation.contactPhone) {
      const matches = await lookups.patientsByPhone(hospitalId, conversation.contactPhone);
      if (matches.length === 1 && matches[0]?.fullName) callerCandidateId = matches[0].id;
    }
    const handover = handoverTranscript(await conversations.history(hospitalId, conversation.id), [
      line.id,
    ]);
    const result = await agent.runTurn({
      conversation: {
        id: conversation.id,
        hospitalId,
        locale: conversation.locale,
        channel: 'VOICE',
        patientId: conversation.patientId,
        callerCandidateId,
        canTransfer: Boolean(transfer),
      },
      hospital: { name: hospital.name, timeZone: hospital.timezone },
      patientName: conversation.patientId
        ? await lookups.patientName(hospitalId, conversation.patientId)
        : null,
      text,
      ...(handover && { handover }),
    });
    if (result.guardrail) {
      await conversations.flagForReview(hospitalId, conversation.id, result.guardrail);
    }
    conversation = await conversations.getById(conversation.id);
    // A caller confirmed by name heard the notice in the greeting and stayed: their consent.
    if (conversation?.patientId) await lookups.recordConsent(hospitalId, conversation.patientId);
    const needsPerson = result.emergency || Boolean(result.ui.handoff);
    let spoken = forSpeech(result.reply);
    if (needsPerson && !transfer && !result.emergency && !/call (you )?back|rappel/i.test(spoken)) {
      spoken = `${spoken} ${pack.voice.callback}`;
    }
    return reply(
      { text: spoken, transferTo: needsPerson ? transfer : null },
      {
        ...(result.toolLog.length > 0 && {
          toolCalls: result.toolLog as unknown as Prisma.InputJsonValue,
        }),
        ...(result.guardrail && { event: result.guardrail }),
      },
    );
  }

  /** OpenAI-compatible streamed reply: role, content, optional transferCall, finish, [DONE]. */
  function stream(res: Response, spoken: Spoken) {
    const id = `chatcmpl-${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const chunk = (delta: object, finish: string | null = null) =>
      res.write(
        `data: ${JSON.stringify({
          id,
          object: 'chat.completion.chunk',
          created,
          model: MODEL_NAME,
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`,
      );
    chunk({ content: spoken.text });
    if (spoken.transferTo) {
      chunk({
        tool_calls: [
          {
            index: 0,
            id: `call_${randomUUID()}`,
            type: 'function',
            function: {
              name: 'transferCall',
              arguments: JSON.stringify({ destination: spoken.transferTo }),
            },
          },
        ],
      });
    }
    chunk({}, spoken.transferTo ? 'tool_calls' : 'stop');
    res.write('data: [DONE]\n\n');
    res.end();
  }

  const llm: RequestHandler = async (req, res) => {
    const secret = config.webhookSecret;
    if (!secret) throw new AppError('NOT_FOUND', 404, 'Voice is not configured');
    const conversationId = verifyCallToken(String(req.params.token), secret);
    if (!conversationId) throw new AppError('UNAUTHORIZED', 401, 'Invalid call token');
    const bearer = req.get('authorization');
    if (config.llmApiKey && bearer && !safeEqual(bearer, `Bearer ${config.llmApiKey}`)) {
      throw new AppError('UNAUTHORIZED', 401, 'Invalid API key');
    }
    const body = (req.body ?? {}) as { messages?: unknown; stream?: boolean };
    const conversation = await conversations.getById(conversationId);
    if (!conversation) throw new AppError('CONVERSATION_NOT_FOUND', 404, 'Unknown call');

    const streaming = body.stream !== false;
    if (streaming) {
      res.status(200).set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
      // The role first, so Vapi sees the answer starting while the agent works.
      res.write(
        `data: ${JSON.stringify({
          id: 'chatcmpl-start',
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: MODEL_NAME,
          choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }],
        })}\n\n`,
      );
    }

    let spoken: Spoken;
    const text = lastUserText(body.messages);
    const pack = localePacks[conversation.locale];
    if (!text) {
      spoken = { text: pack.voice.greeting.replace('{hospital}', ''), transferTo: null };
    } else {
      const release = await lockTurn(conversation.hospitalId, conversation.id);
      try {
        spoken = await answer(conversation.id, text);
      } catch (error) {
        logger.error({ err: error, conversationId }, 'voice turn failed');
        spoken = { text: pack.texts.fallback, transferTo: null };
      } finally {
        await release?.().catch(() => undefined);
      }
    }

    if (streaming) {
      stream(res, spoken);
      return;
    }
    res.json({
      id: `chatcmpl-${randomUUID()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: MODEL_NAME,
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: spoken.text,
            ...(spoken.transferTo && {
              tool_calls: [
                {
                  id: `call_${randomUUID()}`,
                  type: 'function',
                  function: {
                    name: 'transferCall',
                    arguments: JSON.stringify({ destination: spoken.transferTo }),
                  },
                },
              ],
            }),
          },
          finish_reason: spoken.transferTo ? 'tool_calls' : 'stop',
        },
      ],
    });
  };

  const webhooks = Router();
  webhooks.post('/', webhook);
  const llmRouter = Router();
  llmRouter.post('/:token', llm);
  llmRouter.post('/:token/chat/completions', llm);
  return { webhooks, llm: llmRouter };
}
