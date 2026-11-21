import type { ActorType, Prisma } from '@mediagent/db';

import type { Logger } from '@/lib/logger';

import type { createAuditRepo } from './repo';

export interface AuditEntry {
  action: string;
  actorType: ActorType;
  actorId?: string | null;
  hospitalId?: string | null;
  entityType?: string;
  entityId?: string;
  metadata?: Prisma.InputJsonValue;
  ip?: string | undefined;
}

export interface AuditLogger {
  record(entry: AuditEntry): Promise<void>;
}

/** Writes audit entries. A failed write is logged loudly but never fails the user's request. */
export function createAuditLogger(
  repo: ReturnType<typeof createAuditRepo>,
  logger: Logger,
): AuditLogger {
  return {
    async record(entry) {
      try {
        await repo.insert({ ...entry, ip: entry.ip ?? null });
      } catch (error) {
        logger.error({ err: error, action: entry.action }, 'failed to write audit log');
      }
    },
  };
}
