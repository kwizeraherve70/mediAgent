import nodemailer from 'nodemailer';

import { DeliveryError, type Mailer } from './messaging';

export interface SmtpOptions {
  host: string;
  port: number;
  /** true for implicit TLS (port 465); false uses STARTTLS when the server offers it (587). */
  secure: boolean;
  user?: string | undefined;
  password?: string | undefined;
  from: string;
}

/** Fields Nodemailer attaches to its errors (see NodemailerError in nodemailer's own types). */
interface SmtpError {
  code?: string;
  responseCode?: number;
  permanent?: boolean;
  message?: string;
}

/**
 * Whether retrying this message can help. A server that refused the message for good (5xx) or an
 * invalid address is permanent. Connection, TLS, and authentication failures are not: they are
 * fixed by the server coming back or by correcting the configuration, after which the queued
 * messages go out by themselves.
 */
export function isPermanentSmtpError(error: SmtpError): boolean {
  if (error.code === 'EAUTH' || error.code === 'ENOAUTH') return false;
  if (error.code === 'EENVELOPE' && error.responseCode === undefined) return true;
  return error.permanent === true;
}

/** Sends plain-text email through any SMTP server (Gmail, Brevo, Mailgun, Resend SMTP, Mailpit…). */
export function createSmtpMailer(options: SmtpOptions): Mailer {
  const transport = nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    ...(options.user && { auth: { user: options.user, pass: options.password ?? '' } }),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

  return {
    async send({ to, subject, text }) {
      try {
        const info = await transport.sendMail({ from: options.from, to, subject, text });
        return { providerMessageId: info.messageId ?? null };
      } catch (raw) {
        const error = (typeof raw === 'object' && raw !== null ? raw : {}) as SmtpError;
        const detail = [error.code, error.responseCode].filter(Boolean).join(' ');
        const message = `SMTP ${detail ? `${detail}: ` : ''}${error.message ?? String(raw)}`;
        throw new DeliveryError(message.slice(0, 300), isPermanentSmtpError(error));
      }
    },
  };
}
