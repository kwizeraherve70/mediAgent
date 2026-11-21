import { Redis } from 'ioredis';

import type { Logger } from '@/lib/logger';

export type { Redis };

export function createRedis(redisUrl: string, logger: Logger): Redis {
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
  });
  // Without a listener, connection errors would crash the process.
  redis.on('error', (error: Error) => logger.warn({ err: error }, 'redis connection error'));
  return redis;
}

export async function pingRedis(redis: Redis): Promise<void> {
  await redis.ping();
}
