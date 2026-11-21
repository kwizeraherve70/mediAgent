import type { Request, RequestHandler } from 'express';

import { AppError } from '@/lib/errors';
import type { RateLimiter } from '@/lib/rate-limiter';

export interface RateLimitRule {
  /** Namespaces the counter, e.g. "login". */
  name: string;
  limit: number;
  windowSeconds: number;
  /** What to count by. Defaults to client IP. */
  key?: (req: Request) => string;
}

/**
 * Rejects with 429 once `limit` requests share a key within the window.
 * If the limiter backend is down, requests are allowed (fail open) and the error is logged,
 * so a Redis outage doesn't lock every user out.
 */
export function rateLimit(limiter: RateLimiter, rule: RateLimitRule): RequestHandler {
  return async (req, res, next) => {
    const key = `${rule.name}:${rule.key ? rule.key(req) : (req.ip ?? 'unknown')}`;
    let result;
    try {
      result = await limiter.hit(key, rule.limit, rule.windowSeconds);
    } catch (error) {
      req.log.error({ err: error, rule: rule.name }, 'rate limiter unavailable — allowing request');
      return next();
    }
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      throw new AppError('RATE_LIMITED', 429, 'Too many requests. Please try again later.', {
        retryAfterSeconds: result.retryAfterSeconds,
      });
    }
    next();
  };
}
