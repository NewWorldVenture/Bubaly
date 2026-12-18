// components/modules/insurance-module.tsx — the Insurance hub. A household keeps
// its policies (family_insurance_policies): a parent or adult adds one through
// the Add policy dialog, opens one from its card to read its figures and call
// its agent or claims line, and removes it. Everyone else reads the policies
// that name them and is offered no write.
//
// Every control on the screen and in its two dialogs is driven here the way a
// user would: click, type, pick, submit; and the outcome is read back from the
// database, the screen and the toasts.
//
// The REAL InsuranceModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the realtime
// hook, the Supabase client, app context, toast, the locale provider,
// `window.confirm`, and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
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
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { InsuranceModule } = await import('@/components/modules/insurance-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TABLE = 'family_insurance_policies';
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let confirmAnswer: boolean;
let confirmAsked: string[];

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'teen', is_active: true, color: null, birthday: null };

// Today is 2026-10-10: the auto policy renews in 15 days, the dental one lapsed 9 days ago.
const AUTO = {
  id: 'pol-auto', family_id: FAMILY, is_active: true, policy_type: 'auto', insurer: 'Acme Mutual', policy_number: 'AC-1001',
  member_id: null, premium_amount: 100, premium_frequency: 'monthly', coverage_amount: 250000, deductible: 500,
  effective_date: '2026-01-15', renewal_date: '2026-10-25', agent_name: 'Pat Agent', agent_phone: '555-0100',
  claim_phone: '800-555-0199', notes: 'Bundled with the house', created_by: 'user-1',
};
const DENTAL = {
  id: 'pol-dental', family_id: FAMILY, is_active: true, policy_type: 'dental', insurer: 'Smile Co', policy_number: null,
  member_id: 'member-2', premium_amount: 30, premium_frequency: 'quarterly', coverage_amount: null, deductible: null,
  effective_date: null, renewal_date: '2026-10-01', agent_name: null, agent_phone: null,
  claim_phone: null, notes: null, created_by: 'user-1',
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  // 0084: `is_active boolean not null default true`, which the list's read filters on.
  db = createInMemorySupabase({ defaults: { [TABLE]: { is_active: true } } });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  confirmAnswer = true; confirmAsked = [];
  vi.stubGlobal('confirm', (message: string) => { confirmAsked.push(message); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(InsuranceModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const inserts = () => h.calls.filter((call) => call.table === TABLE && call.calls.includes('insert'));
const updates = () => h.calls.filter((call) => call.table === TABLE && call.calls.includes('update'));
const stored = (id: string) => db.table(TABLE).find((row) => row.id === id);
/** The policy cards on the page, by the insurer each one names. */
const cards = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && /Acme Mutual|Smile Co|Harbor Life/.test(text(node)));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');

const seed = () => db.seed(TABLE, [AUTO, DENTAL]);

/** The Add policy dialog, opened from the header. */
async function openAdd(): Promise<ReactNode> {
  await click(byName(screen(), t('insurance.addPolicy'), 'button'));
  return screen();
}

/** A policy's detail dialog, opened from its card. */
async function openDetail(insurer: string): Promise<ReactNode> {
  const card = cards(screen()).find((node) => has(node, insurer));
  if (!card) throw new Error(`no card for ${insurer}`);
  await click(card);
  return screen();
}

/**
 * Find a field of the Add policy dialog by its label, check it is the control
 * the form reads under `name`, save the policy with `value` in it, and return
 * the row the database now holds.
 */
async function saveWith(label: string, name: string, value: string, tag: string) {
  const tree = await openAdd();
  const control = field(tree, label);
  expect(control.type).toBe(tag);
  expect(control.props.name).toBe(name);
  expect(nodes(form(tree).props.children as ReactNode)).toContain(control);
  await submit(form(tree), { insurer: 'Harbor Life', [name]: value });
  expect(h.toasts.error).toEqual([]);
  const rows = db.table(TABLE);
  expect(rows).toHaveLength(1);
  return rows[0];
}

describe('the insurance hub', () => {
  it('CONTROL-C538D4BA6D2F a failed read shows the error with a retry that re-reads the policies', async () => {
    seed();
    h.readErrors = { [TABLE]: 'network down' };
    const broken = screen();
    expect(nodes(broken).find((node) => node.props.role === 'alert')).toBeTruthy();
    expect(has(broken, t('insuranceModule.couldNotLoadInsurancePolicies'))).toBe(true);
    expect(has(broken, 'Acme Mutual')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual([TABLE]);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(cards(healed).map((node) => has(node, 'Acme Mutual') || has(node, 'Smile Co'))).toEqual([true, true]);
  });

  it('with no policy the page says so and shows no summary', () => {
    const empty = screen();
    expect(has(empty, t('insurance.noPoliciesYet'))).toBe(true);
    expect(has(empty, t('insurance.annualPremiums'))).toBe(false);
  });

  it('the page adds up the premiums and names the renewals that are due or lapsed', () => {
    seed();
    const tree = screen();
    // 100 a month and 30 a quarter: 1,200 + 120 a year.
    expect(has(tree, '$1,320')).toBe(true);
    expect(has(tree, '$110')).toBe(true);
    expect(has(tree, t('insurance.renewsInDaysMany', { n: 15, date: 'Oct 25, 2026' }))).toBe(true);
    expect(has(tree, t('insurance.lapsedDaysAgoMany', { n: 9 }))).toBe(true);
  });

  describe('the header', () => {
    it('CONTROL-7FAAC7E5366B Add policy opens the Add a policy dialog, and is offered to a parent only', async () => {
      seed();
      const before = screen();
      expect(dialogs(before)).toHaveLength(0);
      await click(byName(before, t('insurance.addPolicy'), 'button'));
      expect(dialogTitles(screen())).toEqual([t('insurance.addAPolicy')]);

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'teen' });
      h.app.selfMember = BEN;
      const asTeen = screen();
      expect(allByName(asTeen, t('insurance.addPolicy'), 'button')).toHaveLength(0);
      expect(has(asTeen, t('insuranceModule.onlyPoliciesThatNameYou'))).toBe(true);
      // A teen reads the policy that names them, and not the household's.
      expect(cards(asTeen).map((node) => has(node, 'Smile Co'))).toEqual([true]);
    });
  });

  describe('a policy card', () => {
    it('CONTROL-862898E308C2 a card names its policy and opens the detail of that policy, not another', async () => {
      seed();
      const list = cards(screen());
      expect(list).toHaveLength(2);
      const [auto, dental] = [list.find((node) => has(node, 'Acme Mutual'))!, list.find((node) => has(node, 'Smile Co'))!];
      expect(text(auto)).toContain(t('insuranceModule.type.auto'));
      expect(text(auto)).toContain(t('insuranceModule.per.monthly', { amount: '$100' }));
      expect(text(dental)).toContain('Smile Co · Ben');
      expect(text(dental)).toContain(t('insuranceModule.per.quarterly', { amount: '$30' }));

      await click(dental);
      const dentalOpen = screen();
      expect(dialogTitles(dentalOpen)).toEqual([t('insuranceModule.detailTitle', { type: t('insuranceModule.type.dental') })]);
      expect(has(dialogs(dentalOpen)[0], 'Smile Co')).toBe(true);
      expect(has(dialogs(dentalOpen)[0], 'Acme Mutual')).toBe(false);

      await click(cards(dentalOpen).find((node) => has(node, 'Acme Mutual'))!);
      const autoOpen = screen();
      expect(dialogTitles(autoOpen)).toEqual([t('insuranceModule.detailTitle', { type: t('insuranceModule.type.auto') })]);
      expect(has(dialogs(autoOpen)[0], 'Acme Mutual')).toBe(true);
      expect(has(dialogs(autoOpen)[0], 'Smile Co')).toBe(false);
    });
  });

  describe('the Add a policy dialog', () => {
    it('CONTROL-4AEF5AF07847 a saved policy closes the dialog and says Policy added, written for this family by this user', async () => {
      const tree = await openAdd();
      await submit(form(tree), { insurer: 'Harbor Life' });
      expect(db.table(TABLE)).toHaveLength(1);
      expect(db.table(TABLE)[0]).toMatchObject({ family_id: FAMILY, created_by: h.app.userId, insurer: 'Harbor Life' });
      expect(h.toasts.success).toEqual([t('insuranceModule.policyAdded')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    // The table is not in the realtime publication: nothing but the page's own
    // re-read can put the new policy on it.
    it('a saved policy is on the page at once, with its premium in the total', async () => {
      seed();
      const tree = await openAdd();
      expect(field(tree, t('insurance.premium')).props.name).toBe('premium_amount');
      await submit(form(tree), { insurer: 'Harbor Life', policy_type: 'life', premium_amount: '50' });
      expect(h.refreshes).toEqual([TABLE]);
      const after = screen();
      expect(cards(after).map((node) => ['Acme Mutual', 'Smile Co', 'Harbor Life'].find((name) => has(node, name))).sort())
        .toEqual(['Acme Mutual', 'Harbor Life', 'Smile Co']);
      // 1,320 a year before; 50 a month more.
      expect(has(after, '$1,920')).toBe(true);
      expect(has(after, '$1,320')).toBe(false);
    });

    it('CONTROL-484BAA1DDCCA the dialog is titled Add a policy and its own close dismisses it without saving', async () => {
      const tree = await openAdd();
      const [dialog] = dialogs(tree);
      expect(dialog.props['aria-label']).toBe(t('insurance.addAPolicy'));
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(inserts()).toHaveLength(0);
    });

    it('CONTROL-49440E6AD6BC the form saves a policy with its defaults, and blanks as nothing rather than empty text', async () => {
      const tree = await openAdd();
      await submit(form(tree), { insurer: '  Harbor Life  ' });
      expect(inserts()).toHaveLength(1);
      expect(db.table(TABLE)[0]).toMatchObject({
        family_id: FAMILY, created_by: h.app.userId, policy_type: 'auto', insurer: 'Harbor Life', policy_number: null, member_id: null,
        premium_amount: null, premium_frequency: 'monthly', coverage_amount: null, deductible: null, effective_date: null,
        renewal_date: null, agent_name: null, agent_phone: null, claim_phone: null, notes: null,
      });
    });

    it('a failed save is reported and leaves the dialog open', async () => {
      const tree = await openAdd();
      faultOn = (table, calls) => (table === TABLE && calls.some((c) => c.method === 'insert') ? fail : null);
      await submit(form(tree), { insurer: 'Harbor Life' });
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(db.table(TABLE)).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual([t('insurance.addAPolicy')]);
    });

    it('CONTROL-6ABC8B571A8B the Type select offers every policy type, starts on Auto, and saves the one picked', async () => {
      const row = await saveWith(t('insurance.type'), 'policy_type', 'umbrella', 'select');
      expect(row.policy_type).toBe('umbrella');
      resetHookSlots(h.hooks);
      const select = field(await openAdd(), t('insurance.type'));
      expect(select.props.defaultValue).toBe('auto');
      expect(options(select).map((o) => o.props.value)).toEqual(['health', 'dental', 'vision', 'auto', 'home', 'renters', 'life', 'disability', 'umbrella', 'pet', 'travel', 'other']);
      expect(text(options(select).find((o) => o.props.value === 'umbrella'))).toContain(t('insuranceModule.type.umbrella'));
    });

    it('CONTROL-97D483168A6B the Insurer input is required: a blank one is refused before anything is written, a typed one is saved', async () => {
      const tree = await openAdd();
      const input = field(tree, t('insurance.insurer'));
      expect(input.type).toBe('input');
      expect(input.props.name).toBe('insurer');
      await submit(form(tree), { insurer: '   ' });
      expect(h.toasts.error).toEqual([t('insuranceModule.insurerIsRequired')]);
      expect(inserts()).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual([t('insurance.addAPolicy')]);

      await submit(form(screen()), { insurer: 'Northwind Assurance' });
      expect(db.table(TABLE).map((row) => row.insurer)).toEqual(['Northwind Assurance']);
    });

    it('CONTROL-904387541EDC the Policy number input saves the number typed', async () => {
      const row = await saveWith(t('insurance.policyNumber'), 'policy_number', ' HL-778899 ', 'input');
      expect(row.policy_number).toBe('HL-778899');
    });

    it('CONTROL-7894AD42167C the Covers select lists the whole family and each member, and saves the member picked', async () => {
      const row = await saveWith(t('insurance.covers'), 'member_id', 'member-2', 'select');
      expect(row.member_id).toBe('member-2');
      resetHookSlots(h.hooks);
      const select = field(await openAdd(), t('insurance.covers'));
      expect(select.props.defaultValue).toBe('');
      expect(options(select).map((o) => [o.props.value, text(o)])).toEqual([['', t('insurance.wholeFamily')], ['member-1', 'Ada'], ['member-2', 'Ben']]);
    });

    it('CONTROL-4DACF27AC4BF the Premium input saves the amount typed, as a number', async () => {
      const tree = await openAdd();
      expect(field(tree, t('insurance.premium')).props.type).toBe('number');
      resetHookSlots(h.hooks);
      const row = await saveWith(t('insurance.premium'), 'premium_amount', '87.5', 'input');
      expect(row.premium_amount).toBe(87.5);
    });

    it('CONTROL-09A1A84E27E8 the Billed select offers the four frequencies, starts on Monthly, and saves the one picked', async () => {
      const row = await saveWith(t('insurance.billed'), 'premium_frequency', 'semiannual', 'select');
      expect(row.premium_frequency).toBe('semiannual');
      resetHookSlots(h.hooks);
      const select = field(await openAdd(), t('insurance.billed'));
      expect(select.props.defaultValue).toBe('monthly');
      expect(options(select).map((o) => [o.props.value, text(o)])).toEqual([
        ['monthly', t('insuranceModule.frequency.monthly')], ['quarterly', t('insuranceModule.frequency.quarterly')],
        ['semiannual', t('insuranceModule.frequency.semiannual')], ['annual', t('insuranceModule.frequency.annual')],
      ]);
    });

    it('CONTROL-72202CC7970D the Coverage amount input saves the amount typed, as a number', async () => {
      const row = await saveWith(t('insurance.coverageAmount'), 'coverage_amount', '325000', 'input');
      expect(row.coverage_amount).toBe(325000);
    });

    it('CONTROL-7124D5621A5E the Deductible input saves the amount typed, as a number', async () => {
      const row = await saveWith(t('insurance.deductible'), 'deductible', '750', 'input');
      expect(row.deductible).toBe(750);
    });

    it('CONTROL-8B8DB130D1C1 the Effective date input saves the day picked, as written', async () => {
      const tree = await openAdd();
      expect(field(tree, t('insurance.effectiveDate')).props.type).toBe('date');
      resetHookSlots(h.hooks);
      const row = await saveWith(t('insurance.effectiveDate'), 'effective_date', '2026-02-03', 'input');
      expect(row.effective_date).toBe('2026-02-03');
      expect(row.renewal_date).toBeNull();
    });

    it('CONTROL-12B41B72CC90 the Renewal date input saves the day picked, as written', async () => {
      const tree = await openAdd();
      expect(field(tree, t('insurance.renewalDate')).props.type).toBe('date');
      resetHookSlots(h.hooks);
      const row = await saveWith(t('insurance.renewalDate'), 'renewal_date', '2027-03-01', 'input');
      expect(row.renewal_date).toBe('2027-03-01');
      expect(row.effective_date).toBeNull();
    });

    it('CONTROL-4651CCA5C599 the Agent name input saves the name typed', async () => {
      const row = await saveWith(t('insurance.agentName'), 'agent_name', ' Robin Broker ', 'input');
      expect(row.agent_name).toBe('Robin Broker');
    });

    it('CONTROL-395D4DAE0965 the Agent phone input saves the number typed', async () => {
      const row = await saveWith(t('insurance.agentPhone'), 'agent_phone', '555-0142', 'input');
      expect(row.agent_phone).toBe('555-0142');
      expect(row.claim_phone).toBeNull();
    });

    it('CONTROL-07369196F7AD the Claims phone input saves the number typed', async () => {
      const row = await saveWith(t('insurance.claimsPhone'), 'claim_phone', '800-555-0177', 'input');
      expect(row.claim_phone).toBe('800-555-0177');
      expect(row.agent_phone).toBeNull();
    });

    it('CONTROL-AA921A33A754 the Notes box saves the note typed', async () => {
      const row = await saveWith(t('insurance.notes'), 'notes', ' Rider for the piano ', 'textarea');
      expect(row.notes).toBe('Rider for the piano');
    });

    it('CONTROL-43E35F2C57CB Cancel closes the dialog and saves nothing', async () => {
      const tree = await openAdd();
      const cancel = byName(form(tree), t('insurance.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(inserts()).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-9A825130E20B Add policy is the form’s submit, and is disabled while the save is on its way', async () => {
      const tree = await openAdd();
      const add = byName(form(tree), t('insurance.addPolicy'), 'button');
      expect(add.props.type).toBe('submit');
      expect(add.props.disabled).toBe(false);

      faultOn = (table, calls) => (table === TABLE && calls.some((c) => c.method === 'insert') ? fail : null);
      const saving = submit(form(tree), { insurer: 'Harbor Life' });
      const during = byName(form(screen()), t('insurance.addPolicy'), 'button');
      expect(during.props.disabled).toBe(true);
      expect(during.props['data-loading']).toBe(true);
      await saving;

      // The save failed: the button is offered again, to retry.
      expect(h.toasts.error).toEqual([failed]);
      expect(byName(form(screen()), t('insurance.addPolicy'), 'button').props.disabled).toBe(false);
    });
  });

  describe('a policy’s detail dialog', () => {
    it('CONTROL-E203135AF3D2 the detail shows the policy’s own figures and who it covers', async () => {
      seed();
      const [auto] = dialogs(await openDetail('Acme Mutual'));
      const facts = nodes(auto).filter((node) => node.type === 'dt').map((dt) => text(dt));
      expect(facts).toEqual([
        t('insuranceModule.row.insurer'), t('insuranceModule.row.policyNumber'), t('insuranceModule.row.covers'), t('insuranceModule.row.premium'),
        t('insuranceModule.row.coverage'), t('insuranceModule.row.deductible'), t('insuranceModule.row.effective'), t('insuranceModule.row.renews'),
      ]);
      expect(nodes(auto).filter((node) => node.type === 'dd').map((dd) => text(dd))).toEqual([
        'Acme Mutual', 'AC-1001', t('insuranceModule.wholeFamily'), '$100/mo ($1,200/yr)', '$250,000', '$500', 'Jan 15, 2026', 'Oct 25, 2026',
      ]);
      expect(has(auto, 'Bundled with the house')).toBe(true);

      resetHookSlots(h.hooks);
      const [dental] = dialogs(await openDetail('Smile Co'));
      // A policy for one member names them; a figure it does not hold is left out.
      expect(nodes(dental).filter((node) => node.type === 'dd').map((dd) => text(dd))).toEqual(['Smile Co', 'Ben', '$30/qtr ($120/yr)', 'Oct 1, 2026']);
    });

    it('CONTROL-83E78B581E1B the dialog is titled for the policy’s type and its own close dismisses it', async () => {
      seed();
      const [dialog] = dialogs(await openDetail('Acme Mutual'));
      expect(dialog.props['aria-label']).toBe('Auto insurance');
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(updates()).toHaveLength(0);
    });

    it('CONTROL-CE9FA44D4E7F the agent’s number is a link that calls the agent', async () => {
      seed();
      const [dialog] = dialogs(await openDetail('Acme Mutual'));
      const link = byName(dialog, '555-0100', 'a');
      expect(link.props.href).toBe('tel:555-0100');
      expect(has(dialog, 'Pat Agent')).toBe(true);

      resetHookSlots(h.hooks);
      const [dental] = dialogs(await openDetail('Smile Co'));
      expect(nodes(dental).filter((node) => node.type === 'a')).toHaveLength(0);
    });

    it('CONTROL-5612F5B57564 the claims number is a link that calls the claims line', async () => {
      seed();
      const [dialog] = dialogs(await openDetail('Acme Mutual'));
      const link = byName(dialog, '800-555-0199', 'a');
      expect(link.props.href).toBe('tel:800-555-0199');
      expect(has(dialog, t('insurance.claims'))).toBe(true);
      expect(nodes(dialog).filter((node) => node.type === 'a').map((a) => a.props.href)).toEqual(['tel:555-0100', 'tel:800-555-0199']);
    });

    it('CONTROL-FFC3271E5D41 Remove asks first, then retires that policy and no other, and a decline changes nothing', async () => {
      seed();
      confirmAnswer = false;
      await click(byName(dialogs(await openDetail('Acme Mutual'))[0], t('insurance.remove'), 'button'));
      expect(confirmAsked).toEqual([t('insuranceModule.removeThisPolicy')]);
      expect(updates()).toHaveLength(0);
      expect(stored('pol-auto')).toMatchObject({ is_active: true });
      expect(dialogs(screen())).toHaveLength(1);

      confirmAnswer = true;
      await click(byName(dialogs(screen())[0], t('insurance.remove'), 'button'));
      expect(stored('pol-auto')).toMatchObject({ is_active: false });
      expect(stored('pol-dental')).toMatchObject({ is_active: true });
      expect(h.toasts).toEqual({ success: [t('insuranceModule.policyRemoved')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
    });

    // Unpublished table, and the list reads active policies only: the page's own
    // re-read is what takes the card away.
    it('a removed policy leaves the page at once, and takes its premium out of the total', async () => {
      seed();
      const tree = await openDetail('Acme Mutual');
      expect(has(tree, '$1,320')).toBe(true);
      await click(byName(dialogs(tree)[0], t('insurance.remove'), 'button'));
      expect(stored('pol-auto')).toMatchObject({ is_active: false });
      expect(h.refreshes).toEqual([TABLE]);
      const after = screen();
      expect(cards(after).map((node) => has(node, 'Smile Co'))).toEqual([true]);
      expect(has(after, 'Acme Mutual')).toBe(false);
      expect(has(after, '$1,320')).toBe(false);
      expect(has(after, '$120')).toBe(true);
    });

    it('a removal that fails, or that the database refuses, is reported and leaves the policy open', async () => {
      seed();
      const tree = await openDetail('Acme Mutual');
      faultOn = (table, calls) => (table === TABLE && calls.some((c) => c.method === 'update') ? fail : null);
      await click(byName(dialogs(tree)[0], t('insurance.remove'), 'button'));
      expect(h.toasts.error).toEqual([failed]);

      // Under RLS a refused update answers no error and no row: here the row is not the database's to change.
      faultOn = null;
      db.table(TABLE).splice(0);
      await click(byName(dialogs(screen())[0], t('insurance.remove'), 'button'));
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([]);
      expect(dialogTitles(screen())).toEqual(['Auto insurance']);
    });

    it('a teen reading their own policy is not offered Remove', async () => {
      seed();
      Object.assign(h.app, { role: 'teen' });
      h.app.selfMember = BEN;
      const [dialog] = dialogs(await openDetail('Smile Co'));
      expect(allByName(dialog, t('insurance.remove'), 'button')).toHaveLength(0);
      expect(allByName(dialog, t('insurance.close'), 'button')).toHaveLength(1);
    });

    it('CONTROL-DD3D57AB7769 Close dismisses the detail and changes nothing', async () => {
      seed();
      const [dialog] = dialogs(await openDetail('Acme Mutual'));
      await click(byName(dialog, t('insurance.close'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(updates()).toHaveLength(0);
      expect(stored('pol-auto')).toMatchObject({ is_active: true });
    });
  });
});
