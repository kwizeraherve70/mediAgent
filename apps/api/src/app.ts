import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';

import { errorHandler } from '@/middleware/error-handler';
import { notFound } from '@/middleware/not-found';
import { createApiRouter, type ApiRouterDeps } from '@/routes';

export interface AppDeps extends ApiRouterDeps {
  corsOrigins: string[];
}

/** Builds the Express app from injected dependencies. No I/O happens here. */
export function createApp(deps: AppDeps): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(pinoHttp({ logger: deps.logger }));
  app.use(helmet());
  app.use(cors({ origin: deps.corsOrigins, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api/v1', createApiRouter(deps));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
