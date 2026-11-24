import { randomUUID } from 'node:crypto';

import type { Logger } from '@/lib/logger';
import {
  createLocalConversationEvents,
  type ConversationChange,
  type ConversationEvents,
} from '@/modules/conversations/events';

import type { Redis } from './redis';

const CHANNEL = 'mediagent:conversation-changes';

/**
 * Conversation changes across API processes over Redis pub/sub. Listeners in this process are
 * called at once (so a single process works even while Redis is down); the change is also
 * published, and changes from other processes are delivered to local listeners.
 */
export function createRedisConversationEvents(
  redis: Redis,
  logger: Logger,
): ConversationEvents & { close(): Promise<void> } {
  const local = createLocalConversationEvents();
  const origin = randomUUID();
  // A subscribed connection can't run other commands, so it gets its own.
  const subscriber = redis.duplicate();
  subscriber.on('error', (error: Error) =>
    logger.warn({ err: error }, 'redis conversation-events connection error'),
  );
  subscriber.on('message', (_channel: string, raw: string) => {
    try {
      const { from, change } = JSON.parse(raw) as { from: string; change: ConversationChange };
      if (from !== origin) local.publish(change);
    } catch (error) {
      logger.warn({ err: error }, 'ignored a malformed conversation change');
    }
  });
  subscriber
    .subscribe(CHANNEL)
    .catch((error: unknown) =>
      logger.warn({ err: error }, 'could not subscribe to conversation changes'),
    );

  return {
    publish(change) {
      local.publish(change);
      redis
        .publish(CHANNEL, JSON.stringify({ from: origin, change }))
        .catch((error: unknown) =>
          logger.warn({ err: error }, 'could not publish a conversation change'),
        );
    },
    subscribe: local.subscribe,
    async close() {
      await subscriber.quit().catch(() => undefined);
    },
  };
}
