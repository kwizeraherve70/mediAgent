import { Prisma, type PrismaClient } from '@mediagent/db';

import type { Clock } from '@/lib/clock';
import type { Logger } from '@/lib/logger';

const DAY_MS = 86_400_000;
/** Conversations deleted per statement, so one night's backlog never holds a long lock. */
const BATCH = 500;

export interface RetentionResult {
  hospitalId: string;
  conversations: number;
  notifications: number;
  auditEntries: number;
}

/**
 * Applies each hospital's retention periods (Law No. 058/2021): assistant conversations (with
 * their messages and the agent's checkpoints) after their last message, the notification log,
 * and the audit log. Appointments, patients and consent records are not touched here — patients
 * are erased on request (patients service). Safe to run any number of times.
 */
export function createRetentionService(deps: {
  prisma: PrismaClient;
  clock: Clock;
  logger: Logger;
}) {
  const { prisma, logger } = deps;

  async function deleteConversations(hospitalId: string, before: Date): Promise<number> {
    let total = 0;
    for (;;) {
      const batch = await prisma.conversation.findMany({
        where: { hospitalId, lastMessageAt: { lt: before } },
        select: { id: true },
        take: BATCH,
      });
      if (batch.length === 0) return total;
      const ids = batch.map((c) => c.id);
      const threads = ids.map(String);
      // The agent's working state lives in LangGraph's own schema, keyed by the conversation id.
      for (const table of ['checkpoint_writes', 'checkpoint_blobs', 'checkpoints']) {
        await prisma.$executeRaw`DELETE FROM ${Prisma.raw(`langgraph.${table}`)} WHERE thread_id IN (${Prisma.join(threads)})`.catch(
          (error: unknown) => {
            // The schema exists only once the agent has run; nothing to delete otherwise.
            if (!String(error).includes('does not exist')) throw error;
          },
        );
      }
      const { count } = await prisma.conversation.deleteMany({
        where: { id: { in: ids }, hospitalId },
      });
      total += count;
      if (batch.length < BATCH) return total;
    }
  }

  return {
    async apply(): Promise<RetentionResult[]> {
      const now = deps.clock().getTime();
      const hospitals = await prisma.hospital.findMany({
        select: {
          id: true,
          chatRetentionDays: true,
          notificationRetentionDays: true,
          auditRetentionDays: true,
        },
      });
      const results: RetentionResult[] = [];
      for (const h of hospitals) {
        const conversations = await deleteConversations(
          h.id,
          new Date(now - h.chatRetentionDays * DAY_MS),
        );
        const notifications = (
          await prisma.notification.deleteMany({
            where: {
              hospitalId: h.id,
              createdAt: { lt: new Date(now - h.notificationRetentionDays * DAY_MS) },
              // A message still waiting to go out is never dropped.
              status: { not: 'QUEUED' },
            },
          })
        ).count;
        const auditEntries = (
          await prisma.auditLog.deleteMany({
            where: {
              hospitalId: h.id,
              createdAt: { lt: new Date(now - h.auditRetentionDays * DAY_MS) },
            },
          })
        ).count;
        if (conversations || notifications || auditEntries) {
          logger.info(
            { hospitalId: h.id, conversations, notifications, auditEntries },
            'retention applied',
          );
        }
        results.push({ hospitalId: h.id, conversations, notifications, auditEntries });
      }
      return results;
    },
  };
}

export type RetentionService = ReturnType<typeof createRetentionService>;
