import { z } from 'zod';

import { type LOCALES } from '../constants/locales';

import { CHAT_MESSAGE_MAX_LENGTH, type ChatRole } from './chat';

/** Why the assistant asked for a person. EMERGENCY always wins over a milder reason. */
export const HANDOFF_REASONS = [
  'EMERGENCY',
  'PATIENT_REQUEST',
  'OUT_OF_SCOPE',
  'LOW_CONFIDENCE',
  /** WhatsApp: several patient records share the sender's number. */
  'IDENTITY_UNCLEAR',
  /** WhatsApp: a message arrived while the assistant is switched off. */
  'ASSISTANT_UNAVAILABLE',
  /** Voice: the caller speaks a language the phone line does not support yet (Kinyarwanda). */
  'LANGUAGE_UNSUPPORTED',
] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

/** Why a conversation is waiting for a staff review of the assistant's work. */
export const REVIEW_FLAGS = [
  'EMERGENCY',
  'UNSAFE_REPLY_REPLACED',
  'BOOKING_CLAIM_REPLACED',
  'TURN_FAILED',
] as const;
export type ReviewFlag = (typeof REVIEW_FLAGS)[number];

/** Events recorded as SYSTEM lines in a conversation (the UI shows them translated). */
export const CONVERSATION_EVENTS = ['STAFF_JOINED', 'STAFF_LEFT', 'CLOSED', 'CALL_ENDED'] as const;
export type ConversationEvent = (typeof CONVERSATION_EVENTS)[number];

/**
 * Inbox views:
 * - attention: a receptionist was asked for, or is handling it (emergencies first)
 * - recent: every open conversation, latest activity first (watching the assistant)
 * - review: flagged by a guardrail and not reviewed yet
 * - closed
 */
export const INBOX_VIEWS = ['attention', 'recent', 'review', 'closed'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

export const listInboxQuerySchema = z.object({
  view: z.enum(INBOX_VIEWS).default('attention'),
});
export type ListInboxQuery = z.infer<typeof listInboxQuerySchema>;

export const linkConversationPatientSchema = z.object({ patientId: z.uuid() });
export type LinkConversationPatientInput = z.infer<typeof linkConversationPatientSchema>;

export const staffChatMessageSchema = z.object({
  text: z.string().trim().min(1).max(CHAT_MESSAGE_MAX_LENGTH),
});
export type StaffChatMessageInput = z.infer<typeof staffChatMessageSchema>;

// ---------- DTOs ----------

export interface InboxPersonDto {
  id: string;
  name: string;
}

export interface InboxConversationDto {
  id: string;
  state: 'AI' | 'HUMAN' | 'CLOSED';
  channel: 'WEB' | 'WHATSAPP' | 'VOICE';
  locale: (typeof LOCALES)[number];
  /** Null while the visitor has not verified their email. The name is null until given. */
  patient: { id: string; name: string | null; email: string | null } | null;
  handoffReason: HandoffReason | null;
  /** WhatsApp: the patient's number (E.164). */
  contactPhone: string | null;
  /**
   * WhatsApp: free-form replies are allowed until this time (24 h after the patient's last
   * message); after it only templates. Null for other channels.
   */
  replyWindowClosesAt: string | null;
  assignedTo: InboxPersonDto | null;
  reviewFlag: ReviewFlag | null;
  reviewedAt: string | null;
  lastMessageAt: string;
  createdAt: string;
  /** The latest line, shortened, for the list. */
  lastMessage: { role: ChatRole; content: string } | null;
}

/** One tool the assistant ran while writing a message (the audit view). */
export interface InboxToolCallDto {
  name: string;
  args: unknown;
  ok: boolean;
  error?: string;
}

export interface InboxMessageDto {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  /** The staff member who wrote a STAFF message. */
  author: InboxPersonDto | null;
  toolCalls: InboxToolCallDto[];
  /** ASSISTANT: the guardrail that wrote or replaced it. SYSTEM: the event it records. */
  event: ReviewFlag | ConversationEvent | null;
  /** Why the line did not reach the patient's channel (WhatsApp send error). */
  deliveryError: string | null;
}

export interface InboxConversationDetailDto {
  conversation: InboxConversationDto;
  messages: InboxMessageDto[];
}

/**
 * Server-sent events of `GET /hospitals/:id/conversations/events`. The stream closes by itself
 * after a while; the client reconnects (with a fresh access token) and refetches.
 */
export type InboxStreamEvent =
  | { type: 'ready' }
  | { type: 'conversation'; conversation: InboxConversationDto }
  | { type: 'message'; conversationId: string; message: InboxMessageDto };
