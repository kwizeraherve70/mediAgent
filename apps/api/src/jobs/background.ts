import type { PrismaClient } from '@mediagent/db';

import type { Mailer } from '@/infra/messaging';
import type { QueueConnection, Queues } from '@/infra/queues';
import type { WhatsAppSender } from '@/infra/whatsapp';
import type { Clock } from '@/lib/clock';
import type { Logger } from '@/lib/logger';
import { createNotificationDelivery } from '@/modules/notifications/delivery.service';
import { createNotificationDispatcher } from '@/modules/notifications/dispatch.service';
import { createOutboxRelay } from '@/modules/notifications/relay.service';
import { createRetentionService } from '@/modules/retention/service';

import { startWorkers, type WorkerDeps } from './workers';

export interface BackgroundDeps {
  connection: QueueConnection;
  queues: Queues;
  prisma: PrismaClient;
  mailer: Mailer;
  /** WhatsApp template notifications (log sender in development). */
  whatsapp?: WhatsAppSender | null;
  clock: Clock;
  logger: Logger;
  webUrl: string;
  tuning?: Pick<WorkerDeps, 'backoffBaseMs' | 'relayEveryMs' | 'sweepEveryMs'>;
}

/** Wires the notification pipeline (relay → queue → delivery) and starts its workers. */
export function startBackgroundJobs(deps: BackgroundDeps): Promise<() => Promise<void>> {
  const { prisma, queues, clock, logger } = deps;
  return startWorkers({
    retention: createRetentionService({
      prisma: deps.prisma,
      clock: deps.clock,
      logger: deps.logger,
    }),
    connection: deps.connection,
    queues,
    prisma,
    clock,
    logger,
    relay: createOutboxRelay({ prisma, queue: queues.notifications, clock, logger }),
    delivery: createNotificationDelivery({
      prisma,
      mailer: deps.mailer,
      whatsapp: deps.whatsapp ?? null,
      clock,
      logger,
      webUrl: deps.webUrl,
    }),
    dispatcher: createNotificationDispatcher({
      prisma,
      queue: queues.notifications,
      clock,
      logger,
    }),
    ...deps.tuning,
  });
}
