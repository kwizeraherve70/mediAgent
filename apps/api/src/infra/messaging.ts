import type { Logger } from '@/lib/logger';
import { maskEmail, maskPhone } from '@/lib/mask';

/** What a provider returns for an accepted message. */
export interface SendReceipt {
  providerMessageId: string | null;
}

export interface SmsSender {
  send(to: string, body: string): Promise<SendReceipt>;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(message: EmailMessage): Promise<SendReceipt>;
}

/**
 * A provider refused or failed to take a message. `permanent` means retrying can't help (bad number,
 * rejected sender, invalid key); otherwise the worker retries with backoff.
 */
export class DeliveryError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
  ) {
    super(message);
    this.name = 'DeliveryError';
  }
}

/** Maps an HTTP status from a provider: 4xx is permanent except timeouts and rate limits. */
export function deliveryErrorFromStatus(
  provider: string,
  status: number,
  detail = '',
): DeliveryError {
  const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429;
  return new DeliveryError(
    `${provider} responded ${status}${detail ? `: ${detail}` : ''}`,
    permanent,
  );
}

/** Network failures and timeouts are always worth retrying. */
export function deliveryErrorFromNetwork(provider: string, error: unknown): DeliveryError {
  const reason = error instanceof Error ? error.message : String(error);
  return new DeliveryError(`${provider} unreachable: ${reason}`, false);
}

/**
 * Development senders: write messages to the log instead of a provider. Used when no provider is
 * configured (SMS_PROVIDER / EMAIL_PROVIDER = log). Message bodies contain one-time codes and links,
 * so they are only logged outside production.
 */
export function createLogSmsSender(logger: Logger, options: { revealContent: boolean }): SmsSender {
  return {
    async send(to, body) {
      logger.info(
        { to: maskPhone(to), ...(options.revealContent && { body }) },
        'sms (dev sender — not delivered)',
      );
      return { providerMessageId: null };
    },
  };
}

export function createLogMailer(logger: Logger, options: { revealContent: boolean }): Mailer {
  return {
    async send({ to, subject, text }) {
      logger.info(
        { to: maskEmail(to), subject, ...(options.revealContent && { text }) },
        'email (dev mailer — not delivered)',
      );
      return { providerMessageId: null };
    },
  };
}
