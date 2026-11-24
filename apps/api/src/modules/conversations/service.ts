import type {
  ConversationModel as Conversation,
  Locale,
  MessageModel as Message,
  PrismaClient,
} from '@mediagent/db';
import type { ChatConversationDto, ChatMessageDto } from '@mediagent/shared';

import type { Clock } from '@/lib/clock';
import { randomToken, sha256 } from '@/lib/crypto';
import { AppError } from '@/lib/errors';

import { createConversationsRepo, type NewMessage } from './repo';

/** How much history a caller gets by default (the chat window, the agent's context). */
export const DEFAULT_HISTORY_LIMIT = 50;

/** Why a conversation was flagged for a human. Stored as text so new reasons need no migration. */
export const HANDOFF_REASONS = [
  'EMERGENCY',
  'PATIENT_REQUEST',
  'OUT_OF_SCOPE',
  'LOW_CONFIDENCE',
] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

/** Longest an assistant turn may hold the conversation before another message can start one. */
const TURN_LOCK_SECONDS = 120;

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
  return { id: m.id, role: m.role, content: m.content, createdAt: m.createdAt.toISOString() };
}

const notFound = () => new AppError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found');

/**
 * Conversations with the booking assistant: who owns them, their messages, and their state.
 * Channel-agnostic; the web chat, WhatsApp and voice adapters all go through here.
 */
export function createConversationsService(deps: { prisma: PrismaClient; clock: Clock }) {
  const { prisma, clock } = deps;
  const repo = createConversationsRepo(prisma);

  async function get(hospitalId: string, id: string): Promise<Conversation> {
    const conversation = await repo.findById(hospitalId, id);
    if (!conversation) throw notFound();
    return conversation;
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
      return { ...conversation, patientId };
    },

    /** Appends a message and moves the conversation's last-activity time. */
    async addMessage(hospitalId: string, id: string, message: NewMessage) {
      const content = message.content.trim();
      if (!content) throw new AppError('MESSAGE_EMPTY', 400, 'A message cannot be empty');
      return prisma.$transaction(async (tx) => {
        const txRepo = createConversationsRepo(tx);
        const conversation = await txRepo.findById(hospitalId, id);
        if (!conversation) throw notFound();
        if (conversation.state === 'CLOSED') {
          throw new AppError('CONVERSATION_CLOSED', 409, 'This conversation is closed');
        }
        const at = clock();
        const created = await txRepo.addMessage(hospitalId, id, { ...message, content }, at);
        await txRepo.update(hospitalId, id, { lastMessageAt: at });
        return created;
      });
    },

    /** The latest messages, oldest first. */
    history: async (hospitalId: string, id: string, limit = DEFAULT_HISTORY_LIMIT) => {
      await get(hospitalId, id);
      return repo.listRecentMessages(hospitalId, id, limit);
    },

    /**
     * Flags the conversation for the receptionist inbox. The assistant keeps answering until a
     * staff member takes over (Phase 7). The first reason is kept, except that an emergency always
     * replaces a milder one so the inbox shows it.
     */
    async flagForHandoff(hospitalId: string, id: string, reason: HandoffReason) {
      const conversation = await get(hospitalId, id);
      const keep =
        conversation.handoffReason &&
        (conversation.handoffReason === 'EMERGENCY' || reason !== 'EMERGENCY');
      if (keep) return conversation;
      await repo.update(hospitalId, id, { handoffReason: reason });
      return { ...conversation, handoffReason: reason };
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

    async close(hospitalId: string, id: string) {
      await get(hospitalId, id);
      await repo.update(hospitalId, id, { state: 'CLOSED', closedAt: clock() });
    },
  };
}

export type ConversationsService = ReturnType<typeof createConversationsService>;
