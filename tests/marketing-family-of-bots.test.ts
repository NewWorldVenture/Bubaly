import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FAMILY_OF_BOTS_COPY, familyOfBotsCopy } from '@/lib/marketing/family-of-bots-copy';

describe('public Family of Bots story', () => {
  it('keeps the existing signup and proof and places the story above the proof', () => {
    const page = readFileSync('app/(marketing)/page.tsx', 'utf8');
    const band = readFileSync('components/marketing/family-of-bots.tsx', 'utf8');
    expect(page).toContain('href="/signup"');
    expect(page).toMatch(/<FamilyOfBots \/>\s*<HandledLedger \/>/);
    expect(band).toContain('aria-describedby="family-of-bots-disclosure"');
    expect(band).toContain('{disclosure}');
    expect(band).toContain('{sample}');
  });
  it('provides the sample and disclosure in every locale, including regional overlays', () => {
    for (const copy of Object.values(FAMILY_OF_BOTS_COPY)) {
      expect(copy).toHaveLength(13);
      expect(copy.every((part) => part.trim().length > 0)).toBe(true);
    }
    expect(familyOfBotsCopy('es-MX')).toBe(FAMILY_OF_BOTS_COPY.es);
    expect(familyOfBotsCopy('fr-CA')).toBe(FAMILY_OF_BOTS_COPY.fr);
    expect(familyOfBotsCopy('en-GB')).toBe(FAMILY_OF_BOTS_COPY.en);
    expect(familyOfBotsCopy('unknown')).toBe(FAMILY_OF_BOTS_COPY.en);
    expect(FAMILY_OF_BOTS_COPY.en[10]).toContain('for review');
    expect(FAMILY_OF_BOTS_COPY.en[12]).toBe('This is an example, not a live workflow.');
  });
});
