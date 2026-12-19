// components/home/warranties-client.tsx — the Home warranties page. A family
// keeps its warranties here: three counts (active, expiring, expired), a card
// per warranty with one-tap claim links (call, file a claim, email), and one
// dialog that adds or edits a warranty.
//
// The REAL WarrantiesClient, rendered with tests/helpers/module-harness.tsx,
// and the REAL server actions (app/(app)/dashboard/home/actions.ts) and page
// reads (lib/home/queries.ts getWarranties / getAssets) against an
// InMemorySupabase. The screen is a server page's props, so it is re-read
// exactly when an action calls revalidatePath for it, and never otherwise:
// what a test reads after a write is what the family would see.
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
import { FAMILY_A, userIdOf } from './helpers/role-callers';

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
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { server.asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/lib/supabase/auth', async () => {
  const { contextFor } = await import('./helpers/role-callers');
  return { requireUserContext: async () => contextFor('parent') };
});
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => server.client }));
vi.mock('next/cache', () => ({
  revalidatePath: (path: string) => { server.revalidated.push(path); server.stale = true; },
}));

const { WarrantiesClient } = await import('@/components/home/warranties-client');
const { getWarranties, getAssets } = await import('@/lib/home/queries');

type Warranty = Tables<'home_warranties'>;
type Asset = Tables<'home_assets'>;

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const L = (key: string) => t(`warrantiesClient.${key}`);
const PARENT = userIdOf('parent');
const TABLE = 'home_warranties';
const PAGE = '/dashboard/home/warranties';

const FRIDGE_ASSET = { id: 'asset-1', family_id: FAMILY_A, name: 'Kitchen fridge' };
const WASHER_ASSET = { id: 'asset-2', family_id: FAMILY_A, name: 'Washer' };

const BARE = {
  family_id: FAMILY_A, created_by: PARENT, deleted_at: null, asset_id: null, provider: null, policy_number: null,
  coverage: null, starts_on: null, cost: null, premium_period: 'one_time', claim_phone: null, claim_url: null,
  claim_email: null, document_id: null, status: 'active', notes: null, warranty_type: 'manufacturer',
};
/** Expired a year before the fixed "now": the first card. */
const ROOF = { ...BARE, id: 'warranty-roof', name: 'Roof workmanship', expires_on: '2025-10-10' };
/** A complete warranty that expires in 20 days: the second card. */
const FRIDGE = {
  ...BARE, id: 'warranty-fridge', name: 'Fridge extended plan', provider: 'Asurion', warranty_type: 'extended',
  asset_id: 'asset-1', policy_number: 'AS-4410', coverage: 'Parts and labour, no deductible',
  starts_on: '2024-10-30', expires_on: '2026-10-30', cost: 129.5, premium_period: 'annual',
  claim_phone: '+15551230001', claim_url: 'https://claims.example.com/start?policy=AS-4410', claim_email: 'claims@example.com',
  document_id: 'doc-1',
};
/** A year of cover left and nothing else: the third card. */
const BOILER = { ...BARE, id: 'warranty-boiler', name: 'Boiler cover', provider: 'HeatCo', warranty_type: 'service_plan', expires_on: '2027-10-10' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;
let props: { warranties: Warranty[]; assets: Asset[] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { [TABLE]: { deleted_at: null, document_id: null } } });
  db.seed('home_assets', [FRIDGE_ASSET, WASHER_ASSET]);
  faultOn = null;
  server.client = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  server.revalidated = [];
  server.stale = true;
  server.asked = [];
  h.confirmAnswer = true;
  props = { warranties: [], assets: [] };
  h.timeZone = 'America/New_York';
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/**
 * The screen. The page's props are read again only after an action has
 * revalidated the page (and on arrival), as Next does.
 */
async function screen(extra: { ownOnly?: boolean } = {}): Promise<ReactNode> {
  if (server.stale) {
    const reading = faultOn;
    faultOn = null;
    props = { warranties: await getWarranties(FAMILY_A, { role: 'parent', userId: PARENT }), assets: await getAssets(FAMILY_A) };
    faultOn = reading;
    server.stale = false;
  }
  return render(h.hooks, createElement(WarrantiesClient, { ...props, ...extra }));
}

