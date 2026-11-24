import { describe, expect, it } from 'vitest';

import { loadEnv } from '@/config/env';

import { createTracing, maskContactDetails } from './tracing';

describe('tracing', () => {
  it('is off without Langfuse keys', () => {
    expect(
      createTracing(
        loadEnv({
          DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
          REDIS_URL: 'redis://localhost:6379',
          JWT_ACCESS_SECRET: 'a'.repeat(40),
        }),
      ),
    ).toBeNull();
  });

  it('masks emails and phone numbers, but not dates, times or ids', () => {
    const masked = maskContactDetails({
      messages: [
        'I am amina@example.rw, call me on +250 788 123 456 or 0788123456',
        'Wed 2026-11-25 08:30 with doctor 01a1ff73-b074-7186-8bf6-7159518a94a2',
      ],
      nested: { email: 'Peter.Patient@Clinic.org' },
    });
    expect(masked).toEqual({
      messages: [
        'I am [email], call me on [phone] or [phone]',
        'Wed 2026-11-25 08:30 with doctor 01a1ff73-b074-7186-8bf6-7159518a94a2',
      ],
      nested: { email: '[email]' },
    });
  });
});
