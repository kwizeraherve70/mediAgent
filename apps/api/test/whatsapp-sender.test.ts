import { describe, expect, it } from 'vitest';

import { loadEnv } from '@/config/env';
import { createCloudWhatsAppSender, WHATSAPP_TEXT_MAX, WhatsAppError } from '@/infra/whatsapp';

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fn, calls, body: (i = 0) => JSON.parse(String(calls[i]?.init.body)) };
}

const sender = (f: ReturnType<typeof fakeFetch>) =>
  createCloudWhatsAppSender({ accessToken: 'token-1', graphVersion: 'v27.0', fetchFn: f.fn });

describe('WhatsApp Cloud API sender', () => {
  it('sends text from the hospital number, with the token, and returns the wamid', async () => {
    const f = fakeFetch(200, { messages: [{ id: 'wamid.ABC' }] });
    const receipt = await sender(f).sendText({
      from: '1234567890',
      to: '+250788123456',
      body: 'x'.repeat(WHATSAPP_TEXT_MAX + 10),
    });
    expect(receipt).toEqual({ providerMessageId: 'wamid.ABC' });
    expect(f.calls[0]?.url).toBe('https://graph.facebook.com/v27.0/1234567890/messages');
    expect((f.calls[0]?.init.headers as Record<string, string>).Authorization).toBe(
      'Bearer token-1',
    );
    expect(f.body()).toMatchObject({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '+250788123456',
      type: 'text',
      text: { preview_url: false },
    });
    expect(f.body().text.body).toHaveLength(WHATSAPP_TEXT_MAX);
  });

  it('sends a template with positional body parameters', async () => {
    const f = fakeFetch(200, { messages: [{ id: 'wamid.T' }] });
    await sender(f).sendTemplate({
      from: '1',
      to: '+250788123456',
      name: 'appointment_reminder',
      language: 'rw_RW',
      parameters: ['Amina', 'Tue 2026-11-24 09:00'],
    });
    expect(f.body()).toMatchObject({
      type: 'template',
      template: {
        name: 'appointment_reminder',
        language: { code: 'rw_RW' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Amina' },
              { type: 'text', text: 'Tue 2026-11-24 09:00' },
            ],
          },
        ],
      },
    });
  });

  it('addresses a user known only by BSUID with `recipient` instead of `to`', async () => {
    const f = fakeFetch(200, { messages: [{ id: 'wamid.B' }] });
    await sender(f).sendText({ from: '1', to: 'RW.13491208655302741918', body: 'hi' });
    expect(f.body()).toMatchObject({ recipient: 'RW.13491208655302741918' });
    expect(f.body()).not.toHaveProperty('to');
  });

  it('marks a message read', async () => {
    const f = fakeFetch(200, { success: true });
    await sender(f).markRead('1', 'wamid.IN');
    expect(f.body()).toEqual({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: 'wamid.IN',
    });
  });

  it('classifies errors: closed window and bad requests are permanent, limits are retried', async () => {
    const closed = fakeFetch(400, {
      error: {
        code: 131047,
        message: 'Re-engagement message',
        error_data: { details: 'More than 24 hours' },
      },
    });
    const error = await sender(closed)
      .sendText({ from: '1', to: '+250788123456', body: 'hi' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WhatsAppError);
    expect(error).toMatchObject({ permanent: true, code: 131047, windowClosed: true });

    const limited = fakeFetch(400, { error: { code: 130429, message: 'Rate limit hit' } });
    await expect(
      sender(limited).sendText({ from: '1', to: '+250788123456', body: 'hi' }),
    ).rejects.toMatchObject({ permanent: false, code: 130429 });

    const down = fakeFetch(503, {});
    await expect(
      sender(down).sendText({ from: '1', to: '+250788123456', body: 'hi' }),
    ).rejects.toMatchObject({ permanent: false });

    const offline = createCloudWhatsAppSender({
      accessToken: 't',
      graphVersion: 'v27.0',
      fetchFn: (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
    });
    await expect(
      offline.sendText({ from: '1', to: '+250788123456', body: 'hi' }),
    ).rejects.toMatchObject({ permanent: false, code: null });
  });
});

describe('WhatsApp env', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    REDIS_URL: 'redis://localhost:6379',
    JWT_ACCESS_SECRET: 'x'.repeat(40),
  };

  it('treats empty values as not set and defaults to the log sender', () => {
    const env = loadEnv({ ...base, WHATSAPP_ACCESS_TOKEN: '', WHATSAPP_APP_SECRET: '' });
    expect(env.WHATSAPP_PROVIDER).toBe('log');
    expect(env.WHATSAPP_ACCESS_TOKEN).toBeUndefined();
    expect(env.WHATSAPP_GRAPH_VERSION).toBe('v27.0');
  });

  it('needs a token to send through the Cloud API', () => {
    expect(() => loadEnv({ ...base, WHATSAPP_PROVIDER: 'cloud' })).toThrow(/WHATSAPP_ACCESS_TOKEN/);
  });
});
