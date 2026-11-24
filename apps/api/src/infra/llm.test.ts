import { ChatGroq } from '@langchain/groq';
import { describe, expect, it } from 'vitest';

import { loadEnv } from '@/config/env';

import { createChatModel, rateLimitWaitMs, withRateLimitRetry } from './llm';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
};

describe('createChatModel', () => {
  it('switches the assistant off when no Groq key is set', () => {
    expect(createChatModel(loadEnv(base))).toBeNull();
  });

  it('uses Groq with the configured model (no network call is made here)', () => {
    const model = createChatModel(
      loadEnv({ ...base, GROQ_API_KEY: 'gsk_test', GROQ_MODEL: 'openai/gpt-oss-20b' }),
    );
    expect(model).toBeInstanceOf(ChatGroq);
    expect((model as ChatGroq).model).toBe('openai/gpt-oss-20b');
  });

  it('defaults to gpt-oss-120b', () => {
    expect(loadEnv(base).GROQ_MODEL).toBe('openai/gpt-oss-120b');
  });
});

describe('withRateLimitRetry', () => {
  const limited = (message: string) => Object.assign(new Error(message), { status: 429 });

  it('reads the wait Groq asks for', () => {
    expect(rateLimitWaitMs(limited('Please try again in 11.565s.'))).toBe(11_565);
    expect(rateLimitWaitMs(limited('Please try again in 1m2.5s.'))).toBe(62_500);
    expect(rateLimitWaitMs(limited('Please try again in 742.5ms. Need more tokens?'))).toBe(743);
    expect(rateLimitWaitMs(new Error('Please try again in 3s'))).toBeNull(); // not a 429
  });

  it('waits once for a short per-minute limit, then retries', async () => {
    const waits: number[] = [];
    let calls = 0;
    const result = await withRateLimitRetry(
      async () => {
        calls += 1;
        if (calls === 1) throw limited('Please try again in 2s.');
        return 'ok';
      },
      async (ms) => {
        waits.push(ms);
      },
    );
    expect(result).toBe('ok');
    expect(waits).toEqual([2_250]);
  });

  it('retries up to three times while the waits fit in 30 seconds', async () => {
    let calls = 0;
    const waits: number[] = [];
    const result = await withRateLimitRetry(
      async () => {
        calls += 1;
        if (calls <= 3) throw limited('Please try again in 742.5ms.');
        return 'ok';
      },
      async (ms) => {
        waits.push(ms);
      },
    );
    expect(result).toBe('ok');
    expect(waits).toEqual([993, 993, 993]);

    calls = 0;
    await expect(
      withRateLimitRetry(
        async () => {
          calls += 1;
          throw limited('Please try again in 20s.');
        },
        async () => undefined,
      ),
    ).rejects.toThrow(); // a second 20 s wait would pass the 30 s budget
    expect(calls).toBe(2);
  });

  it('gives up at once on long waits', async () => {
    const error = limited('Please try again in 7m30s.');
    await expect(
      withRateLimitRetry(
        async () => {
          throw error;
        },
        async () => undefined,
      ),
    ).rejects.toBe(error);
  });
});
