import type { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { CallbackHandler } from '@langfuse/langchain';
import { LangfuseSpanProcessor } from '@langfuse/otel';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';

import type { Env } from '@/config/env';

export interface TraceContext {
  conversationId: string;
  hospitalId: string;
  channel: string;
}

/** Agent tracing (Langfuse): one trace per turn, grouped into a session per conversation. */
export interface Tracing {
  callbacks(context: TraceContext): BaseCallbackHandler[];
  shutdown(): Promise<void>;
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** International numbers, and Rwandan mobiles written locally (07xxxxxxxx). Not dates or ids. */
const PHONE = /\+\d[\d\s-]{7,}\d|\b07\d{8}\b/g;

/** Masks emails and phone numbers anywhere in a trace payload before it leaves the server. */
export function maskContactDetails(data: unknown): unknown {
  if (typeof data === 'string') return data.replace(EMAIL, '[email]').replace(PHONE, '[phone]');
  if (Array.isArray(data)) return data.map(maskContactDetails);
  if (data && typeof data === 'object') {
    return Object.fromEntries(
      Object.entries(data).map(([key, value]) => [key, maskContactDetails(value)]),
    );
  }
  return data;
}

/**
 * Langfuse tracing when both keys are set, otherwise null. Traces hold patients' chat text
 * (with emails and phone numbers masked): see the hosting note in the progress tracker.
 */
export function createTracing(env: Env): Tracing | null {
  if (!env.LANGFUSE_PUBLIC_KEY || !env.LANGFUSE_SECRET_KEY) return null;
  const provider = new NodeTracerProvider({
    spanProcessors: [
      new LangfuseSpanProcessor({
        publicKey: env.LANGFUSE_PUBLIC_KEY,
        secretKey: env.LANGFUSE_SECRET_KEY,
        baseUrl: env.LANGFUSE_BASE_URL,
        environment: env.NODE_ENV,
        mask: ({ data }) => maskContactDetails(data),
      }),
    ],
  });
  provider.register();
  return {
    callbacks: ({ conversationId, hospitalId, channel }) => [
      new CallbackHandler({
        sessionId: conversationId,
        tags: [`channel:${channel}`, `env:${env.NODE_ENV}`],
        traceMetadata: { hospitalId },
      }),
    ],
    shutdown: () => provider.shutdown(),
  };
}
