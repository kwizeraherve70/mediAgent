import type { Env } from '@/config/env';
import type { Logger } from '@/lib/logger';

import { createLogMailer, type Mailer } from './messaging';
import { createSmtpMailer } from './smtp-mailer';

/** Picks the email transport from the environment: SMTP when configured, otherwise the log. */
export function createMailer(env: Env, logger: Logger): Mailer {
  if (env.EMAIL_PROVIDER === 'smtp' && env.SMTP_HOST) {
    return createSmtpMailer({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      user: env.SMTP_USER,
      password: env.SMTP_PASSWORD,
      from: env.EMAIL_FROM,
    });
  }
  return createLogMailer(logger, { revealContent: env.NODE_ENV !== 'production' });
}
