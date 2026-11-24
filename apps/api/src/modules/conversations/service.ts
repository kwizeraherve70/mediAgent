import type {
  ConversationModel as Conversation,
  Locale,
  MessageModel as Message,
  Prisma,
  PrismaClient,
} from '@mediagent/db';
import {
  HANDOFF_REASONS,
  type ChatConversationDto,
  type ChatMessageDto,
  type ConversationEvent,
  type HandoffReason,
  type InboxConversationDetailDto,
  type InboxView,
  type ReviewFlag,
} from '@mediagent/shared';

import type { Clock } from '@/lib/clock';
import { randomToken, sha256 } from '@/lib/crypto';
import { AppError } from '@/lib/errors';
import type { AuditLogger } from '@/modules/audit/service';

import { noConversationEvents, type ConversationEvents } from './events';
import { toInboxConversationDto, toInboxMessageDto } from './inbox-dto';
import { createConversationsRepo, type NewMessage } from './repo';

export { HANDOFF_REASONS, type HandoffReason };

/** How much history a caller gets by default (the chat window, the agent's context). */
export const DEFAULT_HISTORY_LIMIT = 50;
/** How much of a conversation the inbox shows. */
const INBOX_HISTORY_LIMIT = 200;

/** Longest an assistant turn may hold the conversation before another message can start one. */
const TURN_LOCK_SECONDS = 120;

/** The English text stored with each SYSTEM line (the apps show their own translation). */
const EVENT_TEXT: Record<ConversationEvent, string> = {
  STAFF_JOINED: 'A receptionist joined the conversation.',
  STAFF_LEFT: 'The receptionist handed the conversation back to the assistant.',
  CLOSED: 'The conversation was closed.',
};

export function toChatConversationDto(c: Conversation): ChatConversationDto {
  return {
    id: c.id,
    state: c.state,
    locale: c.locale,
    signedIn: c.patientId !== null,
    handoffRequested: c.handoffReason !== null,
  };
}

export function toChatMessageDto(m: Message): ChatMessageDto {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    createdAt: m.createdAt.toISOString(),
    ...(m.role === 'SYSTEM' && m.event && { event: m.event }),
  };
}

const notFound = () => new AppError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found');
const closedError = () => new AppError('CONVERSATION_CLOSED', 409, 'This conversation is closed');

/** Inbox view → filter. `attention` also sorts emergencies first (see listInbox). */
const VIEW_FILTER: Record<InboxView, Prisma.ConversationWhereInput> = {
  attention: {
    OR: [{ state: 'HUMAN' }, { state: 'AI', handoffReason: { not: null } }],
  },
  recent: { state: { not: 'CLOSED' } },
  review: { reviewFlag: { not: null }, reviewedAt: null },
  closed: { state: 'CLOSED' },
};

/** A staff member acting on a conversation (from the tenant context). */
export interface StaffActor {
  hospitalId: string;
  userId: string;
}

/**
 * Conversations with the booking assistant: who owns them, their messages, and their state.
 * Channel-agnostic; the web chat, WhatsApp and voice adapters all go through here, and so does
 * the reception inbox (take over, reply, hand back, close, review). Every change is published to
 * `events` after it commits, for the live streams.
 */
