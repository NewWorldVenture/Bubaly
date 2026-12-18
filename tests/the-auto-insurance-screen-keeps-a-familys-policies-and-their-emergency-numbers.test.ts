// components/auto/insurance-client.tsx — the Auto insurance screen. A family
// keeps its auto policies here: each card carries one-tap claim, roadside and
// agent numbers, expands into the full policy, and can be edited or deleted;
// one dialog adds or edits a policy.
//
// The REAL InsuranceClient, rendered with tests/helpers/module-harness.tsx, and
// the REAL server actions (app/(app)/dashboard/auto/actions.ts) and page read
// (lib/auto/queries.ts getPolicies / getVehicles) against an InMemorySupabase.
// The screen is a server page's props, so it is re-read exactly when an action
// calls revalidatePath for it, and never otherwise: what a test reads after a
// write is what the family would see.
//
// Only module boundaries are replaced: the session (requireUserContext), the
// server Supabase client, next/cache, the confirm dialog (it answers
// `h.confirmAnswer` and records what it was asked), the locale provider and the
// UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { Tables } from '@/lib/database.types';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, click, form, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { FAMILY_A, FAMILY_B, userIdOf } from './helpers/role-callers';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  client: null as unknown, revalidated: [] as string[], stale: true,
  asked: [] as { title: string; body?: string; confirmLabel?: string }[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { server.asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/lib/supabase/auth', async () => {
  const { contextFor } = await import('./helpers/role-callers');
  return { requireUserContext: async () => contextFor('parent') };
});
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => server.client }));
vi.mock('next/cache', () => ({
  revalidatePath: (path: string) => { server.revalidated.push(path); server.stale = true; },
}));

const { InsuranceClient } = await import('@/components/auto/insurance-client');
const { getPolicies, getVehicles } = await import('@/lib/auto/queries');

type Policy = Tables<'auto_insurance_policies'>;
type Vehicle = Tables<'vehicles'>;

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const L = (key: string) => t(`insuranceClient.${key}`);
const PARENT = userIdOf('parent');
const TABLE = 'auto_insurance_policies';
const PAGE = '/dashboard/auto/insurance';

const BLUEBIRD = { id: 'vehicle-1', family_id: FAMILY_A, nickname: 'Bluebird', year: 2019, make: 'Subaru', model: 'Outback', created_at: '2026-02-01T00:00:00Z', deleted_at: null };
const CIVIC = { id: 'vehicle-2', family_id: FAMILY_A, nickname: null, year: 2021, make: 'Honda', model: 'Civic', created_at: '2026-01-01T00:00:00Z', deleted_at: null };

/** A complete policy. It expires first, so it is the first card. */
const ACME = {
  id: 'policy-1', family_id: FAMILY_A, created_by: PARENT, deleted_at: null,
  vehicle_id: 'vehicle-1', provider: 'Acme Mutual', policy_number: 'AM-1001', naic: '12345',
  coverage_summary: 'Full coverage with glass', liability_limits: '50/100/50',
  deductible_collision: 500, deductible_comprehensive: 250,
  agent_name: 'Dana Whitlock', agent_phone: '+15551230003', claims_phone: '+15551230001', roadside_phone: '+15551230002',
  effective_on: '2026-04-25', expires_on: '2026-10-25', premium: 612.4, premium_period: 'monthly',
  is_active: true, status: 'active', notes: 'Paperless billing',
};
/** A bare, inactive policy with no numbers. It has no expiry, so it is the second card. */
const ZENITH = {
  id: 'policy-2', family_id: FAMILY_A, created_by: PARENT, deleted_at: null,
  vehicle_id: null, provider: 'Zenith Auto', policy_number: 'ZN-2002', naic: '67890',
  coverage_summary: null, liability_limits: null, deductible_collision: null, deductible_comprehensive: null,
  agent_name: null, agent_phone: null, claims_phone: null, roadside_phone: null,
  effective_on: null, expires_on: null, premium: null, premium_period: 'annual',
  is_active: false, status: 'active', notes: null,
};

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;
let props: { policies: Policy[]; vehicles: Vehicle[] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { [TABLE]: { deleted_at: null } } });
  db.seed('vehicles', [BLUEBIRD, CIVIC]);
  faultOn = null;
  server.client = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  server.revalidated = [];
  server.stale = true;
  server.asked = [];
  h.confirmAnswer = true;
  props = { policies: [], vehicles: [] };
  h.timeZone = 'America/New_York';
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/**
 * The screen. The page's props are read again only after an action has
 * revalidated the page (and on arrival), as Next does.
 */
