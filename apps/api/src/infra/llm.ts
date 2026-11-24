import { ChatAnthropic } from '@langchain/anthropic';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { BaseMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { ChatGroq } from '@langchain/groq';

import type { Env } from '@/config/env';
import type { Logger } from '@/lib/logger';

/** Low temperature: a scheduling assistant should answer the same way every time. */
const TEMPERATURE = 0.2;
/** Per request to Groq; the chat endpoint has its own overall deadline. */
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RETRIES = 2;
/**
 * Replies are short. Groq reserves this against the tokens-per-minute limit, so a tight cap
 * leaves room for the next call of the same turn (free tier: 8,000 tokens a minute).
 */
const MAX_REPLY_TOKENS = 500;
/** Scheduling needs little reasoning; low effort is faster and spends fewer tokens. */
const REASONING_EFFORT = 'low';
/** Wait out per-minute rate limits for at most this long in total, before giving up on the call. */
const MAX_RATE_LIMIT_WAIT_MS = 30_000;
const MAX_RATE_LIMIT_RETRIES = 3;
/** With a fallback model, wait for the primary only this long before switching. */
const SHORT_WAIT_WITH_FALLBACK_MS = 5_000;
/** If Groq gives no reset time, leave it alone this long after a rate limit. */
const DEFAULT_PAUSE_MS = 60_000;
/** A rejected key (401/403) will not fix itself in seconds: skip the primary this long. */
const AUTH_ERROR_PAUSE_MS = 5 * 60_000;
const CLAUDE_MAX_TOKENS = 4_096;
const CLAUDE_TIMEOUT_MS = 60_000;

function createGroq(env: Env & { GROQ_API_KEY: string }): BaseChatModel {
  return new ChatGroq({
    apiKey: env.GROQ_API_KEY,
    model: env.GROQ_MODEL,
    temperature: TEMPERATURE,
    timeout: REQUEST_TIMEOUT_MS,
    maxRetries: MAX_RETRIES,
    maxTokens: MAX_REPLY_TOKENS,
    reasoningEffort: REASONING_EFFORT,
  });
}

/** Claude models that accept server-side refusal fallbacks (Haiku 5.5 does not). */
const SERVER_FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5|mythos-5)/;

/**
 * Claude. Thinking is adaptive (on by default) and counts toward `max_tokens`, so the cap is
 * larger than Groq's; `low` effort keeps a chat turn quick (the model skips thinking on simple
 * requests). No sampling parameters: current Claude models reject them. Where the model supports
 * it, a declined request is re-run on another Claude model inside the same call.
 */
function createClaude(env: Env & { ANTHROPIC_API_KEY: string }): BaseChatModel {
  const serverFallback = SERVER_FALLBACK_MODELS.test(env.ANTHROPIC_MODEL);
  return new ChatAnthropic({
    apiKey: env.ANTHROPIC_API_KEY,
    model: env.ANTHROPIC_MODEL,
    maxTokens: CLAUDE_MAX_TOKENS,
    outputConfig: { effort: 'low' },
    ...(serverFallback && {
      betas: ['server-side-fallback-2026-07-01' as never],
      invocationKwargs: { fallbacks: 'default' },
    }),
    maxRetries: MAX_RETRIES,
    clientOptions: { timeout: CLAUDE_TIMEOUT_MS },
  });
}

export interface ChatModels {
  primary: BaseChatModel;
  /** Answers when the primary is rate-limited for long or failing. */
  fallback: BaseChatModel | null;
}

/**
 * The models behind the booking assistant: Groq first and Claude as the fallback, or whichever
 * one has a key. Null when neither key is set (the assistant is then off). Tests and evals
 * inject their own models.
 */
