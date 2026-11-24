import { ChatAnthropic } from '@langchain/anthropic';
import { HumanMessage } from '@langchain/core/messages';
import { ChatGroq } from '@langchain/groq';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';

import { loadEnv } from '@/config/env';

import { ScriptedChatModel, say } from '../../test/scripted-model';

import {
  createChatModels,
  createModelRouter,
  modelName,
  rateLimitWaitMs,
  withRateLimitRetry,
} from './llm';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
};

describe('createChatModels', () => {
  const env = (extra: Record<string, string> = {}) => loadEnv({ ...base, ...extra });

  it('switches the assistant off without a Groq or Anthropic key', () => {
    expect(createChatModels(env())).toBeNull();
  });

  it('uses Groq alone with only a Groq key (no network call is made here)', () => {
    const models = createChatModels(
      env({ GROQ_API_KEY: 'gsk_test', GROQ_MODEL: 'openai/gpt-oss-20b' }),
    )!;
    expect(models.primary).toBeInstanceOf(ChatGroq);
    expect(modelName(models.primary)).toBe('openai/gpt-oss-20b');
    expect(models.fallback).toBeNull();
  });

  it('puts Groq first and Claude as the fallback when both keys are set', () => {
    const models = createChatModels(
      env({ GROQ_API_KEY: 'gsk_test', ANTHROPIC_API_KEY: 'sk-ant-test' }),
    )!;
    expect(models.primary).toBeInstanceOf(ChatGroq);
    expect(models.fallback).toBeInstanceOf(ChatAnthropic);
    expect(modelName(models.fallback!)).toBe('claude-haiku-5-5');
  });

  it('uses Claude alone with only an Anthropic key', () => {
    const models = createChatModels(
      env({ ANTHROPIC_API_KEY: 'sk-ant-test', ANTHROPIC_MODEL: 'claude-sonnet-5-5' }),
    )!;
    expect(models.primary).toBeInstanceOf(ChatAnthropic);
    expect(modelName(models.primary)).toBe('claude-sonnet-5-5');
    expect(models.fallback).toBeNull();
  });

  it('asks Claude Haiku 5.5 for low effort, room for thinking, and no sampling settings', () => {
    const claude = createChatModels(env({ ANTHROPIC_API_KEY: 'sk-ant-test' }))!
      .primary as ChatAnthropic;
    const params = claude.invocationParams({}) as unknown as Record<string, unknown>;
    expect(params).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 4096,
      output_config: { effort: 'low' },
    });
    expect(params).not.toHaveProperty('temperature');
    expect(params.thinking).toBeUndefined(); // omitted = adaptive
    expect(params.fallbacks).toBeUndefined(); // Haiku 5.5 has no server-side refusal fallback
    expect(params.betas ?? []).not.toContain('server-side-fallback-2026-07-01');
  });

  it('adds server-side refusal fallbacks for models that support them', () => {
    const claude = createChatModels(
      env({ ANTHROPIC_API_KEY: 'sk-ant-test', ANTHROPIC_MODEL: 'claude-opus-5-5' }),
    )!.primary as ChatAnthropic;
    const params = claude.invocationParams({}) as unknown as Record<string, unknown>;
    expect(params.fallbacks).toBe('default');
    expect(params.betas).toContain('server-side-fallback-2026-07-01');
  });

  it('defaults to gpt-oss-120b and claude-haiku-5-5', () => {
    expect(env().GROQ_MODEL).toBe('openai/gpt-oss-120b');
    expect(env().ANTHROPIC_MODEL).toBe('claude-haiku-5-5');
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

describe('createModelRouter', () => {
  const limited = (message: string) => Object.assign(new Error(message), { status: 429 });
  const logger = pino({ level: 'silent' });

  function setup(primarySteps: (Error | ReturnType<typeof say>)[], withFallback = true) {
    let clock = 1_000_000;
    const waits: number[] = [];
    const primary = new ScriptedChatModel(primarySteps);
    const fallback = new ScriptedChatModel();
    const router = createModelRouter({
      models: { primary, fallback: withFallback ? fallback : null },
      logger,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    return {
      primary,
      fallback,
      waits,
      advance: (ms: number) => (clock += ms),
      ask: () => router.invoke([], [new HumanMessage('hi')]),
    };
  }

  it('uses the primary when it answers', async () => {
    const r = setup([say('from groq')]);
    const { message, model } = await r.ask();
    expect(message.content).toBe('from groq');
    expect(model).toBe('scripted');
    expect(r.fallback.calls).toHaveLength(0);
  });

  it('waits out a short per-minute limit instead of switching', async () => {
    const r = setup([limited('Please try again in 742.5ms.'), say('from groq')]);
    expect((await r.ask()).message.content).toBe('from groq');
    expect(r.waits).toEqual([993]);
    expect(r.fallback.calls).toHaveLength(0);
  });

  it("switches on Groq's daily limit, and skips Groq until it resets", async () => {
    const r = setup([
      limited('Rate limit reached ... tokens per day (TPD) ... Please try again in 11m33.36s.'),
      say('groq again'),
    ]);
    r.fallback.push(say('from claude'), say('claude again'));
    expect((await r.ask()).message.content).toBe('from claude');
    expect(r.waits).toEqual([]); // no point waiting 11 minutes

    expect((await r.ask()).message.content).toBe('claude again');
    expect(r.primary.calls).toHaveLength(1); // not even tried while paused

    r.advance(12 * 60_000);
    expect((await r.ask()).message.content).toBe('groq again');
  });

  it('switches on other primary failures without pausing it', async () => {
    const r = setup([new Error('503 upstream'), say('groq back')]);
    r.fallback.push(say('from claude'));
    expect((await r.ask()).message.content).toBe('from claude');
    expect((await r.ask()).message.content).toBe('groq back');
  });

  it('skips a primary whose key is rejected for 5 minutes', async () => {
    const r = setup([
      Object.assign(new Error('Invalid API Key'), { status: 401 }),
      say('groq fixed'),
    ]);
    r.fallback.push(say('claude 1'), say('claude 2'));
    expect((await r.ask()).message.content).toBe('claude 1');
    expect((await r.ask()).message.content).toBe('claude 2');
    expect(r.primary.calls).toHaveLength(1);
    r.advance(5 * 60_000 + 1);
    expect((await r.ask()).message.content).toBe('groq fixed');
  });

  it('without a fallback, waits longer and then gives up', async () => {
    const r = setup([limited('Please try again in 7m30s.')], false);
    await expect(r.ask()).rejects.toThrow(/try again/);
  });

  it('does not swallow an aborted turn', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const r = setup([abort]);
    await expect(r.ask()).rejects.toThrow('aborted');
    expect(r.fallback.calls).toHaveLength(0);
  });
});
