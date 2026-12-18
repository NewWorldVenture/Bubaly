// A new parent used to pass six screens to reach Done (profile, family name,
// calendar, about, members, PIN) — six taps even when every answer was a
// default or a skip, and real runs averaged about nine and a half minutes.
// Now the only required screen is the first one, and it arrives filled in:
// the name from sign-up, the family name from the last name, the time zone from
// the browser. Every screen offers "Finish later", which saves the family at
// once and leaves the rest to /dashboard/setup. So a parent can finish in one
// tap (Finish later on the first screen) or two (Continue to see the calendar
// payoff, then Finish later). Driven through the real wizard, the real flow
// model and the real tracker, writing to the in-memory database.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { byName, click, has, nodes, render, settle } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import {
  DRAFT_STORAGE_KEY, ONBOARDING_FLOW, OPTIONAL_STEPS, REQUIRED_STEPS, FINISH_LATER_EVENT, MIGRATE_FROM_ONBOARDING,
  canAdvance, canFinishLater, emptyDraft, parseDraftState, serializeDraftState, suggestFamilyName,
} from '@/lib/onboarding/flow';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const m = vi.hoisted(() => ({ finish: vi.fn(), push: vi.fn(), refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push, refresh: m.refresh }) }));
vi.mock('@/app/onboarding/actions', () => ({ previewCalendarImportAction: vi.fn(), finalizeOnboardingAction: m.finish }));
vi.mock('@/app/onboarding/calendar-actions', () => ({ startCalendarConnectionAction: vi.fn(), previewConnectedCalendarAction: vi.fn() }));
vi.mock('@/components/outcomes/do-one-thing-card', () => ({ DoOneThingCard: () => null }));

const { OnboardingWizard } = await import('@/components/onboarding/onboarding-wizard');
const { SOURCE_MESSAGES } = await import('@/lib/i18n/messages');
const { translate } = await import('@/lib/i18n/translate');

const t = (key: string, vars?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, vars);
const OWNER = { userId: '11111111-1111-4111-8111-111111111111', familyId: null };
let db: ReturnType<typeof createInMemorySupabase>;
let storage: Map<string, string>;
// Signed up as "Ada Lovelace": the page hands the wizard both halves of the name.
const wizard = (props: Partial<Parameters<typeof OnboardingWizard>[0]> = {}) =>
  render(h.hooks, createElement(OnboardingWizard, { expectedOwner: OWNER, initialName: 'Ada', initialLastName: 'Lovelace', ...props }));
const events = () => db.table('onboarding_events') as unknown as Array<{ step: string; phase: string; user_id: string | null; meta?: unknown }>;
const saved = () => m.finish.mock.calls.map(([payload]) => payload as { family: { name: string }; details: { householdAnswered: boolean } });

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  m.finish.mockReset().mockResolvedValue({ ok: true, data: { familyId: '22222222-2222-4222-8222-222222222222' } });
  m.push.mockReset();
  m.refresh.mockReset();
  storage = new Map();
  vi.stubGlobal('window', {});
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the only required screen is the first one, and it comes filled in', () => {
  it('has one required step, and every step after it is optional', () => {
    expect(REQUIRED_STEPS).toEqual(['profile']);
    expect(ONBOARDING_FLOW).toEqual(['profile', ...OPTIONAL_STEPS, 'done']);
    expect(ONBOARDING_FLOW).not.toContain('family');
  });

  it('names the family after the last name from sign-up, so the first screen can be left as it is', () => {
    const draft = emptyDraft({ name: 'Ada', lastName: 'Lovelace', familyName: suggestFamilyName('Ada', 'Lovelace') });
    expect(draft.familyName).toBe('The Lovelace Family');
    expect(canAdvance('profile', draft)).toBe(true);
  });

  it('offers Finish later on every screen once the first one is filled in, and not before', () => {
    const filled = emptyDraft({ name: 'Ada', familyName: 'The Lovelace Family' });
    for (const step of ['profile', ...OPTIONAL_STEPS] as const) expect(canFinishLater(step, filled)).toBe(true);
    expect(canFinishLater('done', filled)).toBe(false);
    expect(canFinishLater('value', emptyDraft())).toBe(false);
  });

  it('resumes a draft saved on the old family-name screen on the first screen', () => {
    const restored = parseDraftState(JSON.stringify({ v: 1, step: 'family', draft: { name: 'Ada', familyName: 'The Lovelace Family' } }));
    expect(restored?.step).toBe('profile');
    expect(restored?.draft.familyName).toBe('The Lovelace Family');
  });
});