async function screen(): Promise<ReactNode> {
  if (server.stale) {
    const reading = faultOn;
    faultOn = null;
    props = { policies: await getPolicies(FAMILY_A, { role: 'parent', userId: PARENT }), vehicles: await getVehicles(FAMILY_A) };
    faultOn = reading;
    server.stale = false;
  }
  return render(h.hooks, createElement(InsuranceClient, props));
}

const stored = () => db.table(TABLE);
const live = () => stored().filter((row) => row.deleted_at === null);
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map((node) => text(node));
const details = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'dl');
const writes = (calls: FaultCall[]) => calls.some((call) => call.method === 'insert' || call.method === 'update');

/** The control a label wraps, found by the words the user reads beside it. */
function control(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).filter((node) => node.type === 'label').find((node) => {
    const caption = nodes(node.props.children as ReactNode).find((child) => child.type === 'span');
    return (caption ? text(caption) : text(node)).trim() === label;
  });
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const found = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!found) throw new Error(`field ${label} holds no control`);
  return found;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);

/** Each card's expand toggle, in card order: the card buttons that are neither Edit nor Delete. */
function toggles(tree: ReactNode): Node[] {
  const named = new Set([L('edit'), L('delete'), L('addPolicy')]);
  return nodes(tree).filter((node) => node.type === 'button' && !named.has(text(node).trim()));
}

/**
 * Submit the open dialog the way the browser does: the form's own `action`
 * with a FormData of every named control's value, a checkbox only when ticked.
 * `typed` holds what the user changed, keyed by the control they changed.
 */
async function submit(tree: ReactNode, typed: Map<Node, string | boolean> = new Map()): Promise<void> {
  const open = form(tree);
  const byFieldName = new Map<string, string | boolean>();
  for (const [field, value] of typed) byFieldName.set(String(field.props.name), value);
  const fd = new FormData();
  for (const field of nodes(open.props.children as ReactNode)) {
    const name = field.props.name;
    if (typeof name !== 'string') continue;
    if (field.props.type === 'checkbox') {
      if (byFieldName.has(name) ? byFieldName.get(name) : field.props.defaultChecked) fd.append(name, 'on');
      continue;
    }
    fd.append(name, String(byFieldName.has(name) ? byFieldName.get(name) : field.props.value ?? field.props.defaultValue ?? ''));
  }
  await (open.props.action as (data: FormData) => unknown)(fd);
  await settle();
}

async function openAdd(): Promise<ReactNode> {
  await click(byName(await screen(), L('addPolicy'), 'button'));
  return screen();
}

/** The saved policy's card with its full details open. */
async function expanded(): Promise<ReactNode> {
  const tree = await screen();
  expect(toggles(tree)).toHaveLength(1);
  await click(toggles(tree)[0]);
  return screen();
}

type FieldCase = {
  title: string;
  label: string;
  name: string;
  tag: 'input' | 'select' | 'textarea';
  inputType?: string;
  /** What the control holds in a new policy's dialog. */
  blank: string;
  value: string;
  /** Other fields the user fills so this one has somewhere to show. */
  also?: [label: string, value: string][];
  saved: Record<string, unknown>;
  shows: (tree: ReactNode) => void;
};

const telLink = (tree: ReactNode, name: string) => byName(tree, name, 'a').props.href;

