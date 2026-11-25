import { loadEnv } from '@/config/env';
import { createDatabase } from '@/infra/database';
import { createMailer } from '@/infra/mailer';
import { createPaymentGatewayFromEnv } from '@/infra/payments';
import { createQueues } from '@/infra/queues';
import { createWhatsAppSender } from '@/infra/whatsapp';
import { startBackgroundJobs } from '@/jobs/background';
import { systemClock } from '@/lib/clock';
import { createLogger } from '@/lib/logger';

/**
 * Standalone worker process (notifications, reminders, outbox relay, hold sweeper).
 * Run it next to API processes started with RUN_WORKERS=false. Several can run at once.
 */
async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env);
  const prisma = createDatabase(env.DATABASE_URL);
  const mailer = createMailer(env, logger);
  const connection = { redisUrl: env.REDIS_URL, prefix: 'mediagent' };
  const queues = createQueues(connection, logger);

  const stop = await startBackgroundJobs({
    connection,
    queues,
    prisma,
    mailer,
    whatsapp: createWhatsAppSender(env, logger),
    payments: createPaymentGatewayFromEnv(env, logger),
    clock: systemClock,
    logger,
    webUrl: env.WEB_URL,
  });
  logger.info({ email: env.EMAIL_PROVIDER }, 'workers started');

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'stopping workers');
    void stop()
      .then(() => Promise.allSettled([queues.close(), prisma.$disconnect()]))
      .then(() => process.exit(0));
    setTimeout(() => process.exit(1), 15_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
