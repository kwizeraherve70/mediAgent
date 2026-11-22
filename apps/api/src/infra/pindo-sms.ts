import { deliveryErrorFromNetwork, deliveryErrorFromStatus, type SmsSender } from './messaging';

const PINDO_URL = 'https://api.pindo.io/v1/sms/';
const TIMEOUT_MS = 10_000;

/**
 * Pindo (Rwanda) SMS sender, per https://docs.pindo.ai/docs/messaging/send-sms (checked 2026-11-22):
 * `POST /v1/sms/` with a Bearer token and `{ to: "+2507…", text, sender }`; success is 201 with
 * `sms_id`. Invalid numbers and unsupported countries/telcos come back as 409 and a bad token as 401,
 * which `deliveryErrorFromStatus` treats as permanent. The sender ID (max 11 characters) must be
 * approved in the Pindo dashboard first. Not yet exercised against a live account.
 */
export function createPindoSmsSender(options: { apiToken: string; senderId: string }): SmsSender {
  return {
    async send(to, body) {
      let response: Response;
      try {
        response = await fetch(PINDO_URL, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.apiToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ to, text: body, sender: options.senderId }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        throw deliveryErrorFromNetwork('Pindo', error);
      }
      if (!response.ok) {
        throw deliveryErrorFromStatus('Pindo', response.status, await safeText(response));
      }
      const data = (await response.json().catch(() => ({}))) as { sms_id?: unknown };
      return { providerMessageId: data.sms_id == null ? null : String(data.sms_id) };
    },
  };
}

async function safeText(response: Response): Promise<string> {
  return (await response.text().catch(() => '')).slice(0, 200);
}
