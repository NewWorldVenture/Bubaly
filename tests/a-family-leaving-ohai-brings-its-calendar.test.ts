// The switch page (/dashboard/migrate) offers a way across from every family
// app families tell us they are leaving: Cozi, Ohai, TimeTree, Skylight,
// Hearth, Nori, Maple, FamilyWall, OurHome, Google, Apple, Outlook and the
// shut-down Picniic, plus "any other app". These pin what each card promises:
//
//   * an app with no export says so and sends the family to "Paste anything"
//     (lib/migrate/paste.ts) instead of describing an export that does not
//     exist (TimeTree's own help: "You cannot export events from TimeTree");
//   * an app that hands out a live calendar link offers "Keep it in sync",
//     the same subscription the calendar settings make;
//   * every step a card shows is in the catalogue, in every populated locale;
//   * no step asks for the old app's password;
//   * the marketing pages still name exactly the five apps they named before.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  COMPETITORS, MORE_SWITCH_SOURCES, OTHER_SOURCE, SWITCH_SOURCES, competitorByKey,
} from '@/lib/migrate/competitors';

const POPULATED = ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'];
const catalogue = (locale: string) =>
  JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
const EN = catalogue('en-US');

const keysOf = (key: string) => {
  const c = competitorByKey(key)!;
  return [c.blurbKey, ...(c.stepKeys ?? []), ...(c.transferKeys ?? []), c.liveLinkHintKey].filter((k): k is string => Boolean(k));
};
const stepsOf = (key: string) => (competitorByKey(key)!.stepKeys ?? []).map((k) => EN[k]).join(' ');

describe('a family leaving Ohai brings its calendar', () => {
  it('offers Ohai, with no export claimed and Paste anything as the way across', () => {
    const ohai = competitorByKey('ohai');
    expect(ohai).toMatchObject({ name: 'Ohai', formats: [], pasteFirst: true });
    expect(ohai!.liveLink).toBeFalsy();
    // The calendar comes across through the calendar Ohai syncs with.
    expect(stepsOf('ohai')).toMatch(/Google, Outlook and Apple/);
    expect(stepsOf('ohai')).toContain('Paste anything');
  });
});

describe('every app a family is leaving has an honest way across', () => {
  it('lists every app the switch page promises, once each', () => {
    const keys = SWITCH_SOURCES.map((c) => c.key);
    expect(keys).toEqual([
      'cozi', 'ohai', 'skylight', 'hearth', 'timetree', 'nori', 'maple',
      'familywall', 'ourhome', 'google', 'apple', 'outlook', 'picniic', 'other',
    ]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(['ohai', 'timetree', 'skylight', 'nori', 'maple', 'picniic'])('%s has no export, so its card says so and opens Paste anything', (key) => {
    const app = competitorByKey(key)!;
    expect(app.formats).toEqual([]);
    expect(app.pasteFirst).toBe(true);
    expect(stepsOf(key)).toContain('Paste anything');
  });

  it('says in TimeTree’s case that its events cannot be exported, as its own help does', () => {
    expect(stepsOf('timetree')).toMatch(/cannot be exported/);
  });

  it('marks Picniic as shut down rather than describing its export', () => {
    expect(competitorByKey('picniic')!.discontinued).toBe(true);
    expect(stepsOf('picniic')).toMatch(/shut down/);
  });

  it.each(['cozi', 'hearth', 'outlook', 'google', 'apple', 'other'])('%s offers a live calendar link to keep both in step', (key) => {
    const app = competitorByKey(key)!;
    expect(app.liveLink).toBe(true);
    expect(EN[app.liveLinkHintKey!]).toBeTruthy();
  });

  it('gives the menu path each live-link app documents', () => {
    expect(stepsOf('cozi')).toContain('Shared Cozi Calendars');
    expect(stepsOf('hearth')).toContain('Public Calendar');
    expect(stepsOf('outlook')).toContain('Publish a calendar');
  });

  it('no longer claims a Cozi list export Cozi does not document', () => {
    expect(competitorByKey('cozi')!.formats).toEqual(['ics']);
    expect(stepsOf('cozi')).not.toMatch(/⋯ → Export/);
  });

  it('never asks for the other app’s password', () => {
    for (const app of SWITCH_SOURCES) {
      const text = [...(app.steps ?? []), ...keysOf(app.key).map((k) => EN[k])].join(' ');
      expect(text, app.key).not.toMatch(/password|passcode|sign in with your/i);
    }
  });

  it('shows a way to start on every card', () => {
    for (const app of SWITCH_SOURCES) {
      expect((app.stepKeys ?? app.steps ?? []).length, app.key).toBeGreaterThanOrEqual(3);
      expect(Boolean(app.blurbKey ?? app.blurb), app.key).toBe(true);
    }
  });

  it.each(POPULATED)('%s has every key a card names', (locale) => {
    const messages = catalogue(locale);
    for (const app of [...MORE_SWITCH_SOURCES, OTHER_SOURCE, competitorByKey('cozi')!, competitorByKey('google')!, competitorByKey('apple')!]) {
      for (const key of keysOf(app.key)) expect(messages[key], `${locale} ${key}`).toBeTruthy();
    }
    for (const key of ['switchFrom.other.name', 'switchFrom.noExport', 'switchFrom.liveLinkBadge', 'switchFrom.discontinued',
      'switchSync.title', 'switchSync.subscribe', 'migratePaste.title', 'migratePaste.sortIt',
      'dashboardMigrate.welcomeFromSetup', 'dashboardMigrate.backToSetup']) {
      expect(messages[key], `${locale} ${key}`).toBeTruthy();
    }
  });

  it('keeps the marketing pages naming the same five apps', () => {
    expect(COMPETITORS.map((c) => c.key)).toEqual(['cozi', 'familywall', 'google', 'apple', 'ourhome']);
  });

  it('finds an unknown key as nothing, so ?app= cannot open a card that does not exist', () => {
    expect(competitorByKey('not-an-app')).toBeUndefined();
    expect(competitorByKey('other')).toBe(OTHER_SOURCE);
  });
});

describe('the switch page', () => {
  const page = readFileSync('app/(app)/dashboard/migrate/page.tsx', 'utf8');
  const wizard = readFileSync('components/migrate/migrate-wizard.tsx', 'utf8');

  it('welcomes a parent who came from setup and gives them the way back', () => {
    expect(page).toContain("one(params.from) === 'onboarding'");
    expect(page).toContain("t('dashboardMigrate.welcomeFromSetup')");
    expect(page).toContain('href="/onboarding"');
  });

  it('offers Paste anything on the page and Keep it in sync on a live-link card', () => {
    expect(page).toContain('<PasteAnything');
    expect(wizard).toContain('<KeepInSync');
    // Every named app gets a card; "Another app?" is its own button, backed by OTHER_SOURCE.
    expect(wizard).toContain('SWITCH_SOURCES.filter((c) => c.key !== OTHER_SOURCE.key).map');
    expect(wizard).toContain('setSource(OTHER_SOURCE)');
  });
});
