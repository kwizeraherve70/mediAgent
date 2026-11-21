import type { Logger } from '@/lib/logger';
import { maskEmail, maskPhone } from '@/lib/mask';

export interface SmsSender {
  send(to: string, body: string): Promise<void>;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

/**
 * Development senders: write messages to the log instead of a provider.
 * Real providers (SMS, Resend) arrive in Phase 5 behind the same interfaces.
 * Message bodies contain one-time codes and links, so they are only logged outside production.
 */
export function createLogSmsSender(logger: Logger, options: { revealContent: boolean }): SmsSender {
  return {
    async send(to, body) {
      logger.info(
        { to: maskPhone(to), ...(options.revealContent && { body }) },
        'sms (dev sender — not delivered)',
      );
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
    },
  };
}
