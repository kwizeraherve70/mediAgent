import type { Logger } from '@/lib/logger';
import { maskEmail } from '@/lib/mask';

/** What the email server returns for an accepted message. */
export interface SendReceipt {
  providerMessageId: string | null;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/** The only outbound channel for now: login codes, staff emails, and patient notifications. */
export interface Mailer {
  send(message: EmailMessage): Promise<SendReceipt>;
}

/**
 * The email server refused or failed to take a message. `permanent` means retrying this message
 * can't help (the address doesn't exist, the server refused it for good); otherwise the worker
 * retries with backoff.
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

/**
 * Development mailer: writes messages to the log instead of sending them (EMAIL_PROVIDER=log).
 * Message bodies contain one-time codes and links, so they are only logged outside production.
 */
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
