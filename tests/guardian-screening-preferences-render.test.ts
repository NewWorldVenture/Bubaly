// What the screening-preferences card shows each kind of member.
//
// Rendered to static markup with the real English catalogue, so a key that
// fails to resolve shows up here as a raw `guardianScreening.*` string.
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { translate } from '@/lib/i18n/translate';

const MESSAGES = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;
const tr = (key: string, params?: Record<string, string | number>) => translate(MESSAGES, key, params);

vi.mock('@/components/i18n/locale-provider', () => ({
  useTranslations: () => (key: string, params?: Record<string, string | number>) => tr(key, params),
}));
vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ success: () => {}, error: () => {}, info: () => {}, show: () => {} }),
}));
vi.mock('@/app/(app)/guardian/actions', () => ({
  setMyKnownContactsPreferenceAction: async () => ({ ok: true }),
  setMemberScreeningControlsAction: async () => ({ ok: true }),
}));

const { ScreeningPreferences } = await import('@/components/guardian/screening-preferences');
type Props = Parameters<typeof ScreeningPreferences>[0];
const render = (props: Props) => renderToStaticMarkup(createElement(ScreeningPreferences, props));
// renderToStaticMarkup escapes apostrophes; compare against the escaped copy.
const html = (key: string, params?: Record<string, string>) => tr(key, params).replace(/'/g, '&#x27;');

describe('the screening preferences card', () => {
  it('an adult gets a working switch, on by default, and no family section', () => {
    const out = render({ self: { stage: 'adult', knownContactsReachDirectly: true, guardianPhone: '+12025550142' }, family: null });
    expect(out).not.toContain('guardianScreening.');
    expect(out).toContain(html('guardianScreening.knownReachMeDirectly'));
    expect(out).toContain(html('guardianScreening.onDescription'));
    expect(out).toMatch(/role="switch" aria-checked="true"[^>]*>/);
    expect(out).not.toMatch(/role="switch"[^>]*disabled=""/);
    expect(out).not.toContain(html('guardianScreening.aParentSetsThis'));
    expect(out).not.toContain(html('guardianScreening.familyTitle'));
    expect(out).toContain(html('guardianScreening.setupIntroOn'));
    expect(out).toContain('(202) 555-0142');
  });

  it('off says the bot handles everything and the phone forwards all calls', () => {
    const out = render({ self: { stage: 'adult', knownContactsReachDirectly: false, guardianPhone: '+12025550142' }, family: null });
    expect(out).toContain(html('guardianScreening.offDescription'));
    expect(out).toContain(html('guardianScreening.setupIntroOff'));
  });

  it.each(['teen', 'child'] as const)('a %s sees the setting read-only, set by a parent', (stage) => {
    const out = render({ self: { stage, knownContactsReachDirectly: true, guardianPhone: null }, family: null });
    expect(out).toMatch(/role="switch"[^>]*disabled=""/);
    expect(out).toContain(html(stage === 'child' ? 'guardianScreening.aParentSetsThisChild' : 'guardianScreening.aParentSetsThis'));
  });

  it('with no bot number, says the number is not set up yet instead of showing codes', () => {
    const out = render({ self: { stage: 'adult', knownContactsReachDirectly: true, guardianPhone: null }, family: null });
    expect(out).toContain(html('guardianScreening.noBotNumberYet'));
    expect(out).not.toContain('<select');
    // The device notes still help before a number exists.
    expect(out).toContain('Live Voicemail');
  });

  it('a manager sees each member: a teen with both controls, a child with the fixed rule, an adult read-only', () => {
    const out = render({
      self: { stage: 'adult', knownContactsReachDirectly: true, guardianPhone: null },
      family: {
        status: 'ok',
        members: [
          { id: 't', name: 'Sky', stage: 'teen', knownContactsReachDirectly: true, teenUnknownCallersMayConnect: false },
          { id: 'c', name: 'Mia', stage: 'child', knownContactsReachDirectly: false, teenUnknownCallersMayConnect: false },
          { id: 'a', name: 'Robin', stage: 'adult', knownContactsReachDirectly: true, teenUnknownCallersMayConnect: false },
        ],
      },
    });
    expect(out).not.toContain('guardianScreening.');
    expect(out).toContain(html('guardianScreening.familyTitle'));
    expect(out).toContain(html('guardianScreening.knownReachThemDirectly', { name: 'Sky' }));
    expect(out).toContain(html('guardianScreening.teenUnknownMayConnect', { name: 'Sky' }));
    expect(out).not.toContain(html('guardianScreening.teenUnknownMayConnect', { name: 'Mia' }));
    expect(out).toContain(html('guardianScreening.childNeverUnknown'));
    expect(out).toContain(html('guardianScreening.theyChooseThis', { name: 'Robin' }));
    expect(out).toContain(html('guardianScreening.offDescriptionOther'));
    // Self, Sky's two, Mia's one, Robin's one.
    expect(out.match(/role="switch"/g)).toHaveLength(5);
  });

  it('a failed family read says so rather than showing nobody or defaults', () => {
    const out = render({ self: { stage: 'adult', knownContactsReachDirectly: true, guardianPhone: null }, family: { status: 'failed' } });
    expect(out).toContain(html('guardianScreening.couldNotLoadFamily'));
    expect(out).not.toContain(html('guardianScreening.noOtherMembers'));
  });
});
