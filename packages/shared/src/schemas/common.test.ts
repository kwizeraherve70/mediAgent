import { describe, expect, it } from 'vitest';

import { phoneE164Schema } from './common';

describe('phoneE164Schema', () => {
  it('accepts a Rwandan number in E.164', () => {
    expect(phoneE164Schema.parse('+250788123456')).toBe('+250788123456');
  });

  it.each(['0788123456', '+0788123456', '250788123456', '+25078'])('rejects %s', (value) => {
    expect(phoneE164Schema.safeParse(value).success).toBe(false);
  });
});
