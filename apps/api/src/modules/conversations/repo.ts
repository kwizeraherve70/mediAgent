import type { MessageRole, Prisma, PrismaClient } from '@mediagent/db';

type Db = PrismaClient | Prisma.TransactionClient;

export interface NewMessage {
  role: MessageRole;
  content: string;
  toolCalls?: Prisma.InputJsonValue;
  authorUserId?: string;
  /** Guardrail (ASSISTANT) or event (SYSTEM) code. */
  event?: string;
  /** The channel's message id (WhatsApp wamid). */
  externalId?: string;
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

    /** A call id is unique across hospitals (Vapi's). */
    findByExternalCallId: (externalCallId: string) =>
      db.conversation.findUnique({ where: { externalCallId } }),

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
          externalId: message.externalId,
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

    /** A channel message id is unique across hospitals (Meta's wamid). */
    findMessageByExternalId: (externalId: string) =>
      db.message.findUnique({ where: { externalId } }),

    updateMessage: (hospitalId: string, id: string, data: Prisma.MessageUncheckedUpdateManyInput) =>
      db.message.updateMany({ where: { id, hospitalId }, data }),

    /** The open WhatsApp conversation with this number, else with this BSUID. */
    findOpenWhatsApp: async (
      hospitalId: string,
      contact: { phone: string | null; userId: string | null },
    ) => {
      const open = { hospitalId, channel: 'WHATSAPP' as const, state: { not: 'CLOSED' as const } };
      const byPhone = contact.phone
        ? await db.conversation.findFirst({ where: { ...open, contactPhone: contact.phone } })
        : null;
      if (byPhone || !contact.userId) return byPhone;
      return db.conversation.findFirst({ where: { ...open, contactUserId: contact.userId } });
    },

    /** WhatsApp gave the user a new BSUID (number or username change). */
    remapWhatsAppUser: async (previous: string, next: string) => {
      await db.conversation.updateMany({
        where: { contactUserId: previous, state: { not: 'CLOSED' } },
        data: { contactUserId: next },
      });
      await db.patient.updateMany({
        where: { whatsappUserId: previous },
        data: { whatsappUserId: next },
      });
    },

    /** Messages after `after` (exclusive), oldest first. */
    listMessagesSince: (hospitalId: string, conversationId: string, after: Date | null) =>
      db.message.findMany({
        where: { hospitalId, conversationId, ...(after && { createdAt: { gt: after } }) },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),

    /** When the assistant or a receptionist last answered. */
    lastAnswerAt: async (hospitalId: string, conversationId: string) =>
      (
        await db.message.findFirst({
          where: { hospitalId, conversationId, role: { in: ['ASSISTANT', 'STAFF'] } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { createdAt: true },
        })
      )?.createdAt ?? null,

    /**
     * WhatsApp conversations the assistant still owes an answer: its turn, the patient wrote
     * last, more than `quietSince` ago, and no turn is running (a process died mid-turn).
     */
    listUnansweredWhatsApp: (quietSince: Date, now: Date, limit: number) =>
      db.conversation.findMany({
        where: {
          channel: 'WHATSAPP',
          state: 'AI',
          lastPatientMessageAt: { lte: quietSince, gte: db.conversation.fields.lastMessageAt },
          OR: [{ turnLockedUntil: null }, { turnLockedUntil: { lte: now } }],
        },
        select: { id: true, hospitalId: true },
        take: limit,
      }),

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
