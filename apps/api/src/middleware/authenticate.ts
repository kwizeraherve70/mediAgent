import type { RequestHandler } from 'express';

import { AppError } from '@/lib/errors';
import type { TokenSigner } from '@/lib/jwt';

/** Requires a valid `Authorization: Bearer <access token>` and sets `req.auth`. */
export function createAuthenticate(signer: TokenSigner): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new AppError('UNAUTHORIZED', 401, 'Missing access token');
    }
    const claims = await signer.verify(header.slice('Bearer '.length));
    req.auth =
      claims.typ === 'staff'
        ? { type: 'staff', userId: claims.sub, isSuperAdmin: claims.sa }
        : { type: 'patient', patientId: claims.sub, hospitalId: claims.hid };
    next();
  };
}
