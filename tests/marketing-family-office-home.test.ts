import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OFFICE_DAY, OFFICE_ORBIT, OFFICE_TILES } from '@/components/marketing/family-office-home';
import { AGENTS } from '@/lib/agents/roster';
import { HIGH_STAKES_AI_DOMAINS } from '@/lib/trust/engine';

// The homepage sells the family office. These pin what keeps it honest: every
// tile points at an app route that exists, unfinished work is badged, the
// specialists come from the real roster, the sample approval is one the trust
// engine enforces, the page never reads public_handled_stats(), and the copy is
// translated everywhere.

const page = readFileSync('app/(marketing)/page.tsx', 'utf8');
const band = readFileSync('components/marketing/family-office-home.tsx', 'utf8');
const socialProof = readFileSync('components/marketing/social-proof-band.tsx', 'utf8');
const en = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;
const BASE_LOCALES = ['de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'];

describe('the homepage leads with the family office', () => {
  it('opens with the chief-of-staff hero, a signup link and the sample morning', () => {
    const hero = page.slice(page.indexOf('<h1'), page.indexOf('<OfficePromiseStrip />'));
    expect(hero).toContain("t('officeHome.titleLine1')");
    expect(hero).toContain('<PrimaryLink href="/signup">');
    expect(hero).toContain('href="#a-day"');
    expect(hero).toContain('<OfficeOrbit');
    expect(band).toContain('id="a-day"');
  });

  it('keeps the sections in order', () => {
    const order = ['<OfficeOrbit', '<OfficePromiseStrip />', '<FamilyOfficeMap />', '<DayWithBubaly />', '<OfficeEverythingGrid />', '<DecisionsBand />', '<BotChatMockup', '<HeroOutcomes />', '<SwitchingBand />', '<SocialProofBand />', '<OfficeFinalCta />', '<MarketingAeoSection'];
    const positions = order.map((tag) => page.indexOf(tag));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('names no "AI" in the hero headline', () => {
    expect(en['officeHome.titleLine1']).not.toMatch(/\bAI\b/);
    expect(en['officeHome.titleAccent']).not.toMatch(/\bAI\b/);
  });

  it('never reads public_handled_stats on the homepage', () => {
    expect(page).not.toContain('HandledLedger');
    expect(page).not.toContain('getPublicStats');
    expect(band).not.toContain('getPublicStats');
    expect(socialProof).toContain('getPublicAccountStats()');
    expect(socialProof).not.toContain('getPublicStats()');
  });
});

describe('every tile rests on a real app route', () => {
  it.each(OFFICE_TILES.map((tile) => [tile.id, tile.status, tile.evidence] as const))('%s', (id, status, evidence) => {
    expect(en[`officeHome.tile.${id}.title`]).toBeTruthy();
    expect(en[`officeHome.tile.${id}.body`]).toBeTruthy();
    // Only a tile badged "Coming soon" may stand without a route behind it.
    if (evidence === null) expect(status, `${id} has no route, so it must be badged`).toBe('soon');
    else expect(existsSync(`${evidence}/page.tsx`), `${id} → ${evidence}`).toBe(true);
  });

  it('shows the family inbox as included: there is one plan with everything in it', () => {
    expect(OFFICE_TILES.find((tile) => tile.id === 'inbox')?.status).toBe('live');
    expect(en['officeHome.trialNote']).not.toMatch(/Family Basic|Family\+/);
    expect(en['officeHome.grid.footnote']).not.toMatch(/Family Basic|Family\+/);
  });

  it('does not sell the phone line or extended-family RSVPs as available', () => {
    expect(OFFICE_TILES.find((tile) => tile.id === 'phone')?.status).toBe('soon');
    expect(OFFICE_TILES.find((tile) => tile.id === 'celebrations')?.status).toBe('partial');
    expect(en['officeHome.status.soon']).toBe('Coming soon');
    expect(en['officeHome.status.rsvpSoon']).toMatch(/coming soon/i);
  });

  it('badges the personal bot for every member as coming soon', () => {
    const members = band.slice(band.indexOf("t('officeHome.map.membersTitle')"), band.indexOf("t('officeHome.map.membersBody')") + 200);
    expect(members).toContain('<StatusBadge status="soon"');
  });

  it('badges guest passes and member bots, which are not built yet, as coming soon', () => {
    expect(OFFICE_TILES.find((tile) => tile.id === 'guestPass')?.status).toBe('soon');
    expect(OFFICE_TILES.find((tile) => tile.id === 'memberBots')?.status).toBe('soon');
  });

  it('states the trial the app really gives (five days, lib/server/entitlement.ts)', () => {
    const copy = Object.entries(en).filter(([key]) => key.startsWith('officeHome.')).map(([, value]) => value).join('\n');
    expect(copy).not.toMatch(/\b3[- ]day|three[- ]day/i);
    expect(en['officeHome.trialNote']).toMatch(/Five days/);
  });
});

describe('the specialists come from the roster', () => {
  it('has copy for every specialist and none for agents that do not exist', () => {
    const ids = AGENTS.map((agent) => agent.id).filter((id) => id !== 'chief_of_staff');
    for (const id of ids) expect(en[`officeHome.agent.${id}`], id).toBeTruthy();
    const named = Object.keys(en).filter((key) => key.startsWith('officeHome.agent.')).map((key) => key.slice('officeHome.agent.'.length));
    expect(named.sort()).toEqual([...ids].sort());
  });
});

describe('the samples are labelled and the approval is enforced', () => {
  it('badges the sample day as illustrative', () => {
    expect(band.match(/t\('handledProof\.sampleBadge'\)/g)?.length).toBeGreaterThanOrEqual(1);
  });

  it('promises in the hero that money waits for a parent, and the trust engine agrees', () => {
    expect(HIGH_STAKES_AI_DOMAINS).toContain('finances');
    expect(en['officeHome.body']).toMatch(/money/i);
  });

  it('labels every area around the bot in the hero', () => {
    for (const { id } of OFFICE_ORBIT) expect(en[`officeHome.orbit.${id}`], id).toBeTruthy();
  });

  it('has a title, time and body for every hour of the sample day', () => {
    for (const { id } of OFFICE_DAY) {
      for (const part of ['time', 'title', 'body']) expect(en[`officeHome.day.${id}.${part}`], `${id}.${part}`).toBeTruthy();
    }
  });
});

describe('the new copy is translated', () => {
  const keys = Object.keys(en).filter((key) => key.startsWith('officeHome.'));
  it.each(BASE_LOCALES)('%s carries every homepage key', (locale) => {
    const catalogue = JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
    expect(keys.length).toBeGreaterThan(100);
    for (const key of keys) {
      expect(catalogue[key], `${locale} ${key}`).toBeTruthy();
      if (en[key].length > 24) expect(catalogue[key], `${locale} ${key} is still English`).not.toBe(en[key]);
      if (en[key].includes('{count}')) expect(catalogue[key]).toContain('{count}');
    }
  });
});