const FIELDS: FieldCase[] = [
  {
    title: 'CONTROL-AEEE63CEAC10 the Provider field names the insurer on the saved policy and its card',
    label: L('provider'), name: 'provider', tag: 'input', blank: '', value: 'Northwind Mutual',
    saved: { provider: 'Northwind Mutual' },
    shows: (tree) => expect(has(tree, 'Northwind Mutual')).toBe(true),
  },
  {
    title: 'CONTROL-5BF55AB40CA1 the Policy number field is saved and shown on the card',
    label: L('policyNumber'), name: 'policy_number', tag: 'input', blank: '', value: 'NW-778-Q',
    saved: { policy_number: 'NW-778-Q' },
    shows: (tree) => expect(has(tree, 'NW-778-Q')).toBe(true),
  },
  {
    title: 'CONTROL-18419ADD1994 the Vehicle select offers the family\'s vehicles and ties the policy to the one picked',
    label: L('vehicle'), name: 'vehicle_id', tag: 'select', blank: '', value: 'vehicle-2',
    saved: { vehicle_id: 'vehicle-2' },
    shows: (tree) => { expect(has(tree, '2021 Honda Civic')).toBe(true); expect(has(tree, 'Bluebird')).toBe(false); },
  },
  {
    title: 'CONTROL-640E38E16D6F the Coverage summary textarea is saved and shown on the card',
    label: L('coverageSummary'), name: 'coverage_summary', tag: 'textarea', blank: '', value: 'Collision, glass and a rental car',
    saved: { coverage_summary: 'Collision, glass and a rental car' },
    shows: (tree) => expect(has(tree, 'Collision, glass and a rental car')).toBe(true),
  },
  {
    title: 'CONTROL-29414E8D2E8B the Liability limits field is saved and shown on the card',
    label: L('liabilityLimits'), name: 'liability_limits', tag: 'input', blank: '', value: '250/500/100',
    saved: { liability_limits: '250/500/100' },
    shows: (tree) => expect(has(tree, '250/500/100')).toBe(true),
  },
  {
    title: 'CONTROL-D98D7BE1A023 the NAIC field is saved and shown in the full policy details',
    label: 'NAIC', name: 'naic', tag: 'input', blank: '', value: '31415',
    saved: { naic: '31415' },
    shows: (tree) => expect(text(details(tree))).toContain('NAIC31415'),
  },
  {
    title: 'CONTROL-6CC75B6CEF0E the Collision deductible field saves a number shown as money in the details',
    label: L('collisionDeductible'), name: 'deductible_collision', tag: 'input', inputType: 'number', blank: '', value: '750',
    saved: { deductible_collision: 750 },
    shows: (tree) => expect(text(details(tree))).toContain(`${L('collisionDeductible')}$750`),
  },
  {
    title: 'CONTROL-99651D443387 the Comprehensive deductible field saves a number shown as money in the details',
    label: L('comprehensiveDeductible'), name: 'deductible_comprehensive', tag: 'input', inputType: 'number', blank: '', value: '125',
    saved: { deductible_comprehensive: 125 },
    shows: (tree) => expect(text(details(tree))).toContain(`${L('comprehensiveDeductible')}$125`),
  },
  {
    title: 'CONTROL-6A972DD406F3 the Claims phone field becomes the card\'s File a claim number',
    label: L('claimsPhone'), name: 'claims_phone', tag: 'input', blank: '', value: '+18005550101',
    saved: { claims_phone: '+18005550101' },
    shows: (tree) => expect(telLink(tree, L('fileAClaim'))).toBe('tel:+18005550101'),
  },
  {
    title: 'CONTROL-F68F9692C41F the Roadside phone field becomes the card\'s Roadside number',
    label: L('roadsidePhone'), name: 'roadside_phone', tag: 'input', blank: '', value: '+18005550102',
    saved: { roadside_phone: '+18005550102' },
    shows: (tree) => expect(telLink(tree, L('roadside'))).toBe('tel:+18005550102'),
  },
  {
    title: 'CONTROL-61202455AFB0 the Agent phone field becomes the number the card\'s agent link calls',
    label: L('agentPhone'), name: 'agent_phone', tag: 'input', blank: '', value: '+18005550103',
    saved: { agent_phone: '+18005550103' },
    shows: (tree) => expect(nodes(tree).filter((node) => node.type === 'a').map((node) => node.props.href)).toEqual(['tel:+18005550103']),
  },
  {
    title: 'CONTROL-F1BA082206A6 the Agent name field names the card\'s agent link',
    label: L('agentName'), name: 'agent_name', tag: 'input', blank: '', value: 'Priya Raman',
    also: [[L('agentPhone'), '+18005550104']],
    saved: { agent_name: 'Priya Raman', agent_phone: '+18005550104' },
    shows: (tree) => expect(telLink(tree, 'Priya Raman')).toBe('tel:+18005550104'),
  },
  {
    title: 'CONTROL-64B9ACC50682 the Effective date field is saved and shown in the full policy details',
    label: L('effective'), name: 'effective_on', tag: 'input', inputType: 'date', blank: '', value: '2026-03-01',
    saved: { effective_on: '2026-03-01' },
    shows: (tree) => expect(text(details(tree))).toContain(`${L('effective')}2026-03-01`),
  },
  {
    title: 'CONTROL-822F5487329F the Expires date field is saved and shown in the full policy details',
    label: L('expires'), name: 'expires_on', tag: 'input', inputType: 'date', blank: '', value: '2027-02-14',
    saved: { expires_on: '2027-02-14' },
    shows: (tree) => expect(text(details(tree))).toContain(`${L('expires')}2027-02-14`),
  },
  {
    title: 'CONTROL-2E650924BF3D the Premium field saves a number shown as money for the billing period',
    label: L('premium'), name: 'premium', tag: 'input', inputType: 'number', blank: '', value: '432.5',
    saved: { premium: 432.5, premium_period: '6_month' },
    shows: (tree) => expect(text(details(tree))).toContain(`${L('premium')}${L('premiumSixMonth').replace('{amount}', '$432.50')}`),
  },
  {
    title: 'CONTROL-51E9321ACE60 the Billing select starts on six months and saves the period picked',
    label: L('billing'), name: 'premium_period', tag: 'select', blank: '6_month', value: 'annual',
    also: [[L('premium'), '900']],
    saved: { premium_period: 'annual', premium: 900 },
    shows: (tree) => expect(text(details(tree))).toContain(`${L('premium')}${L('premiumAnnual').replace('{amount}', '$900')}`),
  },
  {
    title: 'CONTROL-F968C351E494 the Notes textarea is saved and shown in the full policy details',
    label: L('notes'), name: 'notes', tag: 'textarea', blank: '', value: 'Glass claim still open',
    saved: { notes: 'Glass claim still open' },
    shows: (tree) => expect(text(details(tree))).toContain(`${L('notes')}Glass claim still open`),
  },
];

