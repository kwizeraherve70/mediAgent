import type { ConversationModel as Conversation, MessageModel as Message } from '@mediagent/db';

/**
 * Delivers a staff or system line to the patient on the conversation's own channel (WhatsApp).
 * The web chat needs nothing: its page reads the live stream. Implemented by the channel adapter.
 */
export interface OutboundDelivery {
  /**
   * Sends the line. Returns the channel's message id, or null when nothing was sent on purpose
   * (a web chat, or a system note outside WhatsApp's 24-hour window). Throws when sending failed.
   */
  deliver(conversation: Conversation, message: Message): Promise<string | null>;
}
