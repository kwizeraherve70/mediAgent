import { describe, expect, it } from 'vitest';

import en from '../../messages/en.json';
import fr from '../../messages/fr.json';
import rw from '../../messages/rw.json';

/** Flatten nested message objects into dotted keys: { a: { b: 'x' } } → ['a.b']. */
function keysOf(messages: object, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null
      ? keysOf(value as object, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

describe('translation files', () => {
  const reference = keysOf(en).sort();

  it.each([
    ['rw', rw],
    ['fr', fr],
  ])('%s has exactly the same keys as en', (_locale, messages) => {
    expect(keysOf(messages).sort()).toEqual(reference);
  });
});