describe('a parent finishes in one or two taps', () => {
  it('one tap: Finish later on the pre-filled first screen saves the family and shows Done', async () => {
    const tree = wizard();
    await settle();
    expect(has(tree, t('onboardingCopy.youAndYourFamilyTitle'))).toBe(true);

    await click(byName(wizard(), t('onboardingCopy.finishLater')));
    const done = wizard();

    expect(m.finish).toHaveBeenCalledTimes(1);
    expect(saved()[0].family.name).toBe('The Lovelace Family');
    expect(has(done, t('onboardingCopy.allSet', { name: 'Ada' }))).toBe(true);
    // Done points back at the rest of setup.
    expect(nodes(done).some((node) => node.props.href === '/dashboard/setup')).toBe(true);
    expect(m.push).not.toHaveBeenCalled();
  });

  it('two taps: Continue to the calendar screen, then Finish later', async () => {
    wizard();
    await settle();
    await click(byName(wizard(), t('phoneAuth.continue')));
    const value = wizard();
    expect(has(value, t('onboardingCopy.valueTitle'))).toBe(true);

    await click(byName(value, t('onboardingCopy.finishLater')));
    expect(m.finish).toHaveBeenCalledTimes(1);
    expect(has(wizard(), t('onboardingCopy.allSet', { name: 'Ada' }))).toBe(true);
  });

  it('records the Finish later tap and the finish, so time to done can be measured', async () => {
    wizard();
    await settle();
    await click(byName(wizard(), t('phoneAuth.continue')));
    await click(byName(wizard(), t('onboardingCopy.finishLater')));
    await settle();

    expect(events().map((row) => [row.step, row.phase])).toEqual([
      ['profile', 'started'], ['value', 'step'], [FINISH_LATER_EVENT, 'step'], ['done', 'completed'],
    ]);
    expect(events().find((row) => row.step === FINISH_LATER_EVENT)).toMatchObject({ user_id: OWNER.userId, meta: { from: 'value' } });
    expect(events().every((row) => row.user_id === OWNER.userId)).toBe(true);
  });

  it('leaving About with Finish later is not answering it, as with Skip', async () => {
    storage.set(DRAFT_STORAGE_KEY, serializeDraftState('about', emptyDraft({ name: 'Ada', familyName: 'The Lovelace Family', aboutAnswered: true }), true));
    wizard();
    await settle();
    await click(byName(wizard(), t('onboardingCopy.finishLater')));
    expect(saved()[0].details.householdAnswered).toBe(false);
  });

  it('skipping the PIN, the last screen, is finishing later too', async () => {
    storage.set(DRAFT_STORAGE_KEY, serializeDraftState('pin', emptyDraft({ name: 'Ada', familyName: 'The Lovelace Family' }), true));
    wizard();
    await settle();
    await click(byName(wizard(), t('onboardingCopy.skipPin')));
    await settle();
    expect(m.finish).toHaveBeenCalledTimes(1);
    expect(events().find((row) => row.step === FINISH_LATER_EVENT)).toMatchObject({ meta: { from: 'pin' } });
  });
});

describe('coming from another app', () => {
  it('the calendar screen offers the importer: it saves the family first, then opens it', async () => {
    storage.set(DRAFT_STORAGE_KEY, serializeDraftState('value', emptyDraft({ name: 'Ada', familyName: 'The Lovelace Family' }), true));
    const value = wizard();
    await settle();
    expect(has(value, t('onboardingCopy.comingFromAnotherApp'))).toBe(true);

    await click(byName(wizard(), t('onboardingCopy.bringMyThingsOver')));
    await settle();
    expect(m.finish).toHaveBeenCalledTimes(1);
    expect(m.push).toHaveBeenCalledExactlyOnceWith(MIGRATE_FROM_ONBOARDING);
    expect(MIGRATE_FROM_ONBOARDING).toBe('/dashboard/migrate?from=onboarding');
    expect(events().find((row) => row.step === FINISH_LATER_EVENT)).toMatchObject({ meta: { from: 'value', to: 'migrate' } });
  });

  it('a selected plan to review keeps them on Done instead of jumping to the importer', async () => {
    storage.set(DRAFT_STORAGE_KEY, serializeDraftState('value', emptyDraft({ name: 'Ada', familyName: 'The Lovelace Family' }), true));
    wizard({ reviewPlan: 'plus_annual' });
    await settle();
    await click(byName(wizard({ reviewPlan: 'plus_annual' }), t('onboardingCopy.bringMyThingsOver')));
    await settle();
    expect(m.finish).toHaveBeenCalledTimes(1);
    expect(m.push).not.toHaveBeenCalled();
    expect(has(wizard({ reviewPlan: 'plus_annual' }), t('onboardingWizard.reviewSelectedPlan'))).toBe(true);
  });

  it('a failed save stays on the screen and opens nothing', async () => {
    m.finish.mockResolvedValueOnce({ ok: false, error: 'Save unavailable' });
    storage.set(DRAFT_STORAGE_KEY, serializeDraftState('value', emptyDraft({ name: 'Ada', familyName: 'The Lovelace Family' }), true));
    wizard();
    await settle();
    await click(byName(wizard(), t('onboardingCopy.bringMyThingsOver')));
    await settle();
    expect(m.push).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual(['Save unavailable']);
    expect(storage.has(DRAFT_STORAGE_KEY)).toBe(true);
  });
});