const stored = () => db.table(TABLE);
const live = () => stored().filter((row) => row.deleted_at === null);
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map((node) => text(node));
const writes = (calls: FaultCall[]) => calls.some((call) => call.method === 'insert' || call.method === 'update');
const refuseWrites = () => { faultOn = (table, calls) => (table === TABLE && writes(calls) ? { code: 'XX000', message: 'database unavailable' } : null); };
const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
const names = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && node.props.className === 'font-semibold').map((node) => text(node));

/** The number on the stat card with this caption. */
function stat(tree: ReactNode, caption: string): string {
  const card = nodes(tree).filter((node) => node.props.className === 'stat-card')
    .find((node) => nodes(node).some((child) => child.type === 'p' && text(child) === caption));
  if (!card) throw new Error(`no stat card captioned ${caption}`);
  return text(nodes(card).filter((node) => node.type === 'p')[0]);
}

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

/**
 * Submit the open dialog the way the browser does: the form's own `action`
 * with a FormData of every named control's value. `typed` holds what the user
 * changed, keyed by the control they changed.
 */
async function submit(tree: ReactNode, typed: Map<Node, string> = new Map()): Promise<void> {
  const open = form(tree);
  const byFieldName = new Map<string, string>();
  for (const [field, value] of typed) byFieldName.set(String(field.props.name), value);
  const fd = new FormData();
  for (const field of nodes(open.props.children as ReactNode)) {
    const name = field.props.name;
    if (typeof name !== 'string') continue;
    fd.append(name, String(byFieldName.has(name) ? byFieldName.get(name) : field.props.value ?? field.props.defaultValue ?? ''));
  }
  await (open.props.action as (data: FormData) => unknown)(fd);
  await settle();
}

async function openAdd(): Promise<ReactNode> {
  await click(allByName(await screen(), L('addWarranty'), 'button')[0]);
  return screen();
}

/** The Edit dialog of the card at `index`, in card order. */
async function openEdit(index: number): Promise<ReactNode> {
  await click(allByName(await screen(), L('edit'), 'button')[index]);
  return screen();
}

type FieldCase = {
  title: string;
  label: string;
  name: string;
  tag: 'input' | 'select' | 'textarea';
  inputType?: string;
  /** What the control holds in a new warranty's dialog. */
  blank: string;
  value: string;
  saved: Record<string, unknown>;
  /** What the page shows once the warranty is saved. */
  shows: (tree: ReactNode) => void;
};

