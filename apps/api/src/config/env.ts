import { z } from 'zod';

/** An optional secret where an empty line in .env (`KEY=`) means "not set". */
const optionalSecret = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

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
    /** `log` writes emails to the API log instead of sending them (development default). */
    EMAIL_PROVIDER: z.enum(['log', 'smtp']).default('log'),
    /** Any SMTP server: Mailpit locally (localhost:1025), or Gmail, Brevo, Mailgun, Resend SMTP… */
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    /** true = implicit TLS (usually port 465); false = STARTTLS when offered (587, or 1025 locally). */
    SMTP_SECURE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    /** e.g. `CityCare via MediAgent <no-reply@your-domain>` — must be allowed by the SMTP account. */
    EMAIL_FROM: z.string().min(3).default('MediAgent AI <no-reply@mediagent.local>'),
    /**
     * Groq key for the AI booking assistant. Without it the assistant is switched off and the chat
     * endpoint answers 503 AGENT_UNAVAILABLE; manual booking keeps working.
     */
    GROQ_API_KEY: z.string().min(1).optional(),
    /**
     * Tool-calling model. gpt-oss-120b won the 2026-11-23 en/fr/rw comparison (see progress tracker);
     * gpt-oss-20b is the faster fallback.
     */
    GROQ_MODEL: z.string().min(1).default('openai/gpt-oss-120b'),
    /**
     * Anthropic key: Claude answers when Groq is rate-limited or failing (or alone, without a Groq
     * key). Without either key the assistant is off.
     */
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    /** Default: Claude Haiku 5.5, the fastest and cheapest Claude model. */
    ANTHROPIC_MODEL: z.string().min(1).default('claude-haiku-5-5'),
    /** Langfuse agent tracing; on only when both keys are set. */
    LANGFUSE_PUBLIC_KEY: z.string().min(1).optional(),
    LANGFUSE_SECRET_KEY: z.string().min(1).optional(),
    LANGFUSE_BASE_URL: z.url().default('https://cloud.langfuse.com'),
    /**
     * WhatsApp Cloud API. `log` writes outgoing WhatsApp messages to the API log (development);
     * `cloud` sends them through Meta. Each hospital's own number id is stored on the hospital.
     */
    WHATSAPP_PROVIDER: z.enum(['log', 'cloud']).default('log'),
    /** System-user access token of the MediAgent Meta app (all hospitals' numbers). */
    WHATSAPP_ACCESS_TOKEN: optionalSecret,
    /** App secret: verifies the X-Hub-Signature-256 of incoming webhooks. Without it the webhook is off. */
    WHATSAPP_APP_SECRET: optionalSecret,
    /** Any string; Meta sends it back once when the webhook URL is registered. */
    WHATSAPP_VERIFY_TOKEN: optionalSecret,
    /** Graph API version (v27.0 was the latest on 2026-11-24). */
    WHATSAPP_GRAPH_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/)
      .default('v27.0'),
    /**
     * Vapi voice calls. The webhook secret authenticates Vapi's server messages (sent as a Bearer
     * token or `X-Vapi-Secret`) and signs each call's private LLM URL. Without it voice is off.
     */
    VAPI_WEBHOOK_SECRET: optionalSecret,
    /** Optional: the API key set on Vapi's custom-LLM credential; checked when Vapi sends one. */
    VAPI_LLM_API_KEY: optionalSecret,
    /** Public HTTPS base URL of this API (Vapi must reach it), e.g. https://api.example.com */
    PUBLIC_API_URL: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
    /** Voice and speech recognition given to Vapi (English and French; no Kinyarwanda yet). */
    VAPI_VOICE_PROVIDER: z.string().min(1).default('openai'),
    VAPI_VOICE_ID: z.string().min(1).default('alloy'),
    VAPI_TRANSCRIBER_PROVIDER: z.string().min(1).default('deepgram'),
    VAPI_TRANSCRIBER_MODEL: z.string().min(1).default('nova-3'),
    VAPI_TRANSCRIBER_LANGUAGE: z.string().min(1).default('multi'),
    /**
     * Subscription payments: card subscriptions through Dodo Payments (docs/billing.md). `fake`
     * moves no money: checkout returns straight to the billing page and the subscription turns
     * active a few seconds later (development). `dodo` uses the Dodo Payments API.
     */
    PAYMENTS_PROVIDER: z.enum(['fake', 'dodo']).default('fake'),
    /** API key (Developer → API Keys). Test keys start dodo_test_, live keys dodo_live_. */
    DODO_PAYMENTS_API_KEY: optionalSecret,
    /** The webhook endpoint's signing secret (whsec_…, Developer → Webhooks). */
    DODO_PAYMENTS_WEBHOOK_KEY: optionalSecret,
    /** test_mode → test.dodopayments.com, live_mode → live.dodopayments.com. Must match the key. */
    DODO_PAYMENTS_ENVIRONMENT: z.enum(['test_mode', 'live_mode']).default('test_mode'),
    /** Dodo product ids (pdt_…) of the three monthly subscription products, priced in RWF. */
    DODO_PRODUCT_STARTER: optionalSecret,
    DODO_PRODUCT_STANDARD: optionalSecret,
    DODO_PRODUCT_PRO: optionalSecret,
    /** `off` disables every request limit — for local load tests only (refused in production). */
    RATE_LIMITS: z.enum(['on', 'off']).default('on'),
    /** Error reporting (Sentry), off without a DSN; personal data is scrubbed before sending. */
    SENTRY_DSN: optionalSecret,
    SENTRY_ENVIRONMENT: z.string().min(1).optional(),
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
  .refine((env) => env.EMAIL_PROVIDER !== 'smtp' || env.SMTP_HOST, {
    path: ['SMTP_HOST'],
    message: 'SMTP_HOST is required when EMAIL_PROVIDER=smtp',
  })
  .refine((env) => env.NODE_ENV !== 'production' || env.RATE_LIMITS === 'on', {
    path: ['RATE_LIMITS'],
    message: 'Request limits cannot be switched off in production',
  })
  .refine(
    (env) =>
      env.PAYMENTS_PROVIDER !== 'dodo' ||
      (env.DODO_PAYMENTS_API_KEY &&
        env.DODO_PAYMENTS_WEBHOOK_KEY &&
        env.DODO_PRODUCT_STARTER &&
        env.DODO_PRODUCT_STANDARD &&
        env.DODO_PRODUCT_PRO),
    {
      path: ['DODO_PAYMENTS_API_KEY'],
      // Webhooks are how subscriptions activate and renew, so the signing secret is required.
      message:
        'PAYMENTS_PROVIDER=dodo needs DODO_PAYMENTS_API_KEY, DODO_PAYMENTS_WEBHOOK_KEY and the three DODO_PRODUCT_* ids',
    },
  )
  .refine(
    (env) => {
      // A test key only works against test mode and a live key against live mode.
      const mode = /^dodo_(test|live)_/.exec(env.DODO_PAYMENTS_API_KEY ?? '')?.[1];
      return !mode || `${mode}_mode` === env.DODO_PAYMENTS_ENVIRONMENT;
    },
    {
      path: ['DODO_PAYMENTS_ENVIRONMENT'],
      message: 'DODO_PAYMENTS_ENVIRONMENT does not match the API key (dodo_test_… / dodo_live_…)',
    },
  )
  .refine((env) => env.NODE_ENV !== 'production' || env.PAYMENTS_PROVIDER === 'dodo', {
    path: ['PAYMENTS_PROVIDER'],
    message: 'The fake payment gateway cannot run in production',
  })
  .refine((env) => env.WHATSAPP_PROVIDER !== 'cloud' || env.WHATSAPP_ACCESS_TOKEN, {
    path: ['WHATSAPP_ACCESS_TOKEN'],
    message: 'WHATSAPP_ACCESS_TOKEN is required when WHATSAPP_PROVIDER=cloud',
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
