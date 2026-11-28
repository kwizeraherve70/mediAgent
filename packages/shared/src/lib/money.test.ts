import { describe, expect, it } from 'vitest';

import { PLANS } from '../constants/plans';

import { formatMoney, toMajorUnits, toMinorUnits } from './money';

describe('money', () => {
  it('converts between whole units and the smallest unit', () => {
    expect(toMajorUnits(1099, 'USD')).toBe(10.99);
    expect(toMinorUnits(10.99, 'usd')).toBe(1099);
    expect(toMinorUnits(32.97, 'USD')).toBe(3297); // no floating-point drift
    expect(toMinorUnits(250_000, 'RWF')).toBe(250_000);
  });

  it('formats the plan prices', () => {
    expect(formatMoney(PLANS.STARTER.monthlyPriceCents, 'USD', 'en')).toBe('$10.99');
    expect(formatMoney(PLANS.STANDARD.monthlyPriceCents, 'USD', 'en')).toBe('$30');
    expect(formatMoney(PLANS.PRO.monthlyPriceCents, 'USD', 'en')).toBe('$80');
    expect(formatMoney(250_000, 'RWF', 'en').replace(/\s/u, ' ')).toBe('RWF 250,000');
  });
});