const FIELDS: FieldCase[] = [
  {
    title: 'CONTROL-ACA14435276E the Provider field saves who backs the warranty, and the card names them',
    label: L('provider'), name: 'provider', tag: 'input', blank: '', value: 'Northwind Cover',
    saved: { provider: 'Northwind Cover' },
    shows: (tree) => expect(has(tree, 'Northwind Cover')).toBe(true),
  },
  {
    title: 'CONTROL-E2A9294890AC the Type select saves the kind of warranty, and the card is badged with it',
    label: L('type'), name: 'warranty_type', tag: 'select', blank: 'manufacturer', value: 'home_warranty',
    saved: { warranty_type: 'home_warranty' },
    shows: (tree) => {
      expect(has(tree, L('homeWarranty'))).toBe(true);
      expect(has(tree, L('manufacturer'))).toBe(false);
    },
  },
  {
    title: 'CONTROL-87B10481DE80 the Linked asset select ties the warranty to one of the home\'s assets, and the card names it',
    label: L('linkedAsset'), name: 'asset_id', tag: 'select', blank: '', value: 'asset-2',
    saved: { asset_id: 'asset-2' },
    shows: (tree) => {
      expect(has(tree, ' · Washer')).toBe(true);
      expect(has(tree, 'Kitchen fridge')).toBe(false);
    },
  },
  {
    title: 'CONTROL-CDC6266B8BE8 the Policy number field saves the number, and the card shows it',
    label: L('policyNumber'), name: 'policy_number', tag: 'input', blank: '', value: 'NW-20931',
    saved: { policy_number: 'NW-20931' },
    shows: (tree) => expect(has(tree, '#NW-20931')).toBe(true),
  },
  {
    title: 'CONTROL-8F7865CCE167 the Expires date saves when cover ends, and the card counts down to it',
    label: L('expires'), name: 'expires_on', tag: 'input', inputType: 'date', blank: '', value: '2026-11-09',
    saved: { expires_on: '2026-11-09' },
    shows: (tree) => {
      expect(has(tree, 'Expires in 30d')).toBe(true);
      expect(stat(tree, L('expiring45d'))).toBe('1');
    },
  },
  {
    title: 'CONTROL-158A0ABB10E5 the Cost field saves what the warranty cost as a number, and the card shows it as money',
    label: L('cost'), name: 'cost', tag: 'input', inputType: 'number', blank: '', value: '45.25',
    saved: { cost: 45.25 },
    shows: (tree) => expect(has(tree, '$45.25')).toBe(true),
  },
  {
    title: 'CONTROL-1FE12C1735BB the Coverage box saves what is covered, and the card shows it',
    label: L('coverage'), name: 'coverage', tag: 'textarea', blank: '', value: 'Compressor only, $50 deductible',
    saved: { coverage: 'Compressor only, $50 deductible' },
    shows: (tree) => expect(has(tree, 'Compressor only, $50 deductible')).toBe(true),
  },
  {
    title: 'CONTROL-45C0FB022FA4 the Claim phone field saves the number, and the card gains a Call to claim link that dials it',
    label: L('claimPhone'), name: 'claim_phone', tag: 'input', blank: '', value: '+15557770100',
    saved: { claim_phone: '+15557770100' },
    shows: (tree) => expect(links(tree).map((a) => [text(a).trim(), a.props.href])).toEqual([[L('callToClaim'), 'tel:+15557770100']]),
  },
  {
    title: 'CONTROL-CD87F45E572B the Claim URL field saves the address, and the card gains a File claim link that opens it',
    label: L('claimUrl'), name: 'claim_url', tag: 'input', blank: '', value: 'https://northwind.example.com/claims',
    saved: { claim_url: 'https://northwind.example.com/claims' },
    shows: (tree) => expect(links(tree).map((a) => [text(a).trim(), a.props.href])).toEqual([[L('fileClaim'), 'https://northwind.example.com/claims']]),
  },
  {
    title: 'CONTROL-F8F8DA5B17FD the Claim email field saves the address, and the card gains an Email link that writes to it',
    label: L('claimEmail'), name: 'claim_email', tag: 'input', blank: '', value: 'help@northwind.example.com',
    saved: { claim_email: 'help@northwind.example.com' },
    shows: (tree) => expect(links(tree).map((a) => [text(a).trim(), a.props.href])).toEqual([[L('email'), 'mailto:help@northwind.example.com']]),
  },
];

