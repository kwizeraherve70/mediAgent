import type {
  ConversationEvent,
  HandoffReason,
  InboxConversationDto,
  InboxMessageDto,
  InboxToolCallDto,
  ReviewFlag,
} from '@mediagent/shared';

import type { InboxConversationRow, InboxMessageRow } from './repo';

/** WhatsApp's customer service window: free-form messages up to 24 h after the patient's last. */
export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Longest preview of the latest line in the inbox list. */
const PREVIEW_LENGTH = 140;

function preview(content: string): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  return flat.length > PREVIEW_LENGTH ? `${flat.slice(0, PREVIEW_LENGTH - 1)}…` : flat;
}

export function toInboxConversationDto(c: InboxConversationRow): InboxConversationDto {
  const last = c.messages[0];
  return {
    id: c.id,
    state: c.state,
    channel: c.channel,
    locale: c.locale,
    patient: c.patient
      ? { id: c.patient.id, name: c.patient.fullName, email: c.patient.email }
      : null,
    handoffReason: c.handoffReason as HandoffReason | null,
    contactPhone: c.contactPhone,
    replyWindowClosesAt:
      c.channel === 'WHATSAPP' && c.lastPatientMessageAt
        ? new Date(c.lastPatientMessageAt.getTime() + WHATSAPP_WINDOW_MS).toISOString()
        : null,
    assignedTo: c.assignedUser ? { id: c.assignedUser.id, name: c.assignedUser.fullName } : null,
    reviewFlag: c.reviewFlag as ReviewFlag | null,
    reviewedAt: c.reviewedAt?.toISOString() ?? null,
    lastMessageAt: c.lastMessageAt.toISOString(),
    createdAt: c.createdAt.toISOString(),
    lastMessage: last ? { role: last.role, content: preview(last.content) } : null,
  };
}

function toolCallsOf(value: unknown): InboxToolCallDto[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (!entry || typeof entry !== 'object') return [];
    const e = entry as Record<string, unknown>;
    if (typeof e.name !== 'string') return [];
    return [
      {
        name: e.name,
        args: e.args ?? {},
        ok: e.ok === true,
        ...(typeof e.error === 'string' && { error: e.error }),
      },
    ];
  });
}

export function toInboxMessageDto(m: InboxMessageRow): InboxMessageDto {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    createdAt: m.createdAt.toISOString(),
    author: m.authorUser ? { id: m.authorUser.id, name: m.authorUser.fullName } : null,
    toolCalls: toolCallsOf(m.toolCalls),
    event: m.event as ReviewFlag | ConversationEvent | null,
    deliveryError: m.deliveryError,
  };
}
