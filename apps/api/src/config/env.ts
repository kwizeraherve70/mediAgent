import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:3000')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    /** Public URL of the web app — used to build links in emails (password reset, email verification). */
    WEB_URL: z.url().default('http://localhost:3000'),
    /** HMAC secret for access tokens. Generate with: openssl rand -base64 48 */
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
    /** `log` writes messages to the API log instead of sending them (development default). */
    SMS_PROVIDER: z.enum(['log', 'pindo']).default('log'),
    PINDO_API_TOKEN: z.string().min(1).optional(),
    /** Registered alphanumeric sender ID shown on the patient's phone. */
    SMS_SENDER_ID: z.string().min(1).max(11).default('MediAgent'),
    EMAIL_PROVIDER: z.enum(['log', 'resend']).default('log'),
    RESEND_API_KEY: z.string().min(1).optional(),
    /** e.g. `MediAgent AI <notifications@your-domain>` — the domain must be verified in Resend. */
    EMAIL_FROM: z.string().min(3).default('MediAgent AI <notifications@example.com>'),
    /**
     * Run the BullMQ workers (notifications, reminders, outbox relay, hold sweeper) inside the API
     * process. Set to false when they run separately with `pnpm --filter @mediagent/api worker`.
     */
    RUN_WORKERS: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
  })
  .refine(
    (env) => env.NODE_ENV !== 'production' || !env.JWT_ACCESS_SECRET.startsWith('replace-me'),
    {
      path: ['JWT_ACCESS_SECRET'],
      message: 'Set a real secret in production (openssl rand -base64 48)',
    },
  )
  .refine((env) => env.SMS_PROVIDER !== 'pindo' || env.PINDO_API_TOKEN, {
    path: ['PINDO_API_TOKEN'],
    message: 'PINDO_API_TOKEN is required when SMS_PROVIDER=pindo',
  })
  .refine((env) => env.EMAIL_PROVIDER !== 'resend' || env.RESEND_API_KEY, {
    path: ['RESEND_API_KEY'],
    message: 'RESEND_API_KEY is required when EMAIL_PROVIDER=resend',
  });

export type Env = z.infer<typeof envSchema>;

/** Parse and validate environment variables. Fails fast with a readable message. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment variables:\n${issues}`);
  }
  return result.data;
}