export function createChatModels(env: Env): ChatModels | null {
  const groq = env.GROQ_API_KEY ? createGroq({ ...env, GROQ_API_KEY: env.GROQ_API_KEY }) : null;
  const claude = env.ANTHROPIC_API_KEY
    ? createClaude({ ...env, ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY })
    : null;
  if (groq) return { primary: groq, fallback: claude };
  if (claude) return { primary: claude, fallback: null };
  return null;
}

/** The model id a chat model was built with, for logs and turn results. */
export const modelName = (model: BaseChatModel) =>
  (model as unknown as { model?: string }).model ?? model._llmType();

/** How long Groq asks us to wait in a 429 ("try again in 742.5ms" / "11.565s" / "1m2.5s"). */
export function rateLimitWaitMs(error: unknown): number | null {
  if (!error || typeof error !== 'object' || (error as { status?: unknown }).status !== 429) {
    return null;
  }
  const text = String((error as Error).message);
  const ms = /try again in ([\d.]+)ms/i.exec(text);
  if (ms) return Math.ceil(Number(ms[1]));
  const match = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(text);
  if (!match) return null;
  return Math.ceil((Number(match[1] ?? 0) * 60 + Number(match[2])) * 1000);
}

/**
 * Runs a model call; on a short per-minute rate limit, waits as asked and tries again (up to
 * three times, 30 s in total).
 * Longer waits (or daily limits) fail at once so the patient gets the fallback reply quickly.
 */
export async function withRateLimitRetry<T>(
  call: () => Promise<T>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  maxWaitMs = MAX_RATE_LIMIT_WAIT_MS,
): Promise<T> {
  let waited = 0;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await call();
    } catch (error) {
      const wait = rateLimitWaitMs(error);
      if (wait === null || attempt >= MAX_RATE_LIMIT_RETRIES || waited + wait > maxWaitMs) {
        throw error;
      }
      waited += wait + 250;
      await sleep(wait + 250);
    }
  }
}

const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError';

/**
 * Calls the primary model and, when it fails, the fallback. A short per-minute rate limit is
 * waited out; a long one (Groq's daily limit) pauses the primary until it resets, so later calls
 * go straight to the fallback instead of failing first.
 */
export function createModelRouter(deps: {
  models: ChatModels;
  logger: Logger;
  /** Total wait for the primary's rate limits when there is no fallback (evals allow more). */
  rateLimitWaitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}) {
  const { models, logger } = deps;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const primaryName = modelName(models.primary);
  let primaryPausedUntil = 0;

  return {
    /** Invokes the tool-bound model; returns the reply and the model that wrote it. */
    async invoke(tools: StructuredToolInterface[], messages: BaseMessage[]) {
      const primary = models.primary.bindTools!(tools);
      const fallback = models.fallback?.bindTools!(tools);
      const viaFallback = async () => ({
        message: await fallback!.invoke(messages),
        model: modelName(models.fallback!),
      });

      if (fallback && now() < primaryPausedUntil) return viaFallback();
      try {
        const message = await withRateLimitRetry(
          () => primary.invoke(messages),
          sleep,
          fallback ? SHORT_WAIT_WITH_FALLBACK_MS : (deps.rateLimitWaitMs ?? MAX_RATE_LIMIT_WAIT_MS),
        );
        return { message, model: primaryName };
      } catch (error) {
        if (!fallback || isAbort(error)) throw error;
        const wait = rateLimitWaitMs(error);
        const status = (error as { status?: unknown }).status;
        if (wait !== null || status === 429) {
          primaryPausedUntil = now() + (wait ?? DEFAULT_PAUSE_MS);
        } else if (status === 401 || status === 403) {
          primaryPausedUntil = now() + AUTH_ERROR_PAUSE_MS;
        }
        logger.warn(
          {
            primary: primaryName,
            fallback: modelName(models.fallback!),
            status,
            pausedForMs: wait,
          },
          'primary model unavailable; answering with the fallback',
        );
        return viaFallback();
      }
    },
  };
}

export type ModelRouter = ReturnType<typeof createModelRouter>;
