import type { MessageRole, Prisma, PrismaClient } from '@mediagent/db';

type Db = PrismaClient | Prisma.TransactionClient;

export interface NewMessage {
  role: MessageRole;
  content: string;
  toolCalls?: Prisma.InputJsonValue;
  authorUserId?: string;
}

/** Conversation queries. Every query filters by hospitalId (Invariant 4). */
export function createConversationsRepo(db: Db) {
  return {
    create: (data: Prisma.ConversationUncheckedCreateInput) => db.conversation.create({ data }),

    findById: (hospitalId: string, id: string) =>
      db.conversation.findFirst({ where: { id, hospitalId } }),

    findByVisitorTokenHash: (hospitalId: string, visitorTokenHash: string) =>
      db.conversation.findFirst({ where: { hospitalId, visitorTokenHash } }),

    update: (hospitalId: string, id: string, data: Prisma.ConversationUncheckedUpdateManyInput) =>
      db.conversation.updateMany({ where: { id, hospitalId }, data }),

    /** Compare-and-set: takes the turn lock if it is free or expired. */
    tryLockTurn: async (hospitalId: string, id: string, now: Date, until: Date) =>
      (
        await db.conversation.updateMany({
          where: {
            id,
            hospitalId,
            OR: [{ turnLockedUntil: null }, { turnLockedUntil: { lte: now } }],
          },
          data: { turnLockedUntil: until },
        })
      ).count === 1,

    patientName: async (hospitalId: string, patientId: string) =>
      (
        await db.patient.findFirst({
          where: { id: patientId, hospitalId },
          select: { fullName: true },
        })
      )?.fullName ?? null,

    patientExists: async (hospitalId: string, patientId: string) =>
      (await db.patient.count({ where: { id: patientId, hospitalId } })) > 0,

    addMessage: (hospitalId: string, conversationId: string, message: NewMessage, at: Date) =>
      db.message.create({
        data: {
          hospitalId,
          conversationId,
          role: message.role,
          content: message.content,
          toolCalls: message.toolCalls,
          authorUserId: message.authorUserId,
          createdAt: at,
        },
      }),

    /** The latest `limit` messages, oldest first. */
    listRecentMessages: async (hospitalId: string, conversationId: string, limit: number) =>
      (
        await db.message.findMany({
          where: { hospitalId, conversationId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: limit,
        })
      ).reverse(),
  };
}

export type ConversationsRepo = ReturnType<typeof createConversationsRepo>;
