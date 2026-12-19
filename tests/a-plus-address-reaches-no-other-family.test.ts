import { describe, expect, it } from 'vitest';
import { parseRecipientLocal } from '@/lib/contact-center/address';
import { resolveFamilyByEmailLocalResult } from '@/lib/contact-center/server';

// Inbound mail is routed by the To header, which the sender writes. The parser
// used to match the tail of any address, so `smith+dan@bubaly.com` was read as
// `dan@bubaly.com` and filed in the inbox of the family that owns `dan`: their
// Contact Center, their concierge and their auto-reply.

const SMITHS = '11111111-1111-4111-8111-111111111111';
const DANS = '22222222-2222-4222-8222-222222222222';
const families = [
  { family_id: SMITHS, email_local: 'smith' },
  { family_id: DANS, email_local: 'dan' },
];

/** Routes the way the email webhook does: parse the To header, then look up the owner. */
async function routeTo(toHeader: string) {
  const local = parseRecipientLocal(toHeader);
  if (!local) return null;
  const admin = {
    from: () => ({
      select: () => ({
        ilike: (_column: string, pattern: string) => ({
          limit: () => ({
            maybeSingle: async () => ({
              data: families.find(row => row.email_local === pattern.replace(/\\(.)/g, '$1').toLowerCase()) ?? null,
              error: null,
            }),
          }),
        }),
      }),
    }),
  };
  const routed = await resolveFamilyByEmailLocalResult(admin as never, local);
  return routed.familyId;
}

describe('a plus address reaches no other family', () => {
  it.each([
    'smith+dan@bubaly.com',
    'Dan <smith+dan@bubaly.com>',
    'SMITH+DAN@BUBALY.COM',
    'x.y+dan@bubaly.com',
    'smith-kids+dan@bubaly.com',
    'friend@example.com, smith+dan@bubaly.com',
  ])('mail to %s is not filed with the family that owns dan', async to => {
    expect(parseRecipientLocal(to)).not.toBe('dan');
    expect(await routeTo(to)).not.toBe(DANS);
  });

  it.each([
    ['dan@bubaly.com', DANS],
    ['Dan Family <dan@bubaly.com>', DANS],
    ['friend@example.com, smith@bubaly.com', SMITHS],
    ['smith+dan@bubaly.com, dan@bubaly.com', DANS],
  ])('a family address still routes: %s', async (to, owner) => {
    expect(await routeTo(to)).toBe(owner);
  });

  it('reads only a whole bubaly.com address', () => {
    expect(parseRecipientLocal('dan@bubaly.com.example.net')).toBeNull();
    expect(parseRecipientLocal('dan@bubaly.community')).toBeNull();
    expect(parseRecipientLocal('Write to dan@bubaly.com.')).toBe('dan');
    expect(parseRecipientLocal('a+b@bubaly.com')).toBeNull();
  });
});
