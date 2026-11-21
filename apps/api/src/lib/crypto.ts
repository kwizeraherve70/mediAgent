import { createHash, randomBytes, randomInt } from 'node:crypto';

/** URL-safe random token (refresh tokens, reset links). 32 bytes = 256 bits. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** SHA-256 hex digest. Tokens are stored hashed so a database leak doesn't leak sessions. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Numeric one-time code, uniformly distributed, zero-padded. */
export function generateOtp(digits = 6): string {
  return randomInt(0, 10 ** digits)
    .toString()
    .padStart(digits, '0');
}
