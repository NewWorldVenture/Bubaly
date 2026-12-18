// components/home/pros-client.tsx — the Home "Find a Pro" screen. A family asks
// for AI hiring guidance for a trade, a job and an area, gets a real web search
// to run, and keeps the contractors it trusts: each saved card carries one-tap
// Call, Email and Site links and a delete, and one dialog saves a contractor.
//
// The REAL ProsClient, rendered with tests/helpers/module-harness.tsx, and the
// REAL server actions (app/(app)/dashboard/home/actions.ts) and page read
// (lib/home/queries.ts getContractors) against an InMemorySupabase. The screen
// is a server page's props, so it is re-read exactly when an action calls
// revalidatePath for it, and never otherwise: what a test reads after a write
// is what the family would see.
//
// Only module boundaries are replaced: the session (requireUserContext), the
// server Supabase client, next/cache, `fetch` (the AI route), the confirm
// dialog (it answers `h.confirmAnswer` and records what it was asked), the
// locale provider and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { Star } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { TRADES } from '@/lib/home/maintenance';
import type { Tables } from '@/lib/database.types';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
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

const { ProsClient } = await import('@/components/home/pros-client');
const { getContractors } = await import('@/lib/home/queries');

type Contractor = Tables<'home_contractors'>;

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const L = (key: string) => t(`prosClient.${key}`);
const PARENT = userIdOf('parent');
const TABLE = 'home_contractors';
const PAGE = '/dashboard/home/pros';
const AI_ROUTE = '/api/ai/home/find-pro';

/** A complete, preferred contractor: preferred sorts first, so it is the first card. */
const ACME = {
  id: 'pro-1', family_id: FAMILY_A, created_by: PARENT, deleted_at: null,
  name: 'Acme Heating', trade: 'hvac', company: 'Acme Co', phone: '+15551230001', email: 'office@acme.example',
  website: 'https://acme.example/service', rating: 5, is_preferred: true, notes: 'Fixed the furnace in a day',
};
/** A bare one: no phone, email, site, rating or notes. Not preferred, so it is the second card. */
const BOLT = {
  id: 'pro-2', family_id: FAMILY_A, created_by: PARENT, deleted_at: null,
  name: 'Bolt Electric', trade: 'electrical', company: null, phone: null, email: null,
  website: null, rating: null, is_preferred: false, notes: null,
};

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;
let contractors: Contractor[];
let initialTrade: string;
type Reply = { ok: boolean; json: () => Promise<unknown> };
let fetched: { url: string; init: { method?: string; headers?: Record<string, string>; body?: string } }[];
let answer: () => Promise<Reply>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { [TABLE]: { deleted_at: null } } });
  faultOn = null;
  server.client = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  server.revalidated = [];
  server.stale = true;
  server.asked = [];
  h.confirmAnswer = true;
  contractors = [];
  initialTrade = '';
  fetched = [];
  answer = async () => ({ ok: true, json: async () => ({ text: 'ASK FOR A LICENSE', searchUrl: 'https://www.google.com/search?q=HVAC%20near%20me' }) });
  vi.stubGlobal('fetch', (url: string, init: (typeof fetched)[number]['init']) => { fetched.push({ url, init }); return answer(); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/**
 * The screen. The page's props are read again only after an action has
 * revalidated the page (and on arrival), as Next does.
 */
async function screen(): Promise<ReactNode> {
  if (server.stale) {
    const reading = faultOn;
    faultOn = null;
    contractors = await getContractors(FAMILY_A);
    faultOn = reading;
    server.stale = false;
  }
  return render(h.hooks, createElement(ProsClient, { contractors, initialTrade }));
}

const stored = () => db.table(TABLE);
const live = () => stored().filter((row) => row.deleted_at === null);
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map((node) => text(node));
const writes = (calls: FaultCall[]) => calls.some((call) => call.method === 'insert' || call.method === 'update');
const stars = (tree: ReactNode) => nodes(tree).filter((node) => node.type === Star);
const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
/** The saved contractors' names, in card order. */
const cardNames = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && node.props.className === 'font-semibold').map((node) => text(node).trim());
/** The line under a card's name: company and trade. */
const subtitles = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && node.props.className === 'text-xs text-muted').map((node) => text(node));
const body = (index = 0) => JSON.parse(String(fetched[index].init.body)) as Record<string, unknown>;

