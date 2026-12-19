// components/vacations/trip-emergency.tsx — a trip's Emergency tab. On top of
// the two editable lists (contacts, medical information) it shows an emergency
// summary: each contact with a tap-to-call link, each traveller's medical
// essentials, a Print button, and, when either read fails, an error with a
// retry that re-reads both.
//
// The REAL TripEmergency (and the real TripCrudSection under it), rendered with
// tests/helpers/module-harness.tsx against an InMemorySupabase. Only module
// boundaries are replaced: the realtime hook, the Supabase client, app context,
// toast, the locale provider, the browser (print) and the UI primitives.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    LoadingBlock: () => null,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { TripEmergency } = await import('@/components/vacations/trip-emergency');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const CONTACTS = 'vacation_emergency_contacts';
const MEDICAL = 'vacation_medical_information';

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };

let db: ReturnType<typeof createInMemorySupabase>;
let printed: number;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  printed = 0;
  vi.stubGlobal('window', { print: () => { printed += 1; } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const draw = (): ReactNode => render(h.hooks, createElement(TripEmergency, { vacationId: 'trip-1' }));

/** The emergency summary: the block under the "Emergency summary" heading. */
function summary(tree: ReactNode): Node {
  const heading = nodes(tree).find((n) => n.type === 'h2' && text(n).includes(t('tripEmergency.emergencySummary')));
  if (!heading) throw new Error('no emergency summary');
  const block = nodes(tree).find((n) => n.type === 'div' && nodes(n.props.children as ReactNode).includes(heading)
    && String(n.props.className ?? '').includes('rose-500/30'));
  if (!block) throw new Error('no emergency summary block');
  return block;
}
const summaryAlert = (tree: ReactNode) => nodes(tree).find((n) => n.props.role === 'alert' && text(n).includes(t('tripEmergency.couldNotLoadTheEmergency')));

function seed() {
  db.seed(CONTACTS, [
    { id: 'c-1', family_id: FAMILY, vacation_id: 'trip-1', name: 'Dr. Okafor', category: 'doctor', relationship: null, phone: '+351 21 555 0101', email: null, address: null, notes: null },
    { id: 'c-2', family_id: FAMILY, vacation_id: 'trip-1', name: 'Aunt May', category: null, relationship: 'aunt', phone: null, email: 'may@example.invalid', address: null, notes: null },
  ]);
  db.seed(MEDICAL, [
    { id: 'm-1', family_id: FAMILY, vacation_id: 'trip-1', member_id: 'member-2', blood_type: 'O+', allergies: 'Peanuts', conditions: null, medications: 'Inhaler', insurance_provider: null, insurance_number: null, physician: null, physician_phone: null, notes: null },
  ]);
}

describe("a trip's emergency summary", () => {
  it('shows the read error with a retry that re-reads both lists and then shows the summary', async () => {
    seed();
    // Both reads failed when the tab opened.
    h.readErrors[CONTACTS] = 'database unavailable';
    h.readErrors[MEDICAL] = 'database unavailable';
    let tree = draw();
    const alert = summaryAlert(tree);
    expect(alert).toBeDefined();
    expect(has(tree, t('tripEmergency.emergencySummary'))).toBe(false);
    const retry = nodes(alert).find((n) => n.type === 'button') as Node;
    expect(text(retry)).toBe('Try again');

    // The database is back; the retry re-reads both tables with the summary's own fetchers.
    await click(retry);

    expect(h.refreshes).toEqual(expect.arrayContaining([CONTACTS, MEDICAL]));
    tree = draw();
    expect(summaryAlert(tree)).toBeUndefined();
    const block = summary(tree);
    expect(has(block, 'Dr. Okafor')).toBe(true);
    expect(has(block, 'Ben · O+')).toBe(true);
  });

  it('keeps the error on screen when the retry fails again', async () => {
    seed();
    h.readErrors[CONTACTS] = 'database unavailable';
    h.fault = (table) => (table === CONTACTS ? { message: 'still down' } : null);
    const alert = summaryAlert(draw()) as Node;
    await click(nodes(alert).find((n) => n.type === 'button') as Node);
    expect(h.refreshes).toEqual(expect.arrayContaining([CONTACTS, MEDICAL]));
    expect(summaryAlert(draw())).toBeDefined();
  });

  it('prints the page from its Print button', async () => {
    seed();
    const block = summary(draw());
    const print = byName(block, t('tripEmergency.print'));
    expect(print.type).toBe('button');
    expect(print.props.type).toBe('button');
    expect(printed).toBe(0);

    await click(print);

    expect(printed).toBe(1);
  });

  it("calls a contact from the tap-to-call link on the contact's phone number", () => {
    seed();
    const block = summary(draw());
    const links = nodes(block).filter((n) => n.type === 'a');
    // Only the contact with a phone gets a link; Aunt May has none.
    expect(links).toHaveLength(1);
    const call = byName(block, '+351 21 555 0101', 'a');
    expect(call.props.href).toBe('tel:+351 21 555 0101');
    expect(has(block, 'Aunt May')).toBe(true);
  });

  it('lists each traveller with blood type, allergies and medications', () => {
    seed();
    const block = summary(draw());
    expect(has(block, t('tripEmergency.medical'))).toBe(true);
    expect(has(block, `Ben · O+ · ${t('tripEmergency.allergiesLine', { value: 'Peanuts' })} · ${t('tripEmergency.medsLine', { value: 'Inhaler' })}`)).toBe(true);
  });

  it("shows a child only their own medical detail in the summary", () => {
    seed();
    db.seed(MEDICAL, [{ id: 'm-2', family_id: FAMILY, vacation_id: 'trip-1', member_id: 'member-1', blood_type: 'A-', allergies: null, conditions: null, medications: null, insurance_provider: null, insurance_number: null, physician: null, physician_phone: null, notes: null }]);
    Object.assign(h.app, { role: 'child' });
    h.app.selfMember = BEN;
    const block = summary(draw());
    expect(has(block, 'Ben · O+')).toBe(true);
    expect(has(block, 'Ada · A-')).toBe(false);
  });

  it("words each contact's type in the reader's language, not as its stored value", () => {
    seed();
    db.seed(CONTACTS, [{ id: 'c-3', family_id: FAMILY, vacation_id: 'trip-1', name: 'Policia', category: 'local_emergency', relationship: null, phone: '112', email: null, address: null, notes: null }]);
    const block = summary(draw());
    expect(has(block, `(${t('tripLabel.localEmergency')})`)).toBe(true);
    expect(has(block, `(${t('tripLabel.doctor')})`)).toBe(true);
    expect(has(block, 'local_emergency')).toBe(false);
  });

  it('shows no summary when the trip has no contacts or medical detail', () => {
    const tree = draw();
    expect(has(tree, t('tripEmergency.emergencySummary'))).toBe(false);
    expect(has(tree, t('tripEmergency.noEmergencyContacts'))).toBe(true);
  });
});
