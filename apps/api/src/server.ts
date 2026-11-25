import { createAgent, type Agent } from '@/agent/graph';
import { createAgentServices } from '@/agent/services';
import { createApp } from '@/app';
import type { WhatsAppChannel } from '@/channels/whatsapp';
import { loadEnv } from '@/config/env';
import { createCheckpointer, type Checkpointer } from '@/infra/checkpointer';
import { createDatabase, pingDatabase } from '@/infra/database';
import { createChatModels, modelName } from '@/infra/llm';
import { createMailer } from '@/infra/mailer';
import { createPaymentGatewayFromEnv } from '@/infra/payments';
import { createQueues } from '@/infra/queues';
import { createRedis, pingRedis } from '@/infra/redis';
import { createRedisConversationEvents } from '@/infra/redis-conversation-events';
import { createRedisRateLimiter } from '@/infra/redis-rate-limiter';
import { createSentry } from '@/infra/sentry';
import { createTracing } from '@/infra/tracing';
import { createWhatsAppSender } from '@/infra/whatsapp';
import { startBackgroundJobs } from '@/jobs/background';
import { systemClock } from '@/lib/clock';
import { createTokenSigner } from '@/lib/jwt';
import { createLogger } from '@/lib/logger';

/** Composition root: the only place real infrastructure is created and wired. */
async function main(): Promise<void> {
  const env = loadEnv();
  const isProduction = env.NODE_ENV === 'production';
  const logger = createLogger(env);
  const sentry = createSentry(env);
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'unhandled rejection');
    sentry?.capture(reason);
  });
  const prisma = createDatabase(env.DATABASE_URL);
  const redis = createRedis(env.REDIS_URL, logger);
  const mailer = createMailer(env, logger);
  const connection = { redisUrl: env.REDIS_URL, prefix: 'mediagent' };
  const queues = createQueues(connection, logger);
  // Live chat and inbox updates, shared by every API process over Redis pub/sub.
  const conversationEvents = createRedisConversationEvents(redis, logger);
  const whatsappSender = createWhatsAppSender(env, logger);
  const payments = createPaymentGatewayFromEnv(env, logger);
  let whatsapp: WhatsAppChannel | null = null;

  // The booking assistant runs with a Groq and/or Anthropic key (Groq first, Claude as the
  // fallback); without either, manual booking still works.
  const models = createChatModels(env);
  const tracing = models ? createTracing(env) : null;
  let checkpointer: Checkpointer | null = null;
  let agent: Agent | null = null;
  if (models) {
    checkpointer = await createCheckpointer(env.DATABASE_URL);
    agent = createAgent({
      models,
      services: createAgentServices({
        prisma,
        clock: systemClock,
        logger,
        signalOutbox: queues.signalOutbox,
        events: conversationEvents,
      }),
      checkpointer: checkpointer.saver,
      logger,
      clock: systemClock,
      tracing,
    });
  }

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
    rateLimiter:
      env.RATE_LIMITS === 'off'
        ? { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) }
        : createRedisRateLimiter(redis),
    mailer,
    notificationQueue: queues.notifications,
    signalOutbox: queues.signalOutbox,
    agent,
    conversationEvents,
    ...(sentry && { reportError: sentry.capture }),
    voice: {
      webhookSecret: env.VAPI_WEBHOOK_SECRET,
      llmApiKey: env.VAPI_LLM_API_KEY,
      publicApiUrl: env.PUBLIC_API_URL,
      voice: { provider: env.VAPI_VOICE_PROVIDER, voiceId: env.VAPI_VOICE_ID },
      transcriber: {
        provider: env.VAPI_TRANSCRIBER_PROVIDER,
        model: env.VAPI_TRANSCRIBER_MODEL,
        language: env.VAPI_TRANSCRIBER_LANGUAGE,
      },
    },
    payments: { gateway: payments, webhookSecret: env.PAYPACK_WEBHOOK_SECRET },
    whatsapp: {
      sender: whatsappSender,
      appSecret: env.WHATSAPP_APP_SECRET,
      verifyToken: env.WHATSAPP_VERIFY_TOKEN,
      register: (channel) => {
        whatsapp = channel;
      },
    },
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
      mailer,
      whatsapp: whatsappSender,
      payments,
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

  // Answers WhatsApp messages left unanswered when a process stopped mid-turn.
  const whatsappSweep = setInterval(() => {
    whatsapp
      ?.sweep()
      .catch((error: unknown) => logger.error({ err: error }, 'whatsapp sweep failed'));
  }, 60_000);
  whatsappSweep.unref();

  const server = app.listen(env.API_PORT, () => {
    logger.info(
      {
        workers: env.RUN_WORKERS,
        email: env.EMAIL_PROVIDER,
        assistant: models ? modelName(models.primary) : 'off',
        fallback: models?.fallback ? modelName(models.fallback) : 'none',
        tracing: tracing ? 'langfuse' : 'off',
        errors: sentry ? 'sentry' : 'logs only',
        payments: `${env.PAYMENTS_PROVIDER}${env.PAYMENTS_PROVIDER === 'paypack' && !env.PAYPACK_WEBHOOK_SECRET ? ' (webhook off: polling)' : ''}`,
        voice: env.VAPI_WEBHOOK_SECRET && env.PUBLIC_API_URL ? 'vapi' : 'off',
        whatsapp: `${env.WHATSAPP_PROVIDER}${env.WHATSAPP_APP_SECRET ? '' : ' (webhook off: no app secret)'}`,
      },
      `API listening on http://localhost:${env.API_PORT}/api/v1`,
    );
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutting down');
    clearInterval(whatsappSweep);
    server.close(() => {
      void stopWorkers()
        .then(() =>
          Promise.allSettled([
            queues.close(),
            conversationEvents.close(),
            prisma.$disconnect(),
            redis.quit(),
            checkpointer?.close(),
            tracing?.shutdown(),
            sentry?.flush(),
          ]),
        )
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
