import { createApp } from '@/app';
import { loadEnv } from '@/config/env';
import { createDatabase, pingDatabase } from '@/infra/database';
import { createQueues } from '@/infra/queues';
import { createRedis, pingRedis } from '@/infra/redis';
import { createRedisRateLimiter } from '@/infra/redis-rate-limiter';
import { createSenders } from '@/infra/senders';
import { startBackgroundJobs } from '@/jobs/background';
import { systemClock } from '@/lib/clock';
import { createTokenSigner } from '@/lib/jwt';
import { createLogger } from '@/lib/logger';

/** Composition root: the only place real infrastructure is created and wired. */
async function main(): Promise<void> {
  const env = loadEnv();
  const isProduction = env.NODE_ENV === 'production';
  const logger = createLogger(env);
  const prisma = createDatabase(env.DATABASE_URL);
  const redis = createRedis(env.REDIS_URL, logger);
  const { sms, mailer } = createSenders(env, logger);
  const connection = { redisUrl: env.REDIS_URL, prefix: 'mediagent' };
  const queues = createQueues(connection, logger);

  const app = createApp({
    logger,
    prisma,
    corsOrigins: env.CORS_ORIGINS,
    clock: systemClock,
    signer: createTokenSigner({
      secret: env.JWT_ACCESS_SECRET,
      issuer: 'mediagent-api',
      accessTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
    }),
    rateLimiter: createRedisRateLimiter(redis),
    sms,
    mailer,
    notificationQueue: queues.notifications,
    signalOutbox: queues.signalOutbox,
    config: {
      webUrl: env.WEB_URL,
      secureCookies: isProduction,
      refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
    },
    healthChecks: {
      database: () => pingDatabase(prisma),
      redis: () => pingRedis(redis),
    },
  });

  // In development the workers share the API process; production can run `worker.ts` separately.
  // They start in the background: the API serves bookings even while Redis is still unreachable.
  let stopWorkers: () => Promise<void> = async () => undefined;
  if (env.RUN_WORKERS) {
    startBackgroundJobs({
      connection,
      queues,
      prisma,
      sms,
      mailer,
      clock: systemClock,
      logger,
      webUrl: env.WEB_URL,
    })
      .then((stop) => {
        stopWorkers = stop;
        logger.info('workers started');
      })
      .catch((error: unknown) => logger.error({ err: error }, 'workers failed to start'));
  }

  const server = app.listen(env.API_PORT, () => {
    logger.info(
      { workers: env.RUN_WORKERS, sms: env.SMS_PROVIDER, email: env.EMAIL_PROVIDER },
      `API listening on http://localhost:${env.API_PORT}/api/v1`,
    );
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutting down');
    server.close(() => {
      void stopWorkers()
        .then(() => Promise.allSettled([queues.close(), prisma.$disconnect(), redis.quit()]))
        .then(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
