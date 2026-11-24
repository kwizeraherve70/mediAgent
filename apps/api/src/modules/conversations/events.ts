/**
 * Something changed in a conversation. Carries ids only: each listener reads what it may show
 * (the patient's stream and the staff inbox see different fields).
 */
export type ConversationChange =
  | { kind: 'message'; hospitalId: string; conversationId: string; messageId: string }
  | { kind: 'conversation'; hospitalId: string; conversationId: string };

export type ConversationListener = (change: ConversationChange) => void;

/**
 * Fan-out of conversation changes to live streams (the patient's chat, the reception inbox).
 * Best effort: a lost change is caught up by the client's refetch on reconnect.
 */
export interface ConversationEvents {
  publish(change: ConversationChange): void;
  /** Changes in one hospital. Returns the unsubscribe function. */
  subscribe(hospitalId: string, listener: ConversationListener): () => void;
}

/** Listeners in this process, by hospital. Used directly in tests and inside the Redis bus. */
export function createLocalConversationEvents(): ConversationEvents & {
  listenerCount(hospitalId: string): number;
} {
  const listeners = new Map<string, Set<ConversationListener>>();
  return {
    publish(change) {
      for (const listener of listeners.get(change.hospitalId) ?? []) {
        try {
          listener(change);
        } catch {
          // a broken stream must not stop the others
        }
      }
    },
    subscribe(hospitalId, listener) {
      let set = listeners.get(hospitalId);
      if (!set) listeners.set(hospitalId, (set = new Set()));
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(hospitalId);
      };
    },
    listenerCount: (hospitalId) => listeners.get(hospitalId)?.size ?? 0,
  };
}

/** For code paths with no live streams (workers, scripts). */
export const noConversationEvents: ConversationEvents = {
  publish: () => undefined,
  subscribe: () => () => undefined,
};