describe('the warranties page keeps a home\'s warranties with one-tap claim links', () => {
  describe('the page', () => {
    it('counts the active, expiring and expired warranties and lists a card for each, soonest to expire first', async () => {
      db.seed(TABLE, [BOILER, FRIDGE, ROOF]);

      const tree = await screen();

      expect(names(tree)).toEqual(['Roof workmanship', 'Fridge extended plan', 'Boiler cover']);
      expect(stat(tree, L('active'))).toBe('2');
      expect(stat(tree, L('expiring45d'))).toBe('1');
      expect(stat(tree, L('expired'))).toBe('1');
      expect(has(tree, 'Expired 365d ago')).toBe(true);
      expect(has(tree, 'Expires in 20d')).toBe(true);
      expect(has(tree, '365d left')).toBe(true);
      expect(has(tree, 'Asurion · Kitchen fridge')).toBe(true);
      expect(has(tree, '#AS-4410')).toBe(true);
      expect(has(tree, '$129.50')).toBe(true);
      expect(has(tree, 'Parts and labour, no deductible')).toBe(true);
      expect(has(tree, L('docAttached'))).toBe(true);
      expect(has(tree, L('noWarrantiesYet'))).toBe(false);
      expect(dialogs(tree)).toHaveLength(0);
      expect(alerts(tree)).toEqual([]);
    });

    it('tells a member who reads only their own records that the list is only what they added', async () => {
      db.seed(TABLE, [BOILER]);
      expect(has(await screen(), t('householdMoney.onlyWhatYouAdded'))).toBe(false);
      expect(has(await screen({ ownOnly: true }), t('householdMoney.onlyWhatYouAdded'))).toBe(true);
    });

    it('CONTROL-4DB4B2EC8A2D the header\'s Add warranty button opens an empty Add warranty dialog', async () => {
      db.seed(TABLE, [BOILER]);
      const tree = await screen();
      const buttons = allByName(tree, L('addWarranty'), 'button');
      expect(buttons).toHaveLength(1);

      await click(buttons[0]);

      const adding = await screen();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addWarranty')]);
      expect(control(adding, L('name')).props.defaultValue).toBe('');
      expect(nodes(form(adding)).filter((node) => node.props.name === 'id')).toHaveLength(0);
    });

    it('CONTROL-65EA02466BE8 with no warranties, the empty state says so and its own Add warranty button opens the Add warranty dialog', async () => {
      const tree = await screen();
      expect(has(tree, L('noWarrantiesYet'))).toBe(true);
      expect(has(tree, L('addYourFirstWarrantySo'))).toBe(true);
      expect(stat(tree, L('active'))).toBe('0');
      const buttons = allByName(tree, L('addWarranty'), 'button');
      expect(buttons).toHaveLength(2);
      expect(dialogs(tree)).toHaveLength(0);

      await click(buttons[1]);

      expect(dialogTitles(await screen())).toEqual([t('dialogTitle.addWarranty')]);
    });
  });

  describe('a warranty\'s card', () => {
    it('CONTROL-DA52EEF9198A Call to claim dials the warranty\'s claim phone', async () => {
      db.seed(TABLE, [FRIDGE]);
      const link = byName(await screen(), L('callToClaim'), 'a');
      expect(link.props.href).toBe('tel:+15551230001');
    });

    it('CONTROL-474401B8525A File claim opens the warranty\'s claim page in a new tab without handing it the opener', async () => {
      db.seed(TABLE, [FRIDGE]);
      const link = byName(await screen(), L('fileClaim'), 'a');
      expect(link.props.href).toBe('https://claims.example.com/start?policy=AS-4410');
      expect(link.props.target).toBe('_blank');
      expect(link.props.rel).toBe('noreferrer');
    });

    it('CONTROL-19A4E398B872 Email starts a message to the warranty\'s claim address', async () => {
      db.seed(TABLE, [FRIDGE]);
      const link = byName(await screen(), L('email'), 'a');
      expect(link.props.href).toBe('mailto:claims@example.com');
    });

    it('a warranty with no claim details offers no claim links', async () => {
      db.seed(TABLE, [BOILER]);
      const tree = await screen();
      expect(links(tree)).toHaveLength(0);
      expect(has(tree, L('docAttached'))).toBe(false);
    });

    it('CONTROL-63B1F6FF9DF3 Edit opens the Edit warranty dialog filled with that card\'s warranty, not another\'s', async () => {
      db.seed(TABLE, [ROOF, FRIDGE]);

      const fridge = await openEdit(1);
      expect(dialogTitles(fridge)).toEqual([t('dialogTitle.editWarranty')]);
      expect(control(fridge, L('name')).props.defaultValue).toBe('Fridge extended plan');
      expect(control(fridge, L('provider')).props.defaultValue).toBe('Asurion');
      expect(control(fridge, L('type')).props.defaultValue).toBe('extended');
      expect(control(fridge, L('linkedAsset')).props.defaultValue).toBe('asset-1');
      expect(control(fridge, L('policyNumber')).props.defaultValue).toBe('AS-4410');
      expect(control(fridge, L('status')).props.defaultValue).toBe('active');
      expect(control(fridge, L('starts')).props.defaultValue).toBe('2024-10-30');
      expect(control(fridge, L('expires')).props.defaultValue).toBe('2026-10-30');
      expect(control(fridge, L('cost')).props.defaultValue).toBe(129.5);
      expect(control(fridge, L('billing')).props.defaultValue).toBe('annual');
      expect(control(fridge, L('coverage')).props.defaultValue).toBe('Parts and labour, no deductible');
      expect(control(fridge, L('claimPhone')).props.defaultValue).toBe('+15551230001');
      expect(control(fridge, L('claimUrl')).props.defaultValue).toBe('https://claims.example.com/start?policy=AS-4410');
      expect(control(fridge, L('claimEmail')).props.defaultValue).toBe('claims@example.com');
      await (dialogs(fridge)[0].props.onClose as () => void)();

      const roof = await openEdit(0);
      expect(control(roof, L('name')).props.defaultValue).toBe('Roof workmanship');
      expect(control(roof, L('expires')).props.defaultValue).toBe('2025-10-10');
      expect(control(roof, L('provider')).props.defaultValue).toBe('');
    });

    it('CONTROL-DA211F29204A Delete asks first, naming the warranty; confirmed, the warranty leaves the page and its policy number is scrubbed', async () => {
      db.seed(TABLE, [ROOF, FRIDGE]);

      await click(allByName(await screen(), L('delete'), 'button')[1]);

      expect(server.asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Fridge extended plan' }), body: t('confirm.cannotBeUndone'), confirmLabel: L('delete') }]);
      expect(live().map((row) => row.id)).toEqual(['warranty-roof']);
      expect(stored().find((row) => row.id === 'warranty-fridge')).toMatchObject({ policy_number: null, updated_by: PARENT });
      expect(server.revalidated).toContain(PAGE);
      const after = await screen();
      expect(names(after)).toEqual(['Roof workmanship']);
      expect(stat(after, L('active'))).toBe('0');
      expect(alerts(after)).toEqual([]);
    });

    it('CONTROL-DA211F29204A a Delete the member backs out of deletes nothing', async () => {
      db.seed(TABLE, [ROOF, FRIDGE]);
      h.confirmAnswer = false;

      await click(allByName(await screen(), L('delete'), 'button')[1]);

      expect(server.asked).toHaveLength(1);
      expect(live().map((row) => row.id).sort()).toEqual(['warranty-fridge', 'warranty-roof']);
      expect(stored().find((row) => row.id === 'warranty-fridge')).toMatchObject({ policy_number: 'AS-4410' });
      expect(server.revalidated).toEqual([]);
      const after = await screen();
      expect(names(after)).toEqual(['Roof workmanship', 'Fridge extended plan']);
      expect(alerts(after)).toEqual([]);
    });

    it('CONTROL-DA211F29204A a refused delete\'s complaint is shown on the page and is not carried into the Add warranty dialog', async () => {
      db.seed(TABLE, [FRIDGE]);
      const tree = await screen();
      refuseWrites();
      await click(byName(tree, L('delete'), 'button'));
      const refused = await screen();
      expect(alerts(refused)).toHaveLength(1);

      await click(byName(refused, L('addWarranty'), 'button'));

      const adding = await screen();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addWarranty')]);
      expect(alerts(adding)).toEqual([]);
    });

    it('a claim address that is not a web link is shown as typed and never offered as a File claim link', async () => {
      db.seed(TABLE, [
        { ...BOILER, claim_url: 'javascript:alert(1)' },
        { ...ROOF, claim_url: 'roofers.example.com/claims' },
      ]);

      const tree = await screen();

      expect(links(tree)).toHaveLength(0);
      expect(has(tree, L('fileClaim'))).toBe(false);
      expect(has(tree, 'roofers.example.com/claims')).toBe(true);
    });

    it('a warranty marked claimed or expired says so on its card, and one marked expired counts as expired whatever its end date', async () => {
      db.seed(TABLE, [{ ...BOILER, status: 'expired' }, { ...FRIDGE, status: 'claimed' }]);

      const tree = await screen();

      expect(has(tree, L('claimed'))).toBe(true);
      expect(stat(tree, L('active'))).toBe('1');
      expect(stat(tree, L('expiring45d'))).toBe('1');
      expect(stat(tree, L('expired'))).toBe('1');
    });

    it('CONTROL-DA211F29204A a delete the database refuses leaves the warranty on the page and says why', async () => {
      db.seed(TABLE, [FRIDGE]);
      const tree = await screen();
      refuseWrites();

      await click(byName(tree, L('delete'), 'button'));

      expect(live()).toHaveLength(1);
      const after = await screen();
      expect(names(after)).toEqual(['Fridge extended plan']);
      expect(alerts(after)).toHaveLength(1);
      expect(alerts(after)[0]).not.toBe('');
    });
  });

  describe('the Add / Edit warranty dialog', () => {
    it('CONTROL-D96B4CB35967 the dialog is titled for what it does and its own close puts it away without saving', async () => {
      db.seed(TABLE, [FRIDGE]);
      const adding = await openAdd();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addWarranty')]);

      await (dialogs(adding)[0].props.onClose as () => void)();

      expect(dialogs(await screen())).toHaveLength(0);

      const editing = await openEdit(0);
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editWarranty')]);

      await (dialogs(editing)[0].props.onClose as () => void)();

      expect(dialogs(await screen())).toHaveLength(0);
      expect(stored()).toHaveLength(1);
      expect(server.revalidated).toEqual([]);
    });

    it('CONTROL-6BD5C18DA86A submitting the form saves a new warranty for the family, re-reads the page and closes the dialog', async () => {
      const adding = await openAdd();
      const name = control(adding, L('name'));

      await submit(adding, new Map([[name, 'Dishwasher parts cover']]));

      expect(stored()).toHaveLength(1);
      expect(stored()[0]).toMatchObject({
        name: 'Dishwasher parts cover', family_id: FAMILY_A, created_by: PARENT, updated_by: PARENT,
        warranty_type: 'manufacturer', status: 'active', premium_period: 'one_time',
        provider: null, asset_id: null, policy_number: null, expires_on: null, cost: null,
      });
      expect(server.revalidated).toContain(PAGE);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(names(after)).toEqual(['Dishwasher parts cover']);
      expect(has(after, 'No end date')).toBe(true);
      expect(has(after, L('noWarrantiesYet'))).toBe(false);
      expect(stat(after, L('active'))).toBe('1');
      expect(alerts(after)).toEqual([]);
    });

    it('CONTROL-6BD5C18DA86A a save the database refuses keeps the dialog open, says why, and saves nothing', async () => {
      const adding = await openAdd();
      refuseWrites();

      await submit(adding, new Map([[control(adding, L('name')), 'Dishwasher parts cover']]));

      expect(stored()).toHaveLength(0);
      const after = await screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.addWarranty')]);
      expect(alerts(after)).toHaveLength(1);
      expect(alerts(after)[0]).not.toBe('');
      // The dialog covers the page: the reason is in the dialog, on the form.
      expect(alerts(form(after))).toEqual(alerts(after));
      expect(names(after)).toEqual([]);

      // The next try goes through, and the complaint goes with it.
      faultOn = null;
      await submit(after, new Map([[control(after, L('name')), 'Dishwasher parts cover']]));
      const saved = await screen();
      expect(dialogs(saved)).toHaveLength(0);
      expect(alerts(saved)).toEqual([]);
      expect(names(saved)).toEqual(['Dishwasher parts cover']);
    });

    it('CONTROL-D96B4CB35967 leaving the dialog after a refused save takes the complaint with it', async () => {
      const adding = await openAdd();
      refuseWrites();
      await submit(adding, new Map([[control(adding, L('name')), 'Dishwasher parts cover']]));
      const refused = await screen();
      expect(alerts(form(refused))).toHaveLength(1);

      await (dialogs(refused)[0].props.onClose as () => void)();

      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(alerts(closed)).toEqual([]);
    });

    it('CONTROL-C06ADE769E08 the hidden id makes an edit change that warranty in place instead of adding another', async () => {
      db.seed(TABLE, [ROOF, FRIDGE]);
      const editing = await openEdit(1);
      const ids = nodes(form(editing)).filter((node) => node.props.name === 'id');
      expect(ids).toHaveLength(1);
      expect(ids[0].props.type).toBe('hidden');
      expect(ids[0].props.value).toBe('warranty-fridge');

      await submit(editing, new Map([[control(editing, L('provider')), 'SquareTrade']]));

      expect(stored()).toHaveLength(2);
      expect(stored().find((row) => row.id === 'warranty-fridge')).toMatchObject({
        provider: 'SquareTrade', name: 'Fridge extended plan', policy_number: 'AS-4410', document_id: 'doc-1', updated_by: PARENT,
      });
      expect(stored().find((row) => row.id === 'warranty-roof')).toMatchObject({ provider: null, name: 'Roof workmanship' });
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(names(after)).toEqual(['Roof workmanship', 'Fridge extended plan']);
      expect(has(after, 'SquareTrade · Kitchen fridge')).toBe(true);
      expect(has(after, 'Asurion')).toBe(false);
    });

    it('CONTROL-11B31538279A the Name field is required, and what is typed there is the name the card carries', async () => {
      const adding = await openAdd();
      const name = control(adding, L('name'));
      expect(name.type).toBe('input');
      expect(name.props.name).toBe('name');
      expect(name.props.required).toBe(true);
      expect(name.props.defaultValue).toBe('');

      await submit(adding, new Map([[name, 'Garage door opener']]));

      expect(stored().map((row) => row.name)).toEqual(['Garage door opener']);
      expect(names(await screen())).toEqual(['Garage door opener']);
    });

    it.each(FIELDS)('$title', async (field) => {
      const adding = await openAdd();
      const input = control(adding, field.label);
      expect(input.type).toBe(field.tag);
      expect(input.props.name).toBe(field.name);
      expect(input.props.type).toBe(field.inputType);
      expect(input.props.defaultValue).toBe(field.blank);
      expect(input.props.disabled).toBeUndefined();

      await submit(adding, new Map([[control(adding, L('name')), 'Northwind plan'], [input, field.value]]));

      expect(stored()).toHaveLength(1);
      expect(stored()[0]).toMatchObject({ name: 'Northwind plan', ...field.saved });
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(alerts(after)).toEqual([]);
      expect(names(after)).toEqual(['Northwind plan']);
      field.shows(after);
    });

    it('the Type, Linked asset, Status and Billing selects offer exactly the choices the page can save', async () => {
      const adding = await openAdd();
      expect(optionValues(control(adding, L('type')))).toEqual(['manufacturer', 'extended', 'home_warranty', 'service_plan']);
      expect(optionValues(control(adding, L('linkedAsset')))).toEqual(['', 'asset-1', 'asset-2']);
      expect(text(control(adding, L('linkedAsset')))).toBe(`${L('none')}Kitchen fridgeWasher`);
      expect(optionValues(control(adding, L('status')))).toEqual(['active', 'expired', 'claimed', 'cancelled']);
      expect(optionValues(control(adding, L('billing')))).toEqual(['one_time', 'monthly', 'annual']);
    });

    it('CONTROL-C3FA51CA8318 the Status select saves the warranty\'s status, and the card and the counts show it', async () => {
      const adding = await openAdd();
      const status = control(adding, L('status'));
      expect(status.type).toBe('select');
      expect(status.props.name).toBe('status');
      expect(status.props.defaultValue).toBe('active');

      await submit(adding, new Map([[control(adding, L('name')), 'Northwind plan'], [status, 'cancelled']]));

      expect(stored()[0]).toMatchObject({ name: 'Northwind plan', status: 'cancelled' });
      const after = await screen();
      expect(has(after, L('cancelled'))).toBe(true);
      expect(stat(after, L('active'))).toBe('0');
      expect(stat(after, L('expired'))).toBe('0');
      const editing = await openEdit(0);
      expect(control(editing, L('status')).props.defaultValue).toBe('cancelled');
    });

    it('CONTROL-DD23D5F0C503 the Starts date saves when cover begins, and the Edit dialog shows it as saved', async () => {
      const adding = await openAdd();
      const starts = control(adding, L('starts'));
      expect(starts.type).toBe('input');
      expect(starts.props.name).toBe('starts_on');
      expect(starts.props.type).toBe('date');
      expect(starts.props.defaultValue).toBe('');

      await submit(adding, new Map([[control(adding, L('name')), 'Northwind plan'], [starts, '2026-03-14']]));

      expect(stored()[0]).toMatchObject({ name: 'Northwind plan', starts_on: '2026-03-14' });
      const editing = await openEdit(0);
      expect(control(editing, L('starts')).props.defaultValue).toBe('2026-03-14');
    });

    it('CONTROL-0DABF58DAFC9 the Billing select saves how often the cost recurs, and the Edit dialog shows it as saved', async () => {
      const adding = await openAdd();
      const billing = control(adding, L('billing'));
      expect(billing.type).toBe('select');
      expect(billing.props.name).toBe('premium_period');
      expect(billing.props.defaultValue).toBe('one_time');

      await submit(adding, new Map([[control(adding, L('name')), 'Northwind plan'], [billing, 'monthly'], [control(adding, L('cost')), '12']]));

      expect(stored()[0]).toMatchObject({ name: 'Northwind plan', premium_period: 'monthly', cost: 12 });
      const after = await screen();
      expect(has(after, '$12.00')).toBe(true);
      const editing = await openEdit(0);
      expect(control(editing, L('billing')).props.defaultValue).toBe('monthly');
    });

    it('a linked asset that is no longer the family\'s is refused: the dialog stays open, says the entry cannot be accepted, and nothing is saved', async () => {
      const adding = await openAdd();
      db.table('home_assets').splice(0);

      await submit(adding, new Map([[control(adding, L('name')), 'Northwind plan'], [control(adding, L('linkedAsset')), 'asset-2']]));

      expect(stored()).toHaveLength(0);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(1);
      expect(alerts(after)).toEqual([t('actionRefusal.invalid')]);
    });

    it('CONTROL-4F1935BA1DD0 Cancel closes the dialog without saving, and is not a submit button', async () => {
      db.seed(TABLE, [FRIDGE]);
      const editing = await openEdit(0);
      const cancel = byName(form(editing), L('cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(stored()).toHaveLength(1);
      expect(stored()[0]).toMatchObject({ provider: 'Asurion' });
      expect(server.revalidated).toEqual([]);
    });

    it('CONTROL-FB6A211874B7 the last button is the form\'s submit, named for adding or saving, and submitting an edit saves it', async () => {
      db.seed(TABLE, [FRIDGE]);
      const adding = await openAdd();
      const addButtons = nodes(form(adding).props.children as ReactNode).filter((node) => node.type === 'button');
      expect(addButtons.map((button) => button.props.type)).toEqual(['button', 'submit']);
      expect(text(addButtons[1])).toBe(t('dialogTitle.addWarranty'));
      expect(addButtons[1].props.disabled).toBe(false);
      expect(addButtons[1].props.onClick).toBeUndefined();
      await (dialogs(adding)[0].props.onClose as () => void)();

      const editing = await openEdit(0);
      const editButtons = nodes(form(editing).props.children as ReactNode).filter((node) => node.type === 'button');
      expect(editButtons.map((button) => button.props.type)).toEqual(['button', 'submit']);
      expect(text(editButtons[1])).toBe('Save');

      await submit(editing, new Map([[control(editing, L('coverage')), 'Parts only']]));

      expect(stored()[0]).toMatchObject({ id: 'warranty-fridge', coverage: 'Parts only' });
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Parts only')).toBe(true);
      expect(has(after, 'Parts and labour, no deductible')).toBe(false);
    });
  });
});