describe('the auto insurance screen', () => {
  describe('adding a policy', () => {
    it('CONTROL-9852E9482EA5 the header Add policy button opens a blank Add policy dialog, even after an edit', async () => {
      db.seed(TABLE, [ACME]);
      const tree = await screen();
      expect(allByName(tree, L('addPolicy'), 'button')).toHaveLength(1);
      // Leave an edit behind first, so "blank" is the button's doing.
      await click(byName(tree, L('edit'), 'button'));
      const editing = await screen();
      expect(control(editing, L('provider')).props.defaultValue).toBe('Acme Mutual');
      await (dialogs(editing)[0].props.onClose as () => void)();

      await click(byName(await screen(), L('addPolicy'), 'button'));

      const adding = await screen();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addPolicy')]);
      expect(control(adding, L('provider')).props.defaultValue).toBe('');
      expect(nodes(form(adding).props.children as ReactNode).filter((node) => node.props.name === 'id')).toHaveLength(0);
    });

    it('CONTROL-30D87B1BF777 with no policies the empty state offers its own Add policy button, which opens a blank dialog', async () => {
      db.seed(TABLE, [ACME]);
      await click(byName(await screen(), L('edit'), 'button'));
      const editing = await screen();
      await (dialogs(editing)[0].props.onClose as () => void)();
      // The last policy goes; the page is read again.
      db.replace(TABLE, []);
      server.stale = true;

      const empty = await screen();
      expect(has(empty, L('noPoliciesYet'))).toBe(true);
      expect(has(empty, L('addYourAutoPolicySo'))).toBe(true);
      const buttons = allByName(empty, L('addPolicy'), 'button');
      expect(buttons).toHaveLength(2);
      await click(buttons[1]);

      const adding = await screen();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addPolicy')]);
      expect(control(adding, L('provider')).props.defaultValue).toBe('');
      expect(nodes(form(adding).props.children as ReactNode).filter((node) => node.props.name === 'id')).toHaveLength(0);
    });

    it('the field table covers every field of the dialog', async () => {
      const adding = await openAdd();
      const named = nodes(form(adding).props.children as ReactNode).filter((node) => typeof node.props.name === 'string').map((node) => node.props.name);
      expect(named).toEqual([...new Set(named)]);
      expect([...FIELDS.map((field) => field.name), 'is_active'].sort()).toEqual([...named].sort());
      expect(FIELDS).toHaveLength(17);
    });

    for (const field of FIELDS) {
      it(field.title, async () => {
        const adding = await openAdd();
        const located = control(adding, field.label);
        expect(located.type).toBe(field.tag);
        expect(located.props.name).toBe(field.name);
        expect(located.props.type).toBe(field.inputType);
        expect(located.props.defaultValue).toBe(field.blank);
        expect(field.value).not.toBe(field.blank);
        const typed = new Map<Node, string | boolean>([[located, field.value]]);
        for (const [label, value] of field.also ?? []) typed.set(control(adding, label), value);

        await submit(adding, typed);

        expect(stored()).toHaveLength(1);
        expect(stored()[0]).toMatchObject({ family_id: FAMILY_A, created_by: PARENT, ...field.saved });
        expect(dialogs(await screen())).toHaveLength(0);
        field.shows(await expanded());
      });
    }

    it('CONTROL-18419ADD1994 the Vehicle select lists "all / none" first and then each vehicle by its label', async () => {
      const select = control(await openAdd(), L('vehicle'));
      const options = nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');
      expect(options.map((option) => [option.props.value, text(option)])).toEqual([
        ['', L('allNone')], ['vehicle-1', 'Bluebird'], ['vehicle-2', '2021 Honda Civic'],
      ]);
    });

    it('CONTROL-51E9321ACE60 the Billing select offers monthly, six-month and annual billing', async () => {
      const select = control(await openAdd(), L('billing'));
      expect(optionValues(select)).toEqual(['monthly', '6_month', 'annual']);
    });

    it('CONTROL-C8E9C8D9CA4E CONTROL-FA5D22E0210E the Active policy checkbox is ticked for a new policy, and unticking it saves the policy as inactive', async () => {
      const adding = await openAdd();
      const box = control(adding, L('activePolicy'));
      expect(box.props).toMatchObject({ type: 'checkbox', name: 'is_active', defaultChecked: true });

      await submit(adding, new Map<Node, string | boolean>([[control(adding, L('provider')), 'Ticked Mutual']]));
      expect(stored()[0]).toMatchObject({ provider: 'Ticked Mutual', is_active: true });

      const again = await openAdd();
      await submit(again, new Map<Node, string | boolean>([[control(again, L('provider')), 'Lapsed Mutual'], [control(again, L('activePolicy')), false]]));
      expect(stored()).toHaveLength(2);
      expect(stored().find((row) => row.provider === 'Lapsed Mutual')).toMatchObject({ is_active: false });
      expect(stored().find((row) => row.provider === 'Ticked Mutual')).toMatchObject({ is_active: true });

      // The screen agrees: each policy's own Edit dialog shows the box as it was saved.
      const shown: Record<string, unknown> = {};
      await click(allByName(await screen(), L('edit'), 'button')[0]);
      const first = await screen();
      shown[String(control(first, L('provider')).props.defaultValue)] = control(first, L('activePolicy')).props.defaultChecked;
      await (dialogs(first)[0].props.onClose as () => void)();
      await click(allByName(await screen(), L('edit'), 'button')[1]);
      const second = await screen();
      shown[String(control(second, L('provider')).props.defaultValue)] = control(second, L('activePolicy')).props.defaultChecked;
      expect(shown).toEqual({ 'Ticked Mutual': true, 'Lapsed Mutual': false });
    });

    it('CONTROL-C9C71741BBC4 the Add policy button is the form\'s submit, and submitting saves the policy, re-reads the page and closes the dialog', async () => {
      const adding = await openAdd();
      const buttons = nodes(form(adding).props.children as ReactNode).filter((node) => node.type === 'button');
      expect(buttons.map((button) => button.props.type)).toEqual(['button', 'submit']);
      expect(buttons[1].props.disabled).toBe(false);
      expect(buttons[1].props.onClick).toBeUndefined();

      await submit(adding, new Map<Node, string | boolean>([[control(adding, L('provider')), 'Harbor Insurance']]));

      expect(stored()).toHaveLength(1);
      expect(server.revalidated).toContain(PAGE);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Harbor Insurance')).toBe(true);
      expect(has(after, L('noPoliciesYet'))).toBe(false);
      expect(alerts(after)).toEqual([]);
    });

    it('CONTROL-4199B254A034 a save the database refuses keeps the dialog open, says why, and saves nothing', async () => {
      const adding = await openAdd();
      faultOn = (table, calls) => (table === TABLE && writes(calls) ? { code: 'XX000', message: 'database unavailable' } : null);

      await submit(adding, new Map<Node, string | boolean>([[control(adding, L('provider')), 'Harbor Insurance']]));

      expect(stored()).toHaveLength(0);
      const after = await screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.addPolicy')]);
      expect(alerts(after)).toHaveLength(1);
      expect(alerts(after)[0]).not.toBe('');
      // The dialog covers the page: the reason is in the dialog, on the form.
      expect(alerts(form(after))).toEqual(alerts(after));
      expect(has(after, 'Harbor Insurance')).toBe(false);

      // The next try goes through, and the complaint goes with it.
      faultOn = null;
      await submit(after, new Map<Node, string | boolean>([[control(after, L('provider')), 'Harbor Insurance']]));
      const saved = await screen();
      expect(dialogs(saved)).toHaveLength(0);
      expect(alerts(saved)).toEqual([]);
      expect(has(saved, 'Harbor Insurance')).toBe(true);
    });

    it('CONTROL-4199B254A034 CONTROL-BBE0C2857EF2 leaving the dialog after a refused save takes the complaint with it', async () => {
      const adding = await openAdd();
      faultOn = (table, calls) => (table === TABLE && writes(calls) ? { code: 'XX000', message: 'database unavailable' } : null);
      await submit(adding, new Map<Node, string | boolean>([[control(adding, L('provider')), 'Harbor Insurance']]));
      const refused = await screen();
      expect(alerts(form(refused))).toHaveLength(1);

      await (dialogs(refused)[0].props.onClose as () => void)();

      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(alerts(closed)).toEqual([]);
    });

    it('CONTROL-BBE0C2857EF2 the dialog\'s own close puts it away without saving', async () => {
      const adding = await openAdd();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addPolicy')]);

      await (dialogs(adding)[0].props.onClose as () => void)();

      expect(dialogs(await screen())).toHaveLength(0);
      expect(stored()).toHaveLength(0);
    });

    it('CONTROL-A6EB91A14291 the Cancel button is not a submit and closes the dialog without saving', async () => {
      const adding = await openAdd();
      const cancel = byName(form(adding), L('cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(await screen())).toHaveLength(0);
      expect(stored()).toHaveLength(0);
      expect(server.revalidated).toEqual([]);
    });
  });

  describe('a policy card', () => {
    it('CONTROL-D4FA46DCEDDE the File a claim link calls the policy\'s claims number, and a policy without one has no such link', async () => {
      db.seed(TABLE, [ACME, ZENITH]);
      const links = allByName(await screen(), L('fileAClaim'), 'a');
      expect(links.map((link) => link.props.href)).toEqual(['tel:+15551230001']);
    });

    it('CONTROL-3720F897EB75 the Roadside link calls the policy\'s roadside number, and a policy without one has no such link', async () => {
      db.seed(TABLE, [ACME, ZENITH]);
      const links = allByName(await screen(), L('roadside'), 'a');
      expect(links.map((link) => link.props.href)).toEqual(['tel:+15551230002']);
    });

    it('CONTROL-5226504384CC the agent link is named for the agent and calls the agent\'s number, and a policy without one has no such link', async () => {
      db.seed(TABLE, [ACME, ZENITH]);
      const tree = await screen();
      expect(allByName(tree, 'Dana Whitlock', 'a').map((link) => link.props.href)).toEqual(['tel:+15551230003']);
      expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(3);
    });

    it('CONTROL-FF2B12118DE7 the details toggle opens that policy\'s full details, closes them again, and moves to another policy', async () => {
      db.seed(TABLE, [ACME, ZENITH]);
      const closed = await screen();
      expect(details(closed)).toHaveLength(0);
      expect(toggles(closed)).toHaveLength(2);

      await click(toggles(closed)[0]);
      const first = await screen();
      expect(details(first)).toHaveLength(1);
      expect(text(details(first))).toContain('NAIC12345');
      expect(text(details(first))).toContain(`${L('premium')}${L('premiumMonthly').replace('{amount}', '$612.40')}`);
      expect(text(details(first))).toContain(`${L('notes')}Paperless billing`);
      expect(text(details(first))).not.toContain('67890');

      // The other card's toggle shows the other policy.
      await click(toggles(first)[1]);
      const second = await screen();
      expect(details(second)).toHaveLength(1);
      expect(text(details(second))).toContain('NAIC67890');
      expect(text(details(second))).not.toContain('12345');

      await click(toggles(second)[1]);
      expect(details(await screen())).toHaveLength(0);
    });

    it('CONTROL-35BCE8A5FA9E CONTROL-7985A88D60F6 the Edit button opens that policy in the Edit policy dialog, and saving changes that policy only', async () => {
      db.seed(TABLE, [ACME, ZENITH]);
      const tree = await screen();
      const edits = allByName(tree, L('edit'), 'button');
      expect(edits).toHaveLength(2);

      // The second card's Edit opens the second policy.
      await click(edits[1]);
      const second = await screen();
      expect(dialogTitles(second)).toEqual([t('dialogTitle.editPolicy')]);
      expect(control(second, L('provider')).props.defaultValue).toBe('Zenith Auto');
      expect(control(second, L('billing')).props.defaultValue).toBe('annual');
      expect(control(second, L('activePolicy')).props.defaultChecked).toBe(false);
      await (dialogs(second)[0].props.onClose as () => void)();

      // The first card's Edit opens the first, with everything it holds.
      await click(allByName(await screen(), L('edit'), 'button')[0]);
      const editing = await screen();
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editPolicy')]);
      const held: [string, unknown][] = [
        [L('provider'), 'Acme Mutual'], [L('policyNumber'), 'AM-1001'], [L('vehicle'), 'vehicle-1'],
        [L('coverageSummary'), 'Full coverage with glass'], [L('liabilityLimits'), '50/100/50'], ['NAIC', '12345'],
        [L('collisionDeductible'), 500], [L('comprehensiveDeductible'), 250],
        [L('claimsPhone'), '+15551230001'], [L('roadsidePhone'), '+15551230002'], [L('agentPhone'), '+15551230003'],
        [L('agentName'), 'Dana Whitlock'], [L('effective'), '2026-04-25'], [L('expires'), '2026-10-25'],
        [L('premium'), 612.4], [L('billing'), 'monthly'], [L('notes'), 'Paperless billing'],
      ];
      expect(held.map(([label]) => [label, control(editing, label).props.defaultValue])).toEqual(held);
      expect(control(editing, L('activePolicy')).props.defaultChecked).toBe(true);
      // The hidden id is what makes the save an edit of this policy.
      const ids = nodes(form(editing).props.children as ReactNode).filter((node) => node.props.name === 'id');
      expect(ids.map((node) => [node.props.type, node.props.value])).toEqual([['hidden', 'policy-1']]);
      const buttons = nodes(form(editing).props.children as ReactNode).filter((node) => node.type === 'button');
      expect(buttons.map((button) => button.props.type)).toEqual(['button', 'submit']);

      await submit(editing, new Map<Node, string | boolean>([[control(editing, L('provider')), 'Acme General'], [control(editing, L('notes')), 'Moved to autopay']]));

      expect(stored()).toHaveLength(2);
      expect(stored().find((row) => row.id === 'policy-1')).toMatchObject({
        provider: 'Acme General', notes: 'Moved to autopay', policy_number: 'AM-1001', vehicle_id: 'vehicle-1',
        claims_phone: '+15551230001', premium: 612.4, premium_period: 'monthly', is_active: true, expires_on: '2026-10-25',
      });
      expect(stored().find((row) => row.id === 'policy-2')).toMatchObject({ provider: 'Zenith Auto', is_active: false });
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Acme General')).toBe(true);
      expect(has(after, 'Acme Mutual')).toBe(false);
      expect(has(after, 'Zenith Auto')).toBe(true);
    });

    it('CONTROL-35BCE8A5FA9E editing a policy leaves its stored status alone, and the Active policy checkbox is a separate flag', async () => {
      // The form has no status field. A cancelled policy whose premium is
      // corrected is still cancelled afterwards.
      db.seed(TABLE, [{ ...ACME, status: 'cancelled' }]);
      await click(byName(await screen(), L('edit'), 'button'));
      const editing = await screen();
      await submit(editing, new Map<Node, string | boolean>([[control(editing, L('premium')), '700']]));
      expect(stored()).toHaveLength(1);
      expect(stored()[0]).toMatchObject({ id: 'policy-1', premium: 700, status: 'cancelled', is_active: true });

      // Unticking Active policy changes is_active, not the status.
      await click(byName(await screen(), L('edit'), 'button'));
      const again = await screen();
      await submit(again, new Map<Node, string | boolean>([[control(again, L('activePolicy')), false]]));
      expect(stored()[0]).toMatchObject({ premium: 700, status: 'cancelled', is_active: false });

      // A new policy still starts out active.
      const adding = await openAdd();
      await submit(adding, new Map<Node, string | boolean>([[control(adding, L('provider')), 'Zenith Auto']]));
      expect(stored().find((row) => row.provider === 'Zenith Auto')).toMatchObject({ status: 'active', is_active: true });
    });

    it('CONTROL-35BCE8A5FA9E an edit of a policy that is no longer there keeps the dialog open and says it was not saved', async () => {
      db.seed(TABLE, [ACME]);
      await click(byName(await screen(), L('edit'), 'button'));
      const editing = await screen();
      // Someone else deleted it meanwhile.
      db.replace(TABLE, [{ ...ACME, deleted_at: '2026-10-10T14:00:00Z' }]);

      await submit(editing, new Map<Node, string | boolean>([[control(editing, L('provider')), 'Acme General']]));

      expect(stored()[0]).toMatchObject({ provider: 'Acme Mutual' });
      const after = await screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.editPolicy')]);
      expect(alerts(after)).toHaveLength(1);
      expect(alerts(after)[0]).not.toBe('');
    });

    it('CONTROL-E869D525E972 the Delete button removes that policy from the family\'s records and from the screen, and leaves the other', async () => {
      db.seed(TABLE, [ACME, ZENITH, { ...ACME, id: 'policy-b', family_id: FAMILY_B, provider: 'Other Family Mutual' }]);
      const tree = await screen();
      const deletes = allByName(tree, L('delete'), 'button');
      expect(deletes).toHaveLength(2);

      await click(deletes[1]);

      expect(server.asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Zenith Auto' }), body: t('confirm.cannotBeUndone'), confirmLabel: L('delete') }]);
      expect(live().map((row) => row.id).sort()).toEqual(['policy-1', 'policy-b']);
      expect(stored().find((row) => row.id === 'policy-2')).toMatchObject({ updated_by: PARENT });
      expect(server.revalidated).toContain(PAGE);
      const after = await screen();
      expect(has(after, 'Zenith Auto')).toBe(false);
      expect(has(after, 'Acme Mutual')).toBe(true);
      expect(allByName(after, L('delete'), 'button')).toHaveLength(1);
      expect(alerts(after)).toEqual([]);
    });

    it('CONTROL-E869D525E972 the Delete button asks first, naming the policy, and a decline deletes nothing', async () => {
      db.seed(TABLE, [ACME, ZENITH]);
      h.confirmAnswer = false;

      await click(allByName(await screen(), L('delete'), 'button')[0]);

      expect(server.asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Acme Mutual' }), body: t('confirm.cannotBeUndone'), confirmLabel: L('delete') }]);
      expect(live().map((row) => row.id).sort()).toEqual(['policy-1', 'policy-2']);
      expect(stored().find((row) => row.id === 'policy-1')).toMatchObject({ claims_phone: '+15551230001', provider: 'Acme Mutual' });
      expect(server.revalidated).toEqual([]);
      const after = await screen();
      expect(has(after, 'Acme Mutual')).toBe(true);
      expect(allByName(after, L('delete'), 'button')).toHaveLength(2);
      expect(alerts(after)).toEqual([]);
    });

    it('CONTROL-E869D525E972 a refused delete\'s complaint is shown on the page and is not carried into the Add policy dialog', async () => {
      db.seed(TABLE, [ACME]);
      const tree = await screen();
      faultOn = (table, calls) => (table === TABLE && writes(calls) ? { code: 'XX000', message: 'database unavailable' } : null);
      await click(byName(tree, L('delete'), 'button'));
      const refused = await screen();
      expect(alerts(refused)).toHaveLength(1);

      await click(byName(refused, L('addPolicy'), 'button'));

      const adding = await screen();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addPolicy')]);
      expect(alerts(adding)).toEqual([]);
    });

    it('CONTROL-E869D525E972 a delete the database refuses leaves the policy on the screen and says why', async () => {
      db.seed(TABLE, [ACME]);
      const tree = await screen();
      faultOn = (table, calls) => (table === TABLE && writes(calls) ? { code: 'XX000', message: 'database unavailable' } : null);

      await click(byName(tree, L('delete'), 'button'));

      expect(live()).toHaveLength(1);
      const after = await screen();
      expect(has(after, 'Acme Mutual')).toBe(true);
      expect(alerts(after)).toHaveLength(1);
      expect(alerts(after)[0]).not.toBe('');
    });
  });
});
