import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

import { AppError } from './errors';

const claimsSchema = z.discriminatedUnion('typ', [
  z.object({ typ: z.literal('staff'), sub: z.string(), sa: z.boolean() }),
  z.object({ typ: z.literal('patient'), sub: z.string(), hid: z.string() }),
]);

/** Access token payload. Staff: `sa` = super admin. Patient: `hid` = the hospital they belong to. */
export type AccessTokenClaims = z.infer<typeof claimsSchema>;

export interface SignedAccessToken {
  accessToken: string;
  expiresIn: number;
}

export interface TokenSigner {
  sign(claims: AccessTokenClaims): Promise<SignedAccessToken>;
  verify(token: string): Promise<AccessTokenClaims>;
}

export function createTokenSigner(options: {
  secret: string;
  issuer: string;
  accessTtlSeconds: number;
}): TokenSigner {
  const key = new TextEncoder().encode(options.secret);

  return {
    async sign(claims) {
      const { sub, ...payload } = claims;
      const accessToken = await new SignJWT(payload)
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(sub)
        .setIssuer(options.issuer)
        .setAudience(options.issuer)
        .setIssuedAt()
        .setExpirationTime(`${options.accessTtlSeconds}s`)
        .sign(key);
      return { accessToken, expiresIn: options.accessTtlSeconds };
    },

    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, key, {
          issuer: options.issuer,
          audience: options.issuer,
          algorithms: ['HS256'],
        });
        return claimsSchema.parse(payload);
      } catch {
        throw new AppError('UNAUTHORIZED', 401, 'Invalid or expired access token');
      }
    },
  };
}
