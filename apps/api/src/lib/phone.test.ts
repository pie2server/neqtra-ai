import { describe, expect, it } from 'vitest';
import { toE164 } from './phone.js';

describe('toE164', () => {
  it.each([
    ['+91 98765 43210', '+919876543210'],
    ['098765 43210', '+919876543210'],
    ['9876543210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['0091-98765-43210', '+919876543210'],
    ['(022) 2345 6789', '+912223456789'],
    ['+1 (415) 555-0134', '+14155550134'],
    ['+44 20 7946 0958 ext 12', '+442079460958'],
  ])('%s -> %s', (raw, expected) => expect(toE164(raw)).toBe(expected));

  it.each([null, undefined, '', 'call me', '12345', '+0123456789', '00000000000', '98765'])(
    'rejects %s',
    (raw) => expect(toE164(raw as string | null | undefined)).toBeNull()
  );
});
