import { describe, expect, it } from 'vitest';

import { assertTransition, canTransition } from './state-machine';

describe('appointment state machine', () => {
  it('lets a patient confirm their hold but not approve a pending booking', () => {
    expect(canTransition('HELD', 'CONFIRMED', 'PATIENT')).toBe(true);
    expect(canTransition('HELD', 'PENDING', 'PATIENT')).toBe(true);
    expect(canTransition('PENDING', 'CONFIRMED', 'PATIENT')).toBe(false);
    expect(canTransition('PENDING', 'CONFIRMED', 'DOCTOR')).toBe(true);
  });

  it('only staff mark attendance', () => {
    expect(canTransition('CONFIRMED', 'COMPLETED', 'RECEPTIONIST')).toBe(true);
    expect(canTransition('CONFIRMED', 'NO_SHOW', 'PATIENT')).toBe(false);
  });

  it('treats completed, no-show and cancelled as final', () => {
    for (const from of ['COMPLETED', 'NO_SHOW', 'CANCELLED'] as const) {
      for (const to of ['PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED'] as const) {
        expect(canTransition(from, to, 'HOSPITAL_ADMIN')).toBe(false);
      }
    }
  });

  it('distinguishes impossible transitions (409) from forbidden ones (403)', () => {
    expect(() => assertTransition('CANCELLED', 'CONFIRMED', 'HOSPITAL_ADMIN')).toThrow(
      expect.objectContaining({ code: 'INVALID_TRANSITION', status: 409 }),
    );
    expect(() => assertTransition('CONFIRMED', 'COMPLETED', 'PATIENT')).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN_ROLE', status: 403 }),
    );
    expect(() => assertTransition('HELD', 'CANCELLED', 'PATIENT')).toThrow(
      expect.objectContaining({ code: 'INVALID_TRANSITION' }),
    );
  });
});
