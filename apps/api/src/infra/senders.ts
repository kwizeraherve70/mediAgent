import type { Env } from '@/config/env';
import type { Logger } from '@/lib/logger';

import { createLogMailer, createLogSmsSender, type Mailer, type SmsSender } from './messaging';
import { createPindoSmsSender } from './pindo-sms';
import { createResendMailer } from './resend-mailer';

/** Picks the SMS and email providers from the environment (log senders unless configured). */
export function createSenders(env: Env, logger: Logger): { sms: SmsSender; mailer: Mailer } {
  const revealContent = env.NODE_ENV !== 'production';
  const sms =
    env.SMS_PROVIDER === 'pindo' && env.PINDO_API_TOKEN
      ? createPindoSmsSender({ apiToken: env.PINDO_API_TOKEN, senderId: env.SMS_SENDER_ID })
      : createLogSmsSender(logger, { revealContent });
  const mailer =
    env.EMAIL_PROVIDER === 'resend' && env.RESEND_API_KEY
      ? createResendMailer({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM })
      : createLogMailer(logger, { revealContent });
  return { sms, mailer };
}
