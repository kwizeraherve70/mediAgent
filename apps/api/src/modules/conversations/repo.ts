import type { MessageRole, Prisma, PrismaClient } from '@mediagent/db';

type Db = PrismaClient | Prisma.TransactionClient;

export interface NewMessage {
  role: MessageRole;
  content: string;
  toolCalls?: Prisma.InputJsonValue;
  authorUserId?: string;
  /** Guardrail (ASSISTANT) or event (SYSTEM) code. */
  event?: string;
}

/** What the inbox list shows of a conversation. */
export const inboxConversationInclude = {
  patient: { select: { id: true, fullName: true, email: true } },
  assignedUser: { select: { id: true, fullName: true } },
  messages: {
    select: { role: true, content: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
  },
} satisfies Prisma.ConversationInclude;
export type InboxConversationRow = Prisma.ConversationGetPayload<{
  include: typeof inboxConversationInclude;
}>;

export const inboxMessageInclude = {
  authorUser: { select: { id: true, fullName: true } },
} satisfies Prisma.MessageInclude;
export type InboxMessageRow = Prisma.MessageGetPayload<{ include: typeof inboxMessageInclude }>;

/** Most conversations an inbox view lists at once. */
const INBOX_LIMIT = 100;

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
          event: message.event,
          createdAt: at,
        },
      }),

    /** Compare-and-set on the state; true when this call made the change. */
    transition: async (
      hospitalId: string,
      id: string,
      where: Prisma.ConversationWhereInput,
      data: Prisma.ConversationUncheckedUpdateManyInput,
    ) =>
      (await db.conversation.updateMany({ where: { ...where, id, hospitalId }, data })).count === 1,

    findInboxConversation: (hospitalId: string, id: string) =>
      db.conversation.findFirst({ where: { id, hospitalId }, include: inboxConversationInclude }),

    listInbox: (hospitalId: string, where: Prisma.ConversationWhereInput) =>
      db.conversation.findMany({
        where: { ...where, hospitalId },
        include: inboxConversationInclude,
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        take: INBOX_LIMIT,
      }),

    findInboxMessage: (hospitalId: string, id: string) =>
      db.message.findFirst({ where: { id, hospitalId }, include: inboxMessageInclude }),

    findMessage: (hospitalId: string, id: string) =>
      db.message.findFirst({ where: { id, hospitalId } }),

    /** The latest `limit` messages with their authors, oldest first. */
    listInboxMessages: async (hospitalId: string, conversationId: string, limit: number) =>
      (
        await db.message.findMany({
          where: { hospitalId, conversationId },
          include: inboxMessageInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: limit,
        })
      ).reverse(),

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