export function createConversationsService(deps: {
  prisma: PrismaClient;
  clock: Clock;
  events?: ConversationEvents;
  audit?: AuditLogger;
}) {
  const { prisma, clock } = deps;
  const events = deps.events ?? noConversationEvents;
  const repo = createConversationsRepo(prisma);

  async function get(hospitalId: string, id: string): Promise<Conversation> {
    const conversation = await repo.findById(hospitalId, id);
    if (!conversation) throw notFound();
    return conversation;
  }

  const changed = (hospitalId: string, conversationId: string) =>
    events.publish({ kind: 'conversation', hospitalId, conversationId });
  const added = (message: Message) =>
    events.publish({
      kind: 'message',
      hospitalId: message.hospitalId,
      conversationId: message.conversationId,
      messageId: message.id,
    });

  const audited = (actor: StaffActor, action: string, conversationId: string, metadata = {}) =>
    deps.audit?.record({
      action,
      actorType: 'USER',
      actorId: actor.userId,
      hospitalId: actor.hospitalId,
      entityType: 'conversation',
      entityId: conversationId,
      metadata,
    });

  /** Explains why a staff state change did not apply. */
  async function refuse(actor: StaffActor, id: string, expected: 'AI' | 'HUMAN'): Promise<never> {
    const conversation = await get(actor.hospitalId, id);
    if (conversation.state === 'CLOSED') throw closedError();
    if (expected === 'AI' && conversation.assignedUserId !== actor.userId) {
      throw new AppError(
        'CONVERSATION_ASSIGNED',
        409,
        'Another receptionist is already handling this conversation',
      );
    }
    throw new AppError(
      'NOT_TAKEN_OVER',
      409,
      'The assistant is handling this conversation; take it over first',
    );
  }

  /** Adds a message inside a transaction and moves the last-activity time. */
  async function insertMessage(
    tx: Prisma.TransactionClient,
    hospitalId: string,
    id: string,
    message: NewMessage,
  ) {
    const txRepo = createConversationsRepo(tx);
    const at = clock();
    const created = await txRepo.addMessage(hospitalId, id, message, at);
    await txRepo.update(hospitalId, id, { lastMessageAt: at });
    return created;
  }

  /** Staff state change + its SYSTEM line, in one transaction, then published and audited. */
  async function staffTransition(
    actor: StaffActor,
    id: string,
    change: {
      from: Prisma.ConversationWhereInput;
      data: Prisma.ConversationUncheckedUpdateManyInput;
      event: ConversationEvent;
      action: string;
      expected: 'AI' | 'HUMAN';
    },
  ) {
    const message = await prisma.$transaction(async (tx) => {
      const txRepo = createConversationsRepo(tx);
      const applied = await txRepo.transition(actor.hospitalId, id, change.from, change.data);
      if (!applied) return null;
      return insertMessage(tx, actor.hospitalId, id, {
        role: 'SYSTEM',
        content: EVENT_TEXT[change.event],
        event: change.event,
        authorUserId: actor.userId,
      });
    });
    if (!message) return refuse(actor, id, change.expected);
    added(message);
    changed(actor.hospitalId, id);
    await audited(actor, change.action, id);
    return message;
  }

  return {
    get,

    /**
     * Starts a web chat. Returns the visitor token once — the browser keeps it and sends it with
     * every message; only its hash is stored.
     */
    async startWeb(hospitalId: string, options: { locale: Locale; patientId?: string }) {
      if (options.patientId && !(await repo.patientExists(hospitalId, options.patientId))) {
        throw new AppError('PATIENT_NOT_FOUND', 404, 'Patient not found');
      }
      const visitorToken = randomToken();
      const now = clock();
      const conversation = await repo.create({
        hospitalId,
        channel: 'WEB',
        locale: options.locale,
        patientId: options.patientId ?? null,
        visitorTokenHash: sha256(visitorToken),
        lastMessageAt: now,
        createdAt: now,
      });
      changed(hospitalId, conversation.id);
      return { conversation, visitorToken };
    },

    /** The web chat a visitor token belongs to, in this hospital only. */
    findByVisitorToken: (hospitalId: string, visitorToken: string) =>
      repo.findByVisitorTokenHash(hospitalId, sha256(visitorToken)),

    /** Links the chat to the patient once they verify their email in it. */
    async attachPatient(hospitalId: string, id: string, patientId: string) {
      const conversation = await get(hospitalId, id);
      if (conversation.patientId === patientId) return conversation;
      if (conversation.patientId) {
        throw new AppError(
          'CONVERSATION_OWNED',
          409,
          'This conversation belongs to another patient',
        );
      }
      if (!(await repo.patientExists(hospitalId, patientId))) {
        throw new AppError('PATIENT_NOT_FOUND', 404, 'Patient not found');
      }
      await repo.update(hospitalId, id, { patientId });
      changed(hospitalId, id);
      return { ...conversation, patientId };
    },

    /** Appends a message and moves the conversation's last-activity time. */
    async addMessage(hospitalId: string, id: string, message: NewMessage) {
      const content = message.content.trim();
      if (!content) throw new AppError('MESSAGE_EMPTY', 400, 'A message cannot be empty');
      const created = await prisma.$transaction(async (tx) => {
        const conversation = await createConversationsRepo(tx).findById(hospitalId, id);
        if (!conversation) throw notFound();
        if (conversation.state === 'CLOSED') throw closedError();
        return insertMessage(tx, hospitalId, id, { ...message, content });
      });
      added(created);
      return created;
    },

    /** The latest messages, oldest first. */
    history: async (hospitalId: string, id: string, limit = DEFAULT_HISTORY_LIMIT) => {
      await get(hospitalId, id);
      return repo.listRecentMessages(hospitalId, id, limit);
    },

    /** One message of this hospital, for a live stream. */
    message: (hospitalId: string, id: string) => repo.findMessage(hospitalId, id),

    /**
     * Flags the conversation for the receptionist inbox. The assistant keeps answering until a
     * staff member takes over. The first reason is kept, except that an emergency always
     * replaces a milder one so the inbox shows it.
     */
    async flagForHandoff(hospitalId: string, id: string, reason: HandoffReason) {
      const conversation = await get(hospitalId, id);
      const keep =
        conversation.handoffReason &&
        (conversation.handoffReason === 'EMERGENCY' || reason !== 'EMERGENCY');
      if (keep) return conversation;
      await repo.update(hospitalId, id, { handoffReason: reason });
      changed(hospitalId, id);
      return { ...conversation, handoffReason: reason };
    },

    /**
     * Flags the conversation for a staff review of the assistant's work (a guardrail fired, a
     * turn failed). An unreviewed flag is kept; a new event after a review flags it again.
     */
    async flagForReview(hospitalId: string, id: string, flag: ReviewFlag) {
      const applied = await repo.transition(
        hospitalId,
        id,
        { OR: [{ reviewFlag: null }, { reviewedAt: { not: null } }] },
        { reviewFlag: flag, reviewedAt: null, reviewedByUserId: null },
      );
      if (applied) changed(hospitalId, id);
    },

    /**
     * One assistant turn at a time per conversation. Returns a release function, or null when
     * another turn is still running.
     */
    async lockTurn(hospitalId: string, id: string): Promise<(() => Promise<void>) | null> {
      const now = clock();
      const until = new Date(now.getTime() + TURN_LOCK_SECONDS * 1000);
      if (!(await repo.tryLockTurn(hospitalId, id, now, until))) return null;
      return async () => {
        await repo.update(hospitalId, id, { turnLockedUntil: null });
      };
    },

    patientName: (hospitalId: string, patientId: string) => repo.patientName(hospitalId, patientId),

    // ---------- Reception inbox ----------

    /** A view of the inbox. In `attention`, emergencies come first, then waiting, then handled. */
    async listInbox(hospitalId: string, view: InboxView) {
      const rows = await repo.listInbox(hospitalId, VIEW_FILTER[view]);
      const items = rows.map(toInboxConversationDto);
      if (view !== 'attention') return items;
      const rank = (c: (typeof items)[number]) =>
        c.handoffReason === 'EMERGENCY' ? 0 : c.state === 'AI' ? 1 : 2;
      return items
        .map((c, index) => ({ c, index }))
        .sort((a, b) => rank(a.c) - rank(b.c) || a.index - b.index)
        .map(({ c }) => c);
    },

    async inboxConversation(hospitalId: string, id: string) {
      const row = await repo.findInboxConversation(hospitalId, id);
      if (!row) throw notFound();
      return toInboxConversationDto(row);
    },

    async inboxDetail(hospitalId: string, id: string): Promise<InboxConversationDetailDto> {
      const row = await repo.findInboxConversation(hospitalId, id);
      if (!row) throw notFound();
      const messages = await repo.listInboxMessages(hospitalId, id, INBOX_HISTORY_LIMIT);
      return {
        conversation: toInboxConversationDto(row),
        messages: messages.map(toInboxMessageDto),
      };
    },

    async inboxMessage(hospitalId: string, id: string) {
      const row = await repo.findInboxMessage(hospitalId, id);
      return row ? toInboxMessageDto(row) : null;
    },

    /** A receptionist takes over: the assistant stops answering until they hand it back. */
    async takeOver(actor: StaffActor, id: string) {
      const current = await get(actor.hospitalId, id);
      if (current.state === 'HUMAN' && current.assignedUserId === actor.userId) return current;
      await staffTransition(actor, id, {
        from: { state: 'AI' },
        data: { state: 'HUMAN', assignedUserId: actor.userId },
        event: 'STAFF_JOINED',
        action: 'conversation.takeover',
        expected: 'AI',
      });
      return get(actor.hospitalId, id);
    },

    /**
     * Back to the assistant. Any desk member may do it (a colleague may have left); the handoff
     * request counts as answered.
     */
    async handBack(actor: StaffActor, id: string) {
      await staffTransition(actor, id, {
        from: { state: 'HUMAN' },
        data: { state: 'AI', assignedUserId: null, handoffReason: null },
        event: 'STAFF_LEFT',
        action: 'conversation.handback',
        expected: 'HUMAN',
      });
      return get(actor.hospitalId, id);
    },

    /** Closes the conversation for good; the patient can start a new one. */
    async closeByStaff(actor: StaffActor, id: string) {
      const message = await prisma.$transaction(async (tx) => {
        const txRepo = createConversationsRepo(tx);
        const open = await txRepo.findById(actor.hospitalId, id);
        if (!open) throw notFound();
        if (open.state === 'CLOSED') return null;
        // The line goes in first: a closed conversation takes no more messages.
        const line = await insertMessage(tx, actor.hospitalId, id, {
          role: 'SYSTEM',
          content: EVENT_TEXT.CLOSED,
          event: 'CLOSED',
          authorUserId: actor.userId,
        });
        const applied = await txRepo.transition(
          actor.hospitalId,
          id,
          { state: open.state },
          { state: 'CLOSED', closedAt: clock(), handoffReason: null, turnLockedUntil: null },
        );
        if (!applied) throw new AppError('BUSY', 503, 'The conversation changed; try again');
        return line;
      });
      if (!message) throw closedError();
      added(message);
      changed(actor.hospitalId, id);
      await audited(actor, 'conversation.close', id);
      return get(actor.hospitalId, id);
    },

    /** A receptionist's reply. Only the one who took the conversation over may write. */
    async sendStaffMessage(actor: StaffActor, id: string, text: string) {
      const content = text.trim();
      if (!content) throw new AppError('MESSAGE_EMPTY', 400, 'A message cannot be empty');
      const created = await prisma.$transaction(async (tx) => {
        const conversation = await createConversationsRepo(tx).findById(actor.hospitalId, id);
        if (!conversation) throw notFound();
        if (conversation.state === 'CLOSED') throw closedError();
        if (conversation.state !== 'HUMAN') {
          throw new AppError(
            'NOT_TAKEN_OVER',
            409,
            'The assistant is handling this conversation; take it over first',
          );
        }
        if (conversation.assignedUserId !== actor.userId) {
          throw new AppError(
            'CONVERSATION_ASSIGNED',
            409,
            'Another receptionist is handling this conversation',
          );
        }
        return insertMessage(tx, actor.hospitalId, id, {
          role: 'STAFF',
          content,
          authorUserId: actor.userId,
        });
      });
      added(created);
      return created;
    },

    /** Marks the assistant's flagged work as reviewed. */
    async markReviewed(actor: StaffActor, id: string) {
      const applied = await repo.transition(
        actor.hospitalId,
        id,
        { reviewFlag: { not: null }, reviewedAt: null },
        { reviewedAt: clock(), reviewedByUserId: actor.userId },
      );
      if (!applied) {
        await get(actor.hospitalId, id);
        throw new AppError('NOTHING_TO_REVIEW', 409, 'This conversation has nothing to review');
      }
      changed(actor.hospitalId, id);
      await audited(actor, 'conversation.reviewed', id);
      return get(actor.hospitalId, id);
    },
  };
}

export type ConversationsService = ReturnType<typeof createConversationsService>;
