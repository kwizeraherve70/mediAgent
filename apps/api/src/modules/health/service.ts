import type { HealthResponse } from '@mediagent/shared';

import { withTimeout } from '@/lib/timeout';

/** A named dependency check. Throws when the dependency is unavailable. */
export type HealthCheck = () => Promise<void>;

const CHECK_TIMEOUT_MS = 2000;

export function createHealthService(checks: Record<string, HealthCheck>) {
  return {
    live(): HealthResponse {
      return { status: 'ok', uptimeSeconds: Math.round(process.uptime()) };
    },

    async ready(): Promise<HealthResponse> {
      const entries = await Promise.all(
        Object.entries(checks).map(async ([name, check]) => {
          try {
            await withTimeout(check(), CHECK_TIMEOUT_MS, name);
            return [name, 'up'] as const;
          } catch {
            return [name, 'down'] as const;
          }
        }),
      );
      const results = Object.fromEntries(entries);
      const allUp = entries.every(([, state]) => state === 'up');
      return {
        status: allUp ? 'ok' : 'degraded',
        uptimeSeconds: Math.round(process.uptime()),
        checks: results,
      };
    },
  };
}

export type HealthService = ReturnType<typeof createHealthService>;
