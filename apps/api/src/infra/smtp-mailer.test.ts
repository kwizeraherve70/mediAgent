import { describe, expect, it } from 'vitest';

import { isPermanentSmtpError } from '@/infra/smtp-mailer';

describe('isPermanentSmtpError', () => {
  it('gives up on a message the server refused for good', () => {
    expect(isPermanentSmtpError({ responseCode: 550, permanent: true })).toBe(true);
    expect(isPermanentSmtpError({ code: 'EENVELOPE' })).toBe(true);
  });

  it('retries temporary refusals and connection problems', () => {
    expect(isPermanentSmtpError({ responseCode: 421, permanent: false })).toBe(false);
    expect(isPermanentSmtpError({ code: 'ECONNECTION' })).toBe(false);
    expect(isPermanentSmtpError({ code: 'ETIMEDOUT' })).toBe(false);
  });

  it('retries authentication failures, which are fixed by correcting the configuration', () => {
    expect(isPermanentSmtpError({ code: 'EAUTH', responseCode: 535, permanent: true })).toBe(false);
  });
});
