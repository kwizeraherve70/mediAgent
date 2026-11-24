import type { MessageModel as Message } from '@mediagent/db';

/** Hand-back note: at most this many lines, each shortened to this many characters. */
const HANDOVER_LINES = 16;
const HANDOVER_LINE_LENGTH = 400;

/**
 * What the assistant missed while a receptionist handled the chat: the lines since its last
 * reply, if the chat was handed back since then (without the lines being answered now). Null
 * when there is nothing to tell.
 */
export function handoverTranscript(messages: Message[], currentIds: string[]): string | null {
  const lastReply = messages.findLastIndex((m) => m.role === 'ASSISTANT');
  const missed = messages.slice(lastReply + 1).filter((m) => !currentIds.includes(m.id));
  if (!missed.some((m) => m.role === 'SYSTEM' && m.event === 'STAFF_LEFT')) return null;
  const lines = missed
    .filter((m) => m.role === 'PATIENT' || m.role === 'STAFF')
    .map((m) => {
      const text = m.content.replace(/\s+/g, ' ').trim().slice(0, HANDOVER_LINE_LENGTH);
      return `${m.role === 'PATIENT' ? 'Patient' : 'Reception'}: ${text}`;
    })
    .slice(-HANDOVER_LINES);
  return lines.length > 0 ? lines.join('\n') : null;
}