/** The control a label wraps, found by the words the user reads beside it. */
function control(root: ReactNode, label: string): Node {
  const wrapper = nodes(root).filter((node) => node.type === 'label').find((node) => {
    const caption = nodes(node.props.children as ReactNode).find((child) => child.type === 'span');
    return (caption ? text(caption) : text(node)).trim() === label;
  });
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const found = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!found) throw new Error(`field ${label} holds no control`);
  return found;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const optionLabels = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node));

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

async function openSave(): Promise<ReactNode> {
  await click(byName(await screen(), L('saveAContractor'), 'button'));
  return screen();
}
const typed = (...pairs: [Node, string | boolean][]) => new Map<Node, string | boolean>(pairs);
const guidanceButton = (tree: ReactNode) => byName(tree, L('getGuidance'), 'button');
/** The AI card's fields: the ones outside the dialog. Checked with the dialog closed. */
const ai = (tree: ReactNode, label: string) => { expect(dialogs(tree)).toHaveLength(0); return control(tree, label); };

describe('the Find a Pro screen', () => {
  describe('AI hiring guidance', () => {
    it('CONTROL-4F2F3F69EAD9 the Trade select offers every trade, starts on the trade the link asked for, and sends the one picked', async () => {
      initialTrade = 'plumbing';
      const tree = await screen();
      const select = ai(tree, L('trade'));
      expect(select.type).toBe('select');
      expect(optionValues(select)).toEqual(TRADES.map((trade) => trade.value));
      expect(optionLabels(select)).toEqual(TRADES.map((trade) => trade.label));
      expect(select.props.value).toBe('plumbing');

      change(select, 'roofing');

      const picked = await screen();
      expect(ai(picked, L('trade')).props.value).toBe('roofing');
      await click(guidanceButton(picked));
      expect(fetched).toHaveLength(1);
      expect(body().trade).toBe('roofing');
    });

    it('CONTROL-4F2F3F69EAD9 with no trade in the link the Trade select starts on HVAC', async () => {
      const tree = await screen();
      expect(ai(tree, L('trade')).props.value).toBe('hvac');
      await click(guidanceButton(tree));
      expect(body().trade).toBe('hvac');
    });

    it('CONTROL-53096A330025 the Job field shows what is typed and sends it with the request', async () => {
      const tree = await screen();
      const input = ai(tree, L('jobOptional'));
      expect(input.type).toBe('input');
      expect(input.props.value).toBe('');
      expect(input.props.placeholder).toBe(L('replaceWaterHeater'));

      change(input, 'Rewire the garage');

      const after = await screen();
      expect(ai(after, L('jobOptional')).props.value).toBe('Rewire the garage');
      expect(ai(after, L('areaOptional')).props.value).toBe('');
      await click(guidanceButton(after));
      expect(body()).toEqual({ trade: 'hvac', job: 'Rewire the garage', location: '' });
    });

    it('CONTROL-0DF6BC73A0B4 the Area field shows what is typed and sends it with the request', async () => {
      const tree = await screen();
      const input = ai(tree, L('areaOptional'));
      expect(input.type).toBe('input');
      expect(input.props.value).toBe('');
      expect(input.props.placeholder).toBe(L('cityOrZip'));

      change(input, 'Asheville 28801');

      const after = await screen();
      expect(ai(after, L('areaOptional')).props.value).toBe('Asheville 28801');
      expect(ai(after, L('jobOptional')).props.value).toBe('');
      await click(guidanceButton(after));
      expect(body()).toEqual({ trade: 'hvac', job: '', location: 'Asheville 28801' });
    });

    it('CONTROL-2A2F8F62BF76 Get guidance posts the request to the AI route and shows the guidance it answers', async () => {
      answer = async () => ({ ok: true, json: async () => ({ text: 'QUESTIONS TO ASK: are you licensed?', searchUrl: 'https://www.google.com/search?q=Roofing%20near%20me' }) });
      const tree = await screen();
      expect(allByName(tree, L('getGuidance'), 'button')).toHaveLength(1);
      expect(guidanceButton(tree).props.disabled).toBe(false);
      expect(has(tree, 'QUESTIONS TO ASK')).toBe(false);

      await click(guidanceButton(tree));

      expect(fetched).toHaveLength(1);
      expect(fetched[0].url).toBe(AI_ROUTE);
      expect(fetched[0].init.method).toBe('POST');
      expect(fetched[0].init.headers).toEqual({ 'content-type': 'application/json' });
      const after = await screen();
      expect(has(after, 'QUESTIONS TO ASK: are you licensed?')).toBe(true);
      expect(guidanceButton(after).props.disabled).toBe(false);
    });

    it('CONTROL-2A2F8F62BF76 Get guidance is disabled and loading while the answer is on its way, and a new request clears the old answer', async () => {
      await click(guidanceButton(await screen()));
      expect(has(await screen(), 'ASK FOR A LICENSE')).toBe(true);

      let release: (reply: Reply) => void = () => {};
      answer = () => new Promise<Reply>((resolve) => { release = resolve; });
      const asking = (guidanceButton(await screen()).props.onClick as () => Promise<void>)();
      await settle();

      const waiting = await screen();
      expect(guidanceButton(waiting).props.disabled).toBe(true);
      expect(guidanceButton(waiting).props['data-loading']).toBe(true);
      expect(has(waiting, 'ASK FOR A LICENSE')).toBe(false);
      expect(allByName(waiting, L('searchLocalPros'), 'a')).toHaveLength(0);

      release({ ok: true, json: async () => ({ text: 'SECOND ANSWER', searchUrl: 'https://www.google.com/search?q=second' }) });
      await asking;
      const done = await screen();
      expect(guidanceButton(done).props.disabled).toBe(false);
      expect(guidanceButton(done).props['data-loading']).toBe(false);
      expect(has(done, 'SECOND ANSWER')).toBe(true);
    });

    it('CONTROL-2A2F8F62BF76 a request the server refuses shows the server\'s reason and no guidance', async () => {
      answer = async () => ({ ok: false, json: async () => ({ error: 'Too many contractor guidance requests. Try again shortly.' }) });

      await click(guidanceButton(await screen()));

      const after = await screen();
      expect(has(after, 'Too many contractor guidance requests. Try again shortly.')).toBe(true);
      expect(allByName(after, L('searchLocalPros'), 'a')).toHaveLength(0);
      expect(guidanceButton(after).props.disabled).toBe(false);

      // The next try that works takes the complaint away.
      answer = async () => ({ ok: true, json: async () => ({ text: 'WORKED', searchUrl: 'https://www.google.com/search?q=x' }) });
      await click(guidanceButton(after));
      const retried = await screen();
      expect(has(retried, 'Too many contractor guidance requests')).toBe(false);
      expect(has(retried, 'WORKED')).toBe(true);
    });

    it('CONTROL-2A2F8F62BF76 a request that never reaches the server says so and frees the button', async () => {
      answer = () => Promise.reject(new Error('offline'));
      const before = await screen();
      const complaints = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && String(node.props.className).includes('text-danger')).map((node) => text(node));
      expect(complaints(before)).toEqual([]);

      await click(guidanceButton(before));

      const after = await screen();
      expect(complaints(after)).toHaveLength(1);
      expect(complaints(after)[0]).not.toBe('');
      expect(guidanceButton(after).props.disabled).toBe(false);
      expect(allByName(after, L('searchLocalPros'), 'a')).toHaveLength(0);
    });

    it('CONTROL-C3D30C1BCBE0 the Search local pros link opens the search the server built, in a new tab', async () => {
      answer = async () => ({ ok: true, json: async () => ({ text: 'GUIDANCE', searchUrl: 'https://www.google.com/search?q=Plumbing%20leak%20near%20Asheville' }) });
      const tree = await screen();
      expect(allByName(tree, L('searchLocalPros'), 'a')).toHaveLength(0);

      await click(guidanceButton(tree));

      const after = await screen();
      const found = allByName(after, L('searchLocalPros'), 'a');
      expect(found).toHaveLength(1);
      expect(found[0].props).toMatchObject({ href: 'https://www.google.com/search?q=Plumbing%20leak%20near%20Asheville', target: '_blank', rel: 'noreferrer' });
    });
  });

  describe('saved contractors', () => {
    it('with nothing saved the screen says so, and another family\'s contractors are not shown', async () => {
      db.seed(TABLE, [{ ...ACME, id: 'pro-b', family_id: FAMILY_B, name: 'Other Family Pro' }]);
      const tree = await screen();
      expect(has(tree, L('noSavedContractors'))).toBe(true);
      expect(has(tree, 'Other Family Pro')).toBe(false);
      expect(links(tree)).toHaveLength(0);
    });

    it('a saved contractor\'s card shows the name, company, trade, rating, notes and preferred star', async () => {
      db.seed(TABLE, [BOLT, ACME]);
      const tree = await screen();
      expect(cardNames(tree)).toEqual(['Acme Heating', 'Bolt Electric']);
      expect(subtitles(tree)).toEqual(['Acme Co · HVAC', 'Electrical']);
      expect(has(tree, '5★')).toBe(true);
      expect(has(tree, 'Fixed the furnace in a day')).toBe(true);
      expect(stars(tree)).toHaveLength(1);
      expect(has(tree, L('noSavedContractors'))).toBe(false);
    });

    it('CONTROL-04472AA0778E the Call link dials the contractor\'s phone, and a contractor with no phone has none', async () => {
      db.seed(TABLE, [ACME, BOLT]);
      const tree = await screen();
      const found = allByName(tree, L('call'), 'a');
      expect(found).toHaveLength(1);
      expect(found[0].props.href).toBe('tel:+15551230001');
    });

    it('CONTROL-88935765ED78 the Email link writes to the contractor\'s address, and a contractor with no email has none', async () => {
      db.seed(TABLE, [ACME, BOLT]);
      const tree = await screen();
      const found = allByName(tree, L('email'), 'a');
      expect(found).toHaveLength(1);
      expect(found[0].props.href).toBe('mailto:office@acme.example');
    });

    it('CONTROL-6E03EA8EC539 the Site link opens the contractor\'s website in a new tab, and a contractor with no website has none', async () => {
      db.seed(TABLE, [ACME, BOLT]);
      const tree = await screen();
      const found = allByName(tree, L('site'), 'a');
      expect(found).toHaveLength(1);
      expect(found[0].props).toMatchObject({ href: 'https://acme.example/service', target: '_blank', rel: 'noreferrer' });
    });

    it('CONTROL-26605E1119AE the Delete button removes that contractor and its card, and blanks the contact details', async () => {
      db.seed(TABLE, [ACME, BOLT]);
      const tree = await screen();
      const buttons = allByName(tree, t('a11y.delete'), 'button');
      expect(buttons).toHaveLength(2);

      await click(buttons[0]);

      // It asks first, naming the contractor and saying it is for good.
      expect(server.asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Acme Heating' }), body: t('confirm.cannotBeUndone'), confirmLabel: t('a11y.delete') }]);
      expect(live().map((row) => row.id)).toEqual(['pro-2']);
      expect(stored().find((row) => row.id === 'pro-1')).toMatchObject({ phone: null, email: null, notes: null, updated_by: PARENT });
      expect(server.revalidated).toContain(PAGE);
      const after = await screen();
      expect(cardNames(after)).toEqual(['Bolt Electric']);
      expect(alerts(after)).toEqual([]);
    });

    it('CONTROL-26605E1119AE answering no to the Delete question keeps the contractor, its details and its card', async () => {
      db.seed(TABLE, [ACME, BOLT]);
      h.confirmAnswer = false;

      await click(allByName(await screen(), t('a11y.delete'), 'button')[1]);

      expect(server.asked).toHaveLength(1);
      expect(server.asked[0].title).toBe(t('confirm.deleteNamed', { name: 'Bolt Electric' }));
      expect(server.asked[0].title).toContain('Bolt Electric');
      expect(live().map((row) => row.id).sort()).toEqual(['pro-1', 'pro-2']);
      expect(stored().find((row) => row.id === 'pro-1')).toMatchObject({ phone: '+15551230001', email: 'office@acme.example' });
      expect(server.revalidated).toEqual([]);
      const after = await screen();
      expect(cardNames(after)).toEqual(['Acme Heating', 'Bolt Electric']);
      expect(alerts(after)).toEqual([]);
    });

    it('CONTROL-6E03EA8EC539 a website saved without https:// still opens as a web page, and one that is not a web address gets no dead Site link', async () => {
      db.seed(TABLE, [
        { ...ACME, website: 'www.acme.example/service' },
        { ...BOLT, website: 'javascript:alert(1)' },
        { ...BOLT, id: 'pro-3', name: 'Cedar Fencing', website: 'https://owner:secret@cedar.example/' },
      ]);
      const tree = await screen();
      expect(cardNames(tree)).toEqual(['Acme Heating', 'Bolt Electric', 'Cedar Fencing']);
      const found = allByName(tree, L('site'), 'a');
      expect(found).toHaveLength(1);
      expect(found[0].props).toMatchObject({ href: 'https://www.acme.example/service', target: '_blank', rel: 'noreferrer' });
      // Every link on the screen goes somewhere.
      expect(links(tree).map((link) => typeof link.props.href)).toEqual(['string', 'string', 'string']);
    });

    it('CONTROL-26605E1119AE a refused delete\'s complaint is not carried into the Save a contractor dialog', async () => {
      db.seed(TABLE, [ACME]);
      faultOn = (table, calls) => (table === TABLE && writes(calls) ? { code: 'XX000', message: 'database unavailable' } : null);
      await click(byName(await screen(), t('a11y.delete'), 'button'));
      expect(alerts(await screen())).toHaveLength(1);

      const open = await openSave();

      expect(dialogs(open)).toHaveLength(1);
      expect(alerts(open)).toEqual([]);
    });

    it('CONTROL-26605E1119AE a delete the database refuses says why on the page and keeps the card', async () => {
      db.seed(TABLE, [ACME, BOLT]);
      const tree = await screen();
      faultOn = (table, calls) => (table === TABLE && writes(calls) ? { code: 'XX000', message: 'database unavailable' } : null);

      await click(allByName(tree, t('a11y.delete'), 'button')[1]);

      expect(live()).toHaveLength(2);
      const after = await screen();
      expect(cardNames(after)).toEqual(['Acme Heating', 'Bolt Electric']);
      expect(alerts(after)).toHaveLength(1);
      expect(alerts(after)[0]).not.toBe('');
    });
  });

  describe('saving a contractor', () => {
    it('CONTROL-73D82E22610D the Save a contractor button opens the Save a contractor dialog with a blank form', async () => {
      const tree = await screen();
      expect(dialogs(tree)).toHaveLength(0);
      expect(allByName(tree, L('saveAContractor'), 'button')).toHaveLength(1);

      await click(byName(tree, L('saveAContractor'), 'button'));

      const open = await screen();
      expect(dialogs(open).map((node) => node.props['aria-label'])).toEqual([L('saveAContractor')]);
      expect(control(form(open), L('name')).props.defaultValue ?? '').toBe('');
    });

    it('CONTROL-82217A9D54CC the dialog\'s own close puts it away without saving', async () => {
      const open = await openSave();
      expect(dialogs(open)).toHaveLength(1);

      await (dialogs(open)[0].props.onClose as () => void)();

      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(stored()).toHaveLength(0);
      expect(has(closed, L('noSavedContractors'))).toBe(true);
    });

    it('CONTROL-2A67FE57F541 submitting the form saves the contractor for this family, re-reads the page and closes the dialog', async () => {
      const open = await openSave();
      expect(form(open).props.action).toBeTypeOf('function');

      await submit(open, typed([control(form(open), L('name')), 'Harbor Plumbing']));

      expect(stored()).toHaveLength(1);
      expect(stored()[0]).toMatchObject({ name: 'Harbor Plumbing', family_id: FAMILY_A, created_by: PARENT, updated_by: PARENT });
      expect(server.revalidated).toContain(PAGE);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(cardNames(after)).toEqual(['Harbor Plumbing']);
      expect(has(after, L('noSavedContractors'))).toBe(false);
      expect(alerts(after)).toEqual([]);
    });

    it('CONTROL-0B679838E6CA the Name field is required and names the saved contractor\'s card', async () => {
      const open = await openSave();
      const input = control(form(open), L('name'));
      expect(input.type).toBe('input');
      expect(input.props).toMatchObject({ name: 'name', required: true, placeholder: L('acmeHeatingAir') });

      await submit(open, typed([input, 'Juniper Roofing']));

      expect(stored()[0]).toMatchObject({ name: 'Juniper Roofing' });
      expect(cardNames(await screen())).toEqual(['Juniper Roofing']);
    });

    it('CONTROL-2DB39BB12B73 the dialog\'s Trade select starts on the trade picked for guidance and saves the one chosen', async () => {
      change(ai(await screen(), L('trade')), 'roofing');
      const open = await openSave();
      const select = control(form(open), L('trade'));
      expect(select.type).toBe('select');
      expect(select.props).toMatchObject({ name: 'trade', defaultValue: 'roofing' });
      expect(optionValues(select)).toEqual(TRADES.map((trade) => trade.value));

      await submit(open, typed([control(form(open), L('name')), 'Green Thumb'], [select, 'landscaping']));

      expect(stored()[0]).toMatchObject({ name: 'Green Thumb', trade: 'landscaping' });
      expect(subtitles(await screen())).toEqual(['Landscaping']);
    });

    it('CONTROL-2653676D7689 the Company field is saved and shown beside the trade on the card', async () => {
      const open = await openSave();
      const input = control(form(open), L('company'));
      expect(input.type).toBe('input');
      expect(input.props.name).toBe('company');

      await submit(open, typed([control(form(open), L('name')), 'Dana Whitlock'], [input, 'Whitlock & Sons']));

      expect(stored()[0]).toMatchObject({ company: 'Whitlock & Sons', trade: 'hvac' });
      expect(subtitles(await screen())).toEqual(['Whitlock & Sons · HVAC']);
    });

    it('CONTROL-1F89A1BA30AF the Phone field becomes the number the card\'s Call link dials', async () => {
      const open = await openSave();
      const input = control(form(open), L('phone'));
      expect(input.type).toBe('input');
      expect(input.props.name).toBe('phone');

      await submit(open, typed([control(form(open), L('name')), 'Harbor Plumbing'], [input, '+18005550101']));

      expect(stored()[0]).toMatchObject({ phone: '+18005550101' });
      const after = await screen();
      expect(links(after).map((link) => link.props.href)).toEqual(['tel:+18005550101']);
      expect(byName(after, L('call'), 'a').props.href).toBe('tel:+18005550101');
    });

    it('CONTROL-0A8E54226D7D the Email field becomes the address the card\'s Email link writes to', async () => {
      const open = await openSave();
      const input = control(form(open), L('email'));
      expect(input.type).toBe('input');
      expect(input.props.name).toBe('email');

      await submit(open, typed([control(form(open), L('name')), 'Harbor Plumbing'], [input, 'jobs@harbor.example']));

      expect(stored()[0]).toMatchObject({ email: 'jobs@harbor.example' });
      const after = await screen();
      expect(links(after).map((link) => link.props.href)).toEqual(['mailto:jobs@harbor.example']);
      expect(byName(after, L('email'), 'a').props.href).toBe('mailto:jobs@harbor.example');
    });

    it('CONTROL-2D9192D3BA24 the Website field becomes the page the card\'s Site link opens', async () => {
      const open = await openSave();
      const input = control(form(open), L('website'));
      expect(input.type).toBe('input');
      expect(input.props).toMatchObject({ name: 'website', placeholder: 'https://' });

      await submit(open, typed([control(form(open), L('name')), 'Harbor Plumbing'], [input, 'https://harbor.example/book']));

      expect(stored()[0]).toMatchObject({ website: 'https://harbor.example/book' });
      const after = await screen();
      expect(links(after).map((link) => link.props.href)).toEqual(['https://harbor.example/book']);
      expect(byName(after, L('site'), 'a').props.href).toBe('https://harbor.example/book');
    });

    it('CONTROL-9B5F11336D0F the Rating field takes 1 to 5 and the card shows the saved rating', async () => {
      const open = await openSave();
      const input = control(form(open), L('rating15'));
      expect(input.type).toBe('input');
      expect(input.props).toMatchObject({ name: 'rating', type: 'number', min: '1', max: '5' });

      await submit(open, typed([control(form(open), L('name')), 'Harbor Plumbing'], [input, '4']));

      expect(stored()[0]).toMatchObject({ rating: 4 });
      const after = await screen();
      expect(has(after, '4★')).toBe(true);
    });

    it('CONTROL-C4E1F8D61BBD the Preferred pro label wraps its checkbox, and left alone the contractor is saved without a star', async () => {
      const open = await openSave();
      const label = nodes(form(open)).filter((node) => node.type === 'label').filter((node) => text(node).trim() === L('preferredPro'));
      expect(label).toHaveLength(1);
      const inside = nodes(label[0].props.children as ReactNode).filter((node) => node.type === 'input');
      expect(inside).toHaveLength(1);
      expect(inside[0].props).toMatchObject({ type: 'checkbox', name: 'is_preferred' });
      expect(inside[0].props.defaultChecked ?? false).toBe(false);

      await submit(open, typed([control(form(open), L('name')), 'Plain Pro']));

      expect(stored()[0]).toMatchObject({ name: 'Plain Pro', is_preferred: false });
      const after = await screen();
      expect(cardNames(after)).toEqual(['Plain Pro']);
      expect(stars(after)).toHaveLength(0);
    });

    it('CONTROL-E178CD189FD5 ticking the Preferred pro checkbox saves the contractor as preferred: starred and listed first', async () => {
      db.seed(TABLE, [BOLT]);
      const open = await openSave();
      const box = control(form(open), L('preferredPro'));
      expect(box.props).toMatchObject({ type: 'checkbox', name: 'is_preferred' });
      expect(stars(open)).toHaveLength(0);

      await submit(open, typed([control(form(open), L('name')), 'Zephyr Air'], [box, true]));

      expect(stored().find((row) => row.name === 'Zephyr Air')).toMatchObject({ is_preferred: true });
      const after = await screen();
      // Preferred sorts ahead of the alphabet.
      expect(cardNames(after)).toEqual(['Zephyr Air', 'Bolt Electric']);
      expect(stars(after)).toHaveLength(1);
    });

    it('CONTROL-F63D73FCF797 the Notes textarea is saved and shown on the card', async () => {
      const open = await openSave();
      const area = control(form(open), L('notes'));
      expect(area.type).toBe('textarea');
      expect(area.props.name).toBe('notes');

      await submit(open, typed([control(form(open), L('name')), 'Harbor Plumbing'], [area, 'Gate code is 4410']));

      expect(stored()[0]).toMatchObject({ notes: 'Gate code is 4410' });
      expect(has(await screen(), 'Gate code is 4410')).toBe(true);
    });

    it('CONTROL-2D1195A7A14C the Cancel button closes the dialog without submitting or saving', async () => {
      const open = await openSave();
      const cancel = byName(form(open), L('cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(stored()).toHaveLength(0);
      expect(server.revalidated).toEqual([]);
    });

    it('CONTROL-53D74D864F44 the Save button is the form\'s submit, and submitting saves every field typed', async () => {
      const open = await openSave();
      const buttons = nodes(form(open).props.children as ReactNode).filter((node) => node.type === 'button');
      expect(buttons.map((button) => [text(button).trim(), button.props.type])).toEqual([[L('cancel'), 'button'], [L('save'), 'submit']]);
      expect(buttons[1].props.disabled).toBe(false);
      expect(buttons[1].props.onClick).toBeUndefined();
      const f = form(open);

      await submit(open, typed(
        [control(f, L('name')), 'Northwind Electric'], [control(f, L('trade')), 'electrical'], [control(f, L('company')), 'Northwind LLC'],
        [control(f, L('phone')), '+18005550177'], [control(f, L('email')), 'hello@northwind.example'],
        [control(f, L('website')), 'https://northwind.example/'], [control(f, L('rating15')), '3'],
        [control(f, L('preferredPro')), true], [control(f, L('notes')), 'Licensed and insured'],
      ));

      expect(stored()).toHaveLength(1);
      expect(stored()[0]).toMatchObject({
        family_id: FAMILY_A, name: 'Northwind Electric', trade: 'electrical', company: 'Northwind LLC', phone: '+18005550177',
        email: 'hello@northwind.example', website: 'https://northwind.example/', rating: 3, is_preferred: true, notes: 'Licensed and insured',
      });
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(cardNames(after)).toEqual(['Northwind Electric']);
      expect(subtitles(after)).toEqual(['Northwind LLC · Electrical']);
      expect(links(after).map((link) => link.props.href)).toEqual(['tel:+18005550177', 'mailto:hello@northwind.example', 'https://northwind.example/']);
    });

    it('CONTROL-2A67FE57F541 a save the database refuses keeps the dialog open, says why, and saves nothing', async () => {
      const open = await openSave();
      faultOn = (table, calls) => (table === TABLE && writes(calls) ? { code: 'XX000', message: 'database unavailable' } : null);

      await submit(open, typed([control(form(open), L('name')), 'Harbor Plumbing']));

      expect(stored()).toHaveLength(0);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(1);
      expect(alerts(after)).toHaveLength(1);
      expect(alerts(after)[0]).not.toBe('');
      // The dialog covers the page: the reason is in the dialog, on the form.
      expect(alerts(form(after))).toEqual(alerts(after));
      expect(cardNames(after)).toEqual([]);

      // The next try goes through, and the complaint goes with it.
      faultOn = null;
      await submit(after, typed([control(form(after), L('name')), 'Harbor Plumbing']));
      const saved = await screen();
      expect(dialogs(saved)).toHaveLength(0);
      expect(alerts(saved)).toEqual([]);
      expect(cardNames(saved)).toEqual(['Harbor Plumbing']);
    });

    it('CONTROL-82217A9D54CC CONTROL-2D1195A7A14C leaving the dialog after a refused save takes the complaint with it, by its own close or by Cancel', async () => {
      const refuse = async () => {
        const open = await openSave();
        faultOn = (table, calls) => (table === TABLE && writes(calls) ? { code: 'XX000', message: 'database unavailable' } : null);
        await submit(open, typed([control(form(open), L('name')), 'Harbor Plumbing']));
        faultOn = null;
        const refused = await screen();
        expect(alerts(form(refused))).toHaveLength(1);
        return refused;
      };

      await (dialogs(await refuse())[0].props.onClose as () => void)();
      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(alerts(closed)).toEqual([]);

      await click(byName(form(await refuse()), L('cancel'), 'button'));
      const cancelled = await screen();
      expect(dialogs(cancelled)).toHaveLength(0);
      expect(alerts(cancelled)).toEqual([]);
      expect(stored()).toHaveLength(0);
    });
  });
});
