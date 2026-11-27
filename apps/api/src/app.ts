import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';

import { createErrorHandler } from '@/middleware/error-handler';
import { notFound } from '@/middleware/not-found';
import { createApiRouter, type ApiRouterDeps } from '@/routes';

export interface AppDeps extends ApiRouterDeps {
  corsOrigins: string[];
  /** Unexpected errors (500s) also go here — Sentry when configured. */
  reportError?: (err: unknown) => void;
}

/** Builds the Express app from injected dependencies. No I/O happens here. */
export function createApp(deps: AppDeps): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(pinoHttp({ logger: deps.logger }));
  app.use(helmet());
  app.use(cors({ origin: deps.corsOrigins, credentials: true }));
  // The WhatsApp webhook is verified against its raw bytes (X-Hub-Signature-256), so it is read
  // raw before the JSON parser; Meta sends batches of up to 3 MB.
  app.use('/api/v1/webhooks/whatsapp', express.raw({ type: '*/*', limit: '3mb' }));
  // Dodo Payments signs the raw body too (Standard Webhooks: webhook-signature).
  app.use('/api/v1/webhooks/dodo', express.raw({ type: '*/*', limit: '1mb' }));
  // Vapi sends whole call transcripts (each LLM turn, the end-of-call report).
  app.use(['/api/v1/webhooks/vapi', '/api/v1/voice'], express.json({ limit: '2mb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api/v1', createApiRouter(deps));

  app.use(notFound);
  app.use(createErrorHandler(deps.reportError));

  return app;
}
