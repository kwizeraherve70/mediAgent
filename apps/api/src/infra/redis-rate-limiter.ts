import type { RateLimiter } from '@/lib/rate-limiter';

import type { Redis } from './redis';

/** Fixed-window limiter shared across API instances. */
export function createRedisRateLimiter(redis: Redis, prefix = 'rl'): RateLimiter {
  return {
    async hit(key, limit, windowSeconds) {
      const redisKey = `${prefix}:${key}`;
      const results = await redis
        .multi()
        .incr(redisKey)
        .expire(redisKey, windowSeconds, 'NX')
        .ttl(redisKey)
        .exec();
      const count = Number(results?.[0]?.[1] ?? 0);
      const ttl = Number(results?.[2]?.[1] ?? windowSeconds);
      return { allowed: count <= limit, retryAfterSeconds: Math.max(1, ttl) };
    },
  };
}
