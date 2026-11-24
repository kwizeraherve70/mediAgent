import { z } from 'zod';

import { LOCALES } from '../constants/locales';

import type { AppointmentDto } from './appointments';

/** Longest patient message the assistant accepts. */
export const CHAT_MESSAGE_MAX_LENGTH = 1000;

/** The web chat proves it owns a conversation with this header (before the patient signs in). */
export const VISITOR_TOKEN_HEADER = 'x-visitor-token';

export const startChatSchema = z.object({
  locale: z.enum(LOCALES).default('en'),
});
export type StartChatInput = z.input<typeof startChatSchema>;

export const sendChatMessageSchema = z.object({
  text: z.string().trim().min(1).max(CHAT_MESSAGE_MAX_LENGTH),
});
export type SendChatMessageInput = z.infer<typeof sendChatMessageSchema>;

// ---------- DTOs ----------
export type ChatRole = 'PATIENT' | 'ASSISTANT' | 'STAFF' | 'SYSTEM';

export interface ChatMessageDto {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  /** SYSTEM lines only: the event they record (`STAFF_JOINED`, `STAFF_LEFT`, `CLOSED`). */
  event?: string;
}

export interface ChatConversationDto {
  id: string;
  /** AI: the assistant answers; HUMAN: a receptionist has taken over; CLOSED: read-only. */
  state: 'AI' | 'HUMAN' | 'CLOSED';
  locale: (typeof LOCALES)[number];
  /** The conversation is linked to a verified patient. */
  signedIn: boolean;
  /** The assistant (or the patient) asked for a receptionist. */
  handoffRequested: boolean;
}

export interface StartChatResponse {
  conversation: ChatConversationDto;
  /** Keep it (e.g. sessionStorage) and send it as `x-visitor-token`; it is shown only once. */
  visitorToken: string;
}

export interface ChatHistoryResponse {
  conversation: ChatConversationDto;
  messages: ChatMessageDto[];
}

/** A free time the chat can show as a tappable card. */
export interface ChatSlotDto {
  doctorId: string;
  doctor: string | null;
  startsAt: string;
  /** Hospital-local, 24-hour: `Tue 2026-11-24 09:00`. */
  local: string;
}

/** Structured extras from the assistant's turn, for cards and prompts in the chat. */
export interface ChatUiDto {
  slots?: ChatSlotDto[];
  /** A time held in this turn: shown with the confirmation card. */
  hold?: AppointmentDto;
  /** Booked (or requested) in this turn. */
  booked?: AppointmentDto;
  /** Show the email sign-in box. */
  needsVerification?: boolean;
  /** A receptionist has been asked to join. */
  handoff?: boolean;
}

/**
 * Server-sent events of `POST …/chat/conversations/:id/messages`, one per `event:` line, JSON in
 * `data:`. The stream always ends with `done`.
 */
export type ChatStreamEvent =
  | { type: 'accepted'; message: ChatMessageDto }
  | { type: 'progress'; tool: string }
  | {
      type: 'reply';
      message: ChatMessageDto;
      conversation: ChatConversationDto;
      ui: ChatUiDto;
      emergency: boolean;
    }
  /** A receptionist is handling the conversation; the assistant stays quiet. */
  | { type: 'waiting'; conversation: ChatConversationDto }
  | { type: 'error'; code: string; message: string }
  | { type: 'done' };

/**
 * Server-sent events of `GET …/chat/conversations/:id/events`: what happens in the conversation
 * outside the patient's own requests (a receptionist joins, writes, leaves, or closes it). The
 * stream closes by itself after a while; the client reconnects and reads the history again.
 */
export type ChatLiveEvent =
  | { type: 'ready' }
  | { type: 'message'; message: ChatMessageDto }
  | { type: 'conversation'; conversation: ChatConversationDto };
