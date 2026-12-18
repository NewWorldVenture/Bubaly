import { describe, expect, it } from 'vitest';
import { parseRecipientLocal } from '@/lib/contact-center/address';
import {
  canMove, holdsSlot, memberEmailAddress, memberTag, numberedTag, parseMemberRecipient,
} from '@/lib/contact-center/member-address';
import { demoNumber, livePhoneProvider } from '@/lib/telephony/provider';

describe("a member bot's own address", () => {
  it('is the family address with the member tagged on', () => {
    expect(memberTag("Dan O'Neil")).toBe('dan-oneil');
    expect(memberTag('Zoë')).toBe('zoe');
    expect(memberTag('  ')).toBe('member');
    expect(memberTag('A'.repeat(40))).toHaveLength(20);
    expect(numberedTag('dan', 1)).toBe('dan');
    expect(numberedTag('dan', 2)).toBe('dan-2');
    expect(numberedTag('a'.repeat(20), 3)).toBe(`${'a'.repeat(18)}-3`);
    expect(memberEmailAddress('Smith', 'dan')).toBe('smith+dan@bubaly.com');
  });

  it('is read only as a whole member address', () => {
    expect(parseMemberRecipient('Dan <Smith+Dan@Bubaly.com>')).toEqual({ address: 'smith+dan@bubaly.com', familyLocal: 'smith', tag: 'dan' });
    expect(parseMemberRecipient('x@gmail.com, smith+dan-2@bubaly.com')?.tag).toBe('dan-2');
    expect(parseMemberRecipient('smith@bubaly.com')).toBeNull();
    expect(parseMemberRecipient('a+b+c@bubaly.com')).toBeNull();
    expect(parseMemberRecipient('smith+dan@bubaly.com.evil.example')).toBeNull();
    expect(parseMemberRecipient('smith+-dan@bubaly.com')).toBeNull();
  });

  it("never reads as another family's address", () => {
    // Before, `smith+dan@bubaly.com` read as `dan@bubaly.com` and went to the
    // family that owns `dan`.
    expect(parseRecipientLocal('smith+dan@bubaly.com')).toBeNull();
    expect(parseRecipientLocal('smith@bubaly.com')).toBe('smith');
    expect(parseRecipientLocal('someone@gmail.com, smith@bubaly.com')).toBe('smith');
  });
});

describe('an address or number only works once the provider confirms it', () => {
  it('reaches active only from provisioning', () => {
    expect(canMove('provisioning', 'active')).toBe(true);
    for (const from of ['demo', 'requested', 'failed', 'released'] as const) expect(canMove(from, 'active')).toBe(false);
    expect(canMove('released', 'requested')).toBe(false);
    expect(canMove('active', 'released')).toBe(true);
  });

  it('keeps one live slot per member and kind', () => {
    expect(['demo', 'requested', 'provisioning', 'active'].every(status => holdsSlot(status as never))).toBe(true);
    expect(holdsSlot('released')).toBe(false);
    expect(holdsSlot('failed')).toBe(false);
  });

  it('gives demo numbers from the fictional 555-01xx block, the same each time', () => {
    const number = demoNumber('11111111-1111-4111-8111-111111111111');
    expect(number).toMatch(/^\+1201555010\d$|^\+120155501[1-9]\d$/);
    expect(demoNumber('11111111-1111-4111-8111-111111111111')).toBe(number);
  });

  it('has no live phone provider unless one is set up', () => {
    expect(livePhoneProvider({})).toBeNull();
    expect(livePhoneProvider({ TELEPHONY_PROVIDER: 'demo' })).toBeNull();
    expect(livePhoneProvider({ TELEPHONY_PROVIDER: 'some-carrier' })).toBeNull();
  });
});
