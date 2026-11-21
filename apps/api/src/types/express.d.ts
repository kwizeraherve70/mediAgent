import type { AuthContext, TenantContext } from './auth';

// Express merges this global interface into every Request.
declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      tenant?: TenantContext;
    }
  }
}

export {};
