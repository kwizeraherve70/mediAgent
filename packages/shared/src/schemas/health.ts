import { z } from 'zod';

export const dependencyStatusSchema = z.enum(['up', 'down']);

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  uptimeSeconds: z.number(),
  checks: z.record(z.string(), dependencyStatusSchema).optional(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
