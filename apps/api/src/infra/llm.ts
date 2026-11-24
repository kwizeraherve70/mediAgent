import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatGroq } from '@langchain/groq';

import type { Env } from '@/config/env';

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

/**
 * The chat model behind the booking assistant, or null when no Groq key is configured (the
 * assistant is then switched off). Tests and evals inject their own model instead.
 */
export function createChatModel(env: Env): BaseChatModel | null {
  if (!env.GROQ_API_KEY) return null;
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
