import { createApp } from '@/app';
import { loadEnv } from '@/config/env';
import { createDatabase, pingDatabase } from '@/infra/database';
import { createLogMailer, createLogSmsSender } from '@/infra/messaging';
import { createRedis, pingRedis } from '@/infra/redis';
import { createRedisRateLimiter } from '@/infra/redis-rate-limiter';
import { startHoldSweeper } from '@/jobs/expire-holds';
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
    // Dev senders log messages; real providers arrive in Phase 5.
    sms: createLogSmsSender(logger, { revealContent: !isProduction }),
    mailer: createLogMailer(logger, { revealContent: !isProduction }),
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

  const stopHoldSweeper = startHoldSweeper(prisma, logger);

  const server = app.listen(env.API_PORT, () => {
    logger.info(`API listening on http://localhost:${env.API_PORT}/api/v1`);
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutting down');
    stopHoldSweeper();
    server.close(() => {
      void Promise.allSettled([prisma.$disconnect(), redis.quit()]).then(() => process.exit(0));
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
