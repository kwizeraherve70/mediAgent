import { deliveryErrorFromNetwork, deliveryErrorFromStatus, type Mailer } from './messaging';

const RESEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

/** Resend email sender (plain-text messages). */
export function createResendMailer(options: { apiKey: string; from: string }): Mailer {
  return {
    async send({ to, subject, text }) {
      let response: Response;
      try {
        response = await fetch(RESEND_URL, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ from: options.from, to: [to], subject, text }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        throw deliveryErrorFromNetwork('Resend', error);
      }
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 200);
        throw deliveryErrorFromStatus('Resend', response.status, detail);
      }
      const data = (await response.json().catch(() => ({}))) as { id?: unknown };
      return { providerMessageId: typeof data.id === 'string' ? data.id : null };
    },
  };
}
