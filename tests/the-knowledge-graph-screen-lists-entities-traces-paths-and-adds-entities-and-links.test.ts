// components/modules/graph-module.tsx — the Knowledge Graph screen. It lists
// the household's graph entities, names its hubs, traces the path between two
// entities, shows what one entity is connected to and what a change to it
// ripples into, rebuilds the graph from the family's data (the twin projector)
// and lets a parent add an entity or a link by hand. Every control on the
// screen and in its two dialogs is driven here the way a user would: click,
// type, pick, submit; and the outcome is read back from the database, the
// screen and the toasts.
//
// The REAL GraphModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, the twin server action, app context, toast, the locale
// provider and the UI primitives (plain host elements). lib/graph/reason.ts,
// the paged read and describeDbError are the real ones.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const twin = vi.hoisted(() => ({ project: vi.fn() }));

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
vi.mock('@/app/(app)/dashboard/graph/twin-actions', () => ({ projectTwinAction: twin.project }));
// The shared ErrorState with its retry button, so the retry is reachable as
// the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { GraphModule } = await import('@/components/modules/graph-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;

const entity = (id: string, name: string, kind: string) => ({ id, family_id: FAMILY, name, kind, ref_table: null, ref_id: null, attributes: {}, created_by: 'user-1' });
const edge = (id: string, source_id: string, relation: string, target_id: string, weight: number) => ({ id, family_id: FAMILY, source_id, target_id, relation, weight, created_by: 'user-1' });

const EMMA = entity('e-1', 'Emma', 'person');
const SOCCER = entity('e-2', 'Soccer', 'activity');
const FIELD = entity('e-3', 'Riverside Field', 'place');
const DANA = entity('e-4', 'Coach Dana', 'person');
const REX = entity('e-5', 'Rex', 'pet');

/** Emma —plays→ Soccer —at→ Riverside Field, Coach Dana —coaches→ Soccer; Rex is linked to nothing. */
function seedGraph() {
  db.seed('graph_entities', [EMMA, SOCCER, FIELD, DANA, REX]);
  db.seed('graph_edges', [
    edge('g-1', 'e-1', 'plays', 'e-2', 0.9),
    edge('g-2', 'e-2', 'at', 'e-3', 0.5),
    edge('g-3', 'e-4', 'coaches', 'e-2', 0.8),
  ]);
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  twin.project.mockReset();
});
afterEach(() => { vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(GraphModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const inserts = (table: string) => h.calls.filter((call) => call.table === table && call.calls.includes('insert'));
const within = (node: Node) => node.props.children as ReactNode;
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const directChildren = (node: Node) => (Array.isArray(node.props.children) ? node.props.children as ReactNode[] : [node.props.children as ReactNode]);

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(within(wrapper)).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(within(select)).filter((node) => node.type === 'option').map((node) => node.props.value);

/** A card on the screen, found by the heading the user reads above it. */
function card(tree: ReactNode, heading: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div'
    && nodes(directChildren(node)).some((child) => (child.type === 'h3' || child.type === 'h4') && directChildren(node).includes(child) && text(child).includes(heading)));
  if (!found) throw new Error(`no card headed ${heading}`);
  return found;
}
/** The "selected entity" card: its name, its direct connections and its ripple list. */
function selectedCard(tree: ReactNode) {
  const panel = card(tree, t('graph.directlyConnected'));
  const ripple = nodes(within(panel)).find((node) => node.type === 'ul');
  const rippleButtons = ripple ? buttons(ripple) : [];
  return {
    panel,
    name: text(nodes(within(panel)).find((node) => node.type === 'h3')),
    connections: buttons(within(panel)).filter((button) => !rippleButtons.includes(button)),
    ripples: rippleButtons,
  };
}
const entityList = (tree: ReactNode) => buttons(within(card(tree, 'Entities (')));
const pick = (list: Node[], name: string | RegExp) => {
  const found = list.find((node) => (typeof name === 'string' ? text(node).trim() === name : name.test(text(node).trim())));
  if (!found) throw new Error(`no button ${String(name)} in [${list.map((node) => text(node)).join(' | ')}]`);
  return found;
};

/** What the twin projector does to the database, for the mocked server action. */
function projectorWrites(result: { ok: boolean; error?: string; entities?: number; edges?: number }) {
  return async () => {
    db.seed('graph_entities', [entity('e-8', 'Garage', 'place'), entity('e-9', 'Minivan', 'item')]);
    db.seed('graph_edges', [edge('g-8', 'e-8', 'shelters', 'e-9', 0.4), edge('g-9', 'e-9', 'parked_at', 'e-8', 0.6)]);
    return result;
  };
}

/** Start a handler and hand back its promise, so the screen can be read while it is pending. */
function start(handler: unknown): Promise<unknown> {
  return Promise.resolve((handler as (event: unknown) => unknown)({ preventDefault() {}, stopPropagation() {} }));
}
function gate<T>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { open = resolve; });
  return { promise, open };
}

async function openEntityDialog(): Promise<ReactNode> {
  await click(byName(screen(), t('graph.entity'), 'button'));
  return screen();
}
async function openLinkDialog(): Promise<ReactNode> {
  await click(byName(screen(), t('graph.link'), 'button'));
  return screen();
}
/** Type and pick through the link dialog, re-rendering after each change as React would. */
function fillLink(values: { from?: string; relationship?: string; to?: string; strength?: string }): ReactNode {
  let tree = screen();
  if (values.from !== undefined) { change(field(tree, t('graph.from')), values.from); tree = screen(); }
  if (values.relationship !== undefined) { change(field(tree, t('graph.relationship')), values.relationship); tree = screen(); }
  if (values.to !== undefined) { change(field(tree, 'To'), values.to); tree = screen(); }
  if (values.strength !== undefined) { change(field(tree, t('graph.strength01HowStronglyA')), values.strength); tree = screen(); }
  return tree;
}
const submitForm = async (tree: ReactNode) => { await start(form(tree).props.onSubmit); await settle(); };

describe('the knowledge graph screen', () => {
  // ── header ────────────────────────────────────────────────────────────────

  it('CONTROL-10A39FE2AF5F "Rebuild from data" runs the twin projection, stays on "Syncing…" until the new graph is read back, then shows it and says how much was synced', async () => {
    seedGraph();
    const answer = gate<void>();
    const writes = projectorWrites({ ok: true, entities: 7, edges: 5 });
    twin.project.mockImplementation(async () => { await answer.promise; return writes(); });
    const before = screen();
    const rebuild = byName(before, 'Rebuild from data', 'button');
    expect(rebuild.props.disabled).toBe(false);
    expect(has(before, 'Minivan')).toBe(false);

    const running = start(rebuild.props.onClick);
    const pending = screen();
    expect(allByName(pending, 'Rebuild from data', 'button')).toHaveLength(0);
    expect(byName(pending, 'Syncing…', 'button').props.disabled).toBe(true);
    expect(h.toasts.success).toEqual([]);

    answer.open();
    await running;
    await settle();

    expect(twin.project).toHaveBeenCalledTimes(1);
    expect(twin.project).toHaveBeenCalledWith();
    expect(h.refreshes).toEqual(['graph_entities', 'graph_edges']);
    const after = screen();
    expect(byName(after, 'Rebuild from data', 'button').props.disabled).toBe(false);
    expect(text(pick(entityList(after), /^Minivan/))).toBe('Minivanitem');
    expect(has(after, 'Entities (7)')).toBe(true);
    expect(h.toasts.success).toEqual([t('modules.twinSynced', { entities: 7, edges: 5 })]);
    expect(h.toasts.success[0]).toBe('Twin synced — 7 entities, 5 links from your data');
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-10A39FE2AF5F a rebuild the server refuses shows the server\'s reason, re-enables the button and reads nothing', async () => {
    seedGraph();
    twin.project.mockResolvedValue({ ok: false, error: 'Only a parent can rebuild the graph.' });

    await click(byName(screen(), 'Rebuild from data', 'button'));

    expect(h.toasts.error).toEqual(['Only a parent can rebuild the graph.']);
    expect(h.toasts.success).toEqual([]);
    expect(h.refreshes).toEqual([]);
    expect(byName(screen(), 'Rebuild from data', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-10A39FE2AF5F a rebuild that found no family data says so instead of claiming a sync', async () => {
    seedGraph();
    twin.project.mockResolvedValue({ ok: true, entities: 0, edges: 0 });

    await click(byName(screen(), 'Rebuild from data', 'button'));

    expect(h.toasts.error).toEqual(['No family data to project yet — add members, teams, etc.']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-10A39FE2AF5F a rebuild whose result cannot be read back says the screen is behind and makes no success claim', async () => {
    seedGraph();
    twin.project.mockImplementation(projectorWrites({ ok: true, entities: 7, edges: 5 }));
    const tree = screen();
    h.fault = (table, calls) => (table === 'graph_entities' && calls.includes('select') ? fail : null);

    await click(byName(tree, 'Rebuild from data', 'button'));

    expect(h.toasts.error).toEqual(['Your graph was rebuilt, but this screen could not load the new version. Refresh the page to see it.']);
    expect(h.toasts.success).toEqual([]);
    const after = screen();
    expect(has(after, t('graphModule.couldNotLoadTheKnowledge'))).toBe(true);
    expect(byName(after, 'Rebuild from data', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-BB394A2DEE9C the header "Entity" button opens the "Add entity" dialog', async () => {
    seedGraph();
    const closed = screen();
    expect(dialogTitles(closed)).toEqual([]);

    await click(byName(closed, 'Entity', 'button'));

    expect(dialogTitles(screen())).toEqual(['Add entity']);
  });

  it('CONTROL-9DCDD628E698 the header "Link" button opens the "Link two entities" dialog, and is disabled until there are two entities to link', async () => {
    db.seed('graph_entities', [EMMA]);
    const lonely = screen();
    expect(byName(lonely, 'Link', 'button').props.disabled).toBe(true);

    db.seed('graph_entities', [SOCCER]);
    h.rows = {};
    const pair = screen();
    const link = byName(pair, 'Link', 'button');
    expect(link.props.disabled).toBe(false);
    expect(dialogTitles(pair)).toEqual([]);

    await click(link);

    expect(dialogTitles(screen())).toEqual(['Link two entities']);
  });

  // ── read failure and empty graph ──────────────────────────────────────────

  it('CONTROL-53C345587701 a failed read shows the error with a retry that re-reads entities and links and brings the graph back', async () => {
    seedGraph();
    h.readErrors = { graph_edges: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain('Could not load the knowledge graph. Refresh and try again.');
    expect(has(broken, 'Riverside Field')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['graph_entities', 'graph_edges']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(entityList(healed).map((node) => text(node))).toEqual(['Emmaperson', 'Socceractivity', 'Riverside Fieldplace', 'Coach Danaperson', 'Rexpet']);
  });

  it('CONTROL-13F05F85B862 a household with no entities sees the empty state with its two ways to start, and no entity list', () => {
    const empty = screen();

    expect(has(empty, 'Build your family\'s graph')).toBe(true);
    expect(has(empty, t('graphModule.pullInThePeopleActivities'))).toBe(true);
    expect(byName(empty, 'Build from my family data', 'button').props.disabled).toBe(false);
    expect(byName(empty, 'Add manually', 'button')).toBeTruthy();
    expect(has(empty, 'Entities (')).toBe(false);
    expect(has(empty, t('graph.howAreTheseRelated'))).toBe(false);
  });

  it('CONTROL-9DF5AAE953E8 the empty state\'s "Build from my family data" runs the twin projection, shows "Syncing…" meanwhile, and replaces the empty state with the built graph', async () => {
    const answer = gate<void>();
    const writes = projectorWrites({ ok: true, entities: 2, edges: 2 });
    twin.project.mockImplementation(async () => { await answer.promise; return writes(); });
    const empty = screen();

    const running = start(byName(empty, 'Build from my family data', 'button').props.onClick);
    const pending = screen();
    // Both rebuild buttons (header and empty state) are held while it runs.
    const syncing = allByName(pending, 'Syncing…', 'button');
    expect(syncing).toHaveLength(2);
    expect(syncing.map((node) => node.props.disabled)).toEqual([true, true]);
    expect(allByName(pending, 'Build from my family data', 'button')).toHaveLength(0);

    answer.open();
    await running;
    await settle();

    expect(twin.project).toHaveBeenCalledTimes(1);
    const built = screen();
    expect(has(built, 'Build your family\'s graph')).toBe(false);
    expect(entityList(built).map((node) => text(node))).toEqual(['Garageplace', 'Minivanitem']);
    expect(h.toasts.success).toEqual(['Twin synced — 2 entities, 2 links from your data']);
  });

  it('CONTROL-E40452E623D9 the empty state\'s "Add manually" opens the "Add entity" dialog', async () => {
    const empty = screen();
    expect(dialogTitles(empty)).toEqual([]);

    await click(byName(empty, 'Add manually', 'button'));

    expect(dialogTitles(screen())).toEqual(['Add entity']);
  });

  // ── the lists ─────────────────────────────────────────────────────────────

  it('CONTROL-FABF204EC18B clicking an entity in the list selects it: the row is highlighted and its card shows its kind, connections and ripple', async () => {
    seedGraph();
    const first = screen();
    expect(has(first, 'Select an entity to see its connections and impact.')).toBe(true);
    expect(entityList(first).map((node) => text(node))).toEqual(['Emmaperson', 'Socceractivity', 'Riverside Fieldplace', 'Coach Danaperson', 'Rexpet']);

    await click(pick(entityList(first), /^Rex/));

    const rex = screen();
    expect(has(rex, 'Select an entity to see its connections and impact.')).toBe(false);
    expect(selectedCard(rex).name).toBe('Rex');
    expect(has(selectedCard(rex).panel, 'Not linked to anything yet.')).toBe(true);
    expect(has(selectedCard(rex).panel, 'Nothing downstream — this is a leaf.')).toBe(true);
    expect(String(pick(entityList(rex), /^Rex/).props.className)).toContain('border-brand');
    expect(String(pick(entityList(rex), /^Emma/).props.className)).not.toContain('border-brand');

    await click(pick(entityList(rex), /^Emma/));

    const emma = screen();
    expect(selectedCard(emma).name).toBe('Emma');
    expect(selectedCard(emma).connections.map((node) => text(node))).toEqual(['plays Soccer']);
    expect(String(pick(entityList(emma), /^Emma/).props.className)).toContain('border-brand');
    expect(String(pick(entityList(emma), /^Rex/).props.className)).not.toContain('border-brand');
  });

  it('CONTROL-34F7C6F4C90C clicking a household hub selects that entity', async () => {
    seedGraph();
    const first = screen();
    const hubs = buttons(within(card(first, t('graph.householdHubs'))));
    // Most connected first; Rex has no links and is not a hub.
    expect(hubs.map((node) => text(node))).toEqual(['Soccer', 'Emma', 'Riverside Field', 'Coach Dana']);
    // Each hub says how many links it has, in the singular for one.
    expect(nodes(within(card(first, t('graph.householdHubs')))).filter((node) => node.type === 'li').map((node) => text(node)))
      .toEqual(['Soccer3 links', 'Emma1 link', 'Riverside Field1 link', 'Coach Dana1 link']);
    expect(has(card(first, t('graph.householdHubs')), 'The most connected things — where coordination concentrates.')).toBe(true);

    await click(pick(hubs, 'Coach Dana'));
    expect(selectedCard(screen()).name).toBe('Coach Dana');
    expect(selectedCard(screen()).connections.map((node) => text(node))).toEqual(['coaches Soccer']);

    await click(pick(buttons(within(card(screen(), t('graph.householdHubs')))), 'Soccer'));
    expect(selectedCard(screen()).name).toBe('Soccer');
  });

  // ── path finder ───────────────────────────────────────────────────────────

  it('CONTROL-A5C7B94A2912 the "Relationship from entity" select offers every entity and picks where the traced path starts', () => {
    seedGraph();
    const first = screen();
    const from = byName(first, 'Relationship from entity', 'select');
    expect(from.props.value).toBe('');
    expect(optionValues(from)).toEqual(['', 'e-1', 'e-2', 'e-3', 'e-4', 'e-5']);
    change(byName(first, 'Relationship to entity', 'select'), 'e-3');

    change(from, 'e-1');
    const fromEmma = screen();
    expect(byName(fromEmma, 'Relationship from entity', 'select').props.value).toBe('e-1');
    expect(has(fromEmma, 'Emma —plays→ Soccer —at→ Riverside Field')).toBe(true);

    change(byName(fromEmma, 'Relationship from entity', 'select'), 'e-4');
    const fromDana = screen();
    expect(byName(fromDana, 'Relationship from entity', 'select').props.value).toBe('e-4');
    expect(has(fromDana, 'Coach Dana —coaches→ Soccer —at→ Riverside Field')).toBe(true);
    expect(has(fromDana, 'Emma —plays→')).toBe(false);

    // Tracing against the links shows each arrow the way its link really goes.
    change(byName(fromDana, 'Relationship from entity', 'select'), 'e-3');
    change(byName(screen(), 'Relationship to entity', 'select'), 'e-1');
    expect(has(screen(), 'Riverside Field ←at— Soccer ←plays— Emma')).toBe(true);
  });

  it('CONTROL-913BCA7CB2E8 the "Relationship to entity" select offers every entity and picks where the traced path ends, saying so when there is no path', () => {
    seedGraph();
    const first = screen();
    const to = byName(first, 'Relationship to entity', 'select');
    expect(to.props.value).toBe('');
    expect(optionValues(to)).toEqual(['', 'e-1', 'e-2', 'e-3', 'e-4', 'e-5']);
    change(byName(first, 'Relationship from entity', 'select'), 'e-1');
    // Nothing is traced until both ends are picked.
    expect(has(screen(), 'Emma —')).toBe(false);
    expect(has(screen(), 'No relationship path found')).toBe(false);

    change(to, 'e-2');
    const toSoccer = screen();
    expect(byName(toSoccer, 'Relationship to entity', 'select').props.value).toBe('e-2');
    expect(has(toSoccer, 'Emma —plays→ Soccer')).toBe(true);
    expect(has(toSoccer, 'Riverside Field —')).toBe(false);
    expect(has(toSoccer, '—at→')).toBe(false);

    change(byName(toSoccer, 'Relationship to entity', 'select'), 'e-5');
    const toRex = screen();
    expect(byName(toRex, 'Relationship to entity', 'select').props.value).toBe('e-5');
    expect(has(toRex, 'No relationship path found — try linking them.')).toBe(true);
    expect(has(toRex, 'Emma —plays→')).toBe(false);
  });

  // ── selected entity card ──────────────────────────────────────────────────

  it('CONTROL-85859FBA2A18 clicking a directly connected entity moves the selection to it, in either direction of the link', async () => {
    seedGraph();
    await click(pick(entityList(screen()), /^Soccer/));
    const soccer = selectedCard(screen());
    expect(soccer.name).toBe('Soccer');
    // Outgoing links first, then incoming ones marked with an arrow.
    expect(soccer.connections.map((node) => text(node))).toEqual(['at Riverside Field', '←plays Emma', '←coaches Coach Dana']);

    await click(pick(soccer.connections, 'at Riverside Field'));
    const fieldCard = selectedCard(screen());
    expect(fieldCard.name).toBe('Riverside Field');
    expect(fieldCard.connections.map((node) => text(node))).toEqual(['←at Soccer']);

    await click(pick(fieldCard.connections, '←at Soccer'));
    await click(pick(selectedCard(screen()).connections, '←coaches Coach Dana'));
    expect(selectedCard(screen()).name).toBe('Coach Dana');
  });

  it('CONTROL-D38330D1B479 the ripple list shows how strongly a change reaches each downstream entity, and clicking one selects it', async () => {
    seedGraph();
    await click(pick(entityList(screen()), /^Emma/));
    const emma = selectedCard(screen());
    expect(emma.ripples.map((node) => text(node))).toEqual(['Soccer', 'Riverside Field']);
    const rows = nodes(within(emma.panel)).filter((node) => node.type === 'li').map((node) => text(node));
    // 0.9 to Soccer, then 0.9 × 0.5 on to the field.
    expect(rows).toEqual(['Soccer90%', 'Riverside Field45%']);

    await click(pick(emma.ripples, 'Riverside Field'));
    const fieldCard = selectedCard(screen());
    expect(fieldCard.name).toBe('Riverside Field');
    expect(fieldCard.ripples).toHaveLength(0);
    expect(has(fieldCard.panel, 'Nothing downstream — this is a leaf.')).toBe(true);

    await click(pick(entityList(screen()), /^Coach Dana/));
    await click(pick(selectedCard(screen()).ripples, 'Soccer'));
    expect(selectedCard(screen()).name).toBe('Soccer');
    expect(selectedCard(screen()).ripples.map((node) => text(node))).toEqual(['Riverside Field']);
  });

  // ── add entity dialog ─────────────────────────────────────────────────────

  it('CONTROL-41B72872318C a saved entity is read back onto the screen before the dialog closes and the toast names it', async () => {
    seedGraph();
    const tree = await openEntityDialog();
    change(field(tree, t('graph.name')), 'Grandma Ruth');
    expect(has(screen(), 'Entities (5)')).toBe(true);

    await submitForm(screen());

    expect(h.refreshes).toEqual(['graph_entities', 'graph_edges']);
    const after = screen();
    expect(dialogTitles(after)).toEqual([]);
    expect(has(after, 'Entities (6)')).toBe(true);
    expect(text(pick(entityList(after), /^Grandma Ruth/))).toBe('Grandma Ruthperson');
    expect(h.toasts.success).toEqual([t('modules.addedNamed', { name: 'Grandma Ruth' })]);
    expect(h.toasts.success[0]).toBe('Added Grandma Ruth');
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-41B72872318C an entity that was saved but could not be read back closes the dialog and says the screen is behind, with no success claim', async () => {
    seedGraph();
    const tree = await openEntityDialog();
    change(field(tree, t('graph.name')), 'Grandma Ruth');
    h.fault = (table, calls) => (table === 'graph_edges' && calls.includes('select') ? fail : null);

    await submitForm(screen());

    expect(db.table('graph_entities').map((row) => row.name)).toContain('Grandma Ruth');
    expect(h.toasts.error).toEqual(['Saved, but this screen could not load the new version. Refresh the page to see it.']);
    expect(h.toasts.success).toEqual([]);
    expect(dialogTitles(screen())).toEqual([]);
  });

  it('CONTROL-071EE843A270 the "Add entity" dialog closes through the modal\'s own close (X / Escape) without saving', async () => {
    seedGraph();
    const tree = await openEntityDialog();
    const [dialog] = dialogs(tree);
    expect(dialog.props['aria-label']).toBe('Add entity');
    change(field(tree, t('graph.name')), 'Never saved');

    (dialog.props.onClose as () => void)();

    expect(dialogTitles(screen())).toEqual([]);
    expect(inserts('graph_entities')).toHaveLength(0);
    expect(db.table('graph_entities')).toHaveLength(5);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-37A611DDC902 submitting the "Add entity" form saves the trimmed name and chosen kind for this family and user', async () => {
    seedGraph();
    const tree = await openEntityDialog();
    change(field(tree, t('graph.name')), '  Grandma\'s house  ');
    change(field(screen(), t('graph.kind')), 'place');

    await submitForm(screen());

    expect(inserts('graph_entities')).toHaveLength(1);
    const saved = db.table('graph_entities').filter((row) => !['e-1', 'e-2', 'e-3', 'e-4', 'e-5'].includes(String(row.id)));
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ family_id: h.app.familyId, name: 'Grandma\'s house', kind: 'place', created_by: 'user-1' });
    expect(text(pick(entityList(screen()), /^Grandma's house/))).toBe('Grandma\'s houseplace');
  });

  it('CONTROL-37A611DDC902 a database refusal keeps the "Add entity" dialog open with what was typed, shows the described error and re-enables Add', async () => {
    seedGraph();
    const tree = await openEntityDialog();
    change(field(tree, t('graph.name')), 'Grandma Ruth');
    h.fault = (table, calls) => (table === 'graph_entities' && calls.includes('insert') ? fail : null);

    await submitForm(screen());

    expect(h.toasts.error).toEqual([failed]);
    expect(h.toasts.success).toEqual([]);
    expect(h.refreshes).toEqual([]);
    const after = screen();
    expect(dialogTitles(after)).toEqual(['Add entity']);
    expect(field(after, t('graph.name')).props.value).toBe('Grandma Ruth');
    expect(byName(after, 'Add', 'button').props.disabled).toBe(false);
    expect(db.table('graph_entities')).toHaveLength(5);
  });

  it('CONTROL-80609A3DBEDE the Name field takes what is typed, and a blank name is refused with "Name is required" and no write', async () => {
    seedGraph();
    const tree = await openEntityDialog();
    const name = field(tree, 'Name');
    expect(name.type).toBe('input');
    expect(name.props.value).toBe('');
    expect(name.props.placeholder).toBe('Emma, Soccer, Grandma\'s house…');
    expect(name.props.autoFocus).toBe(true);

    change(name, '   ');
    expect(field(screen(), 'Name').props.value).toBe('   ');
    await submitForm(screen());

    expect(h.toasts.error).toEqual(['Name is required']);
    expect(inserts('graph_entities')).toHaveLength(0);
    expect(dialogTitles(screen())).toEqual(['Add entity']);

    change(field(screen(), 'Name'), 'Piano lessons');
    expect(field(screen(), 'Name').props.value).toBe('Piano lessons');
    await submitForm(screen());

    expect(db.table('graph_entities').map((row) => row.name)).toContain('Piano lessons');
    expect(has(screen(), 'Piano lessons')).toBe(true);
  });

  it('CONTROL-EB8F79B0E874 the Kind select offers the nine kinds the table accepts, starts on person and saves the one picked', async () => {
    seedGraph();
    const tree = await openEntityDialog();
    const kind = field(tree, 'Kind');
    expect(kind.type).toBe('select');
    expect(kind.props.value).toBe('person');
    expect(optionValues(kind)).toEqual(['person', 'activity', 'place', 'org', 'event', 'item', 'pet', 'topic', 'other']);

    change(kind, 'topic');
    expect(field(screen(), 'Kind').props.value).toBe('topic');
    change(field(screen(), 'Name'), 'Allergies');
    await submitForm(screen());

    expect(db.table('graph_entities').find((row) => row.name === 'Allergies')).toMatchObject({ kind: 'topic' });
    expect(text(pick(entityList(screen()), /^Allergies/))).toBe('Allergiestopic');
  });

  it('CONTROL-C3DA66AB33AE Cancel in the "Add entity" dialog closes it without saving', async () => {
    seedGraph();
    const tree = await openEntityDialog();
    change(field(tree, 'Name'), 'Never saved');
    const cancel = byName(within(form(screen())), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialogTitles(screen())).toEqual([]);
    expect(inserts('graph_entities')).toHaveLength(0);
    expect(has(screen(), 'Never saved')).toBe(false);
  });

  it('CONTROL-24322D1C91C4 Add is the entity form\'s submit button, and reads "Adding…" and is disabled while the save and its read-back run', async () => {
    seedGraph();
    const tree = await openEntityDialog();
    change(field(tree, 'Name'), 'Grandma Ruth');
    const open = screen();
    const add = byName(within(form(open)), 'Add', 'button');
    expect(add.props.type).toBe('submit');
    expect(add.props.disabled).toBe(false);

    const running = start(form(open).props.onSubmit);
    const pending = screen();
    expect(allByName(within(form(pending)), 'Add', 'button')).toHaveLength(0);
    const adding = byName(within(form(pending)), 'Adding…', 'button');
    expect(adding.props.type).toBe('submit');
    expect(adding.props.disabled).toBe(true);
    // Cancel stays live while the save is in flight.
    expect(byName(within(form(pending)), 'Cancel', 'button').props.disabled).toBeFalsy();

    await running;
    await settle();

    expect(dialogTitles(screen())).toEqual([]);
    expect(has(screen(), 'Grandma Ruth')).toBe(true);
  });

  // ── link dialog ───────────────────────────────────────────────────────────

  it('CONTROL-1001FA0B2281 a saved link is read back onto the screen before the dialog closes and the toast says "Linked"', async () => {
    seedGraph();
    await openLinkDialog();
    const filled = fillLink({ from: 'e-5', relationship: 'guards', to: 'e-1', strength: '0.3' });

    await submitForm(filled);

    expect(h.refreshes).toEqual(['graph_entities', 'graph_edges']);
    const after = screen();
    expect(dialogTitles(after)).toEqual([]);
    expect(h.toasts.success).toEqual(['Linked']);
    expect(h.toasts.error).toEqual([]);
    // Rex was linked to nothing; now it is a hub and its card shows the link.
    expect(buttons(within(card(after, t('graph.householdHubs')))).map((node) => text(node))).toContain('Rex');
    await click(pick(entityList(after), /^Rex/));
    expect(selectedCard(screen()).connections.map((node) => text(node))).toEqual(['guards Emma']);
    expect(nodes(within(selectedCard(screen()).panel)).filter((node) => node.type === 'li').map((node) => text(node))[0]).toBe('Emma30%');
  });

  it('CONTROL-1001FA0B2281 a link that was saved but could not be read back closes the dialog and says the screen is behind, with no success claim', async () => {
    seedGraph();
    await openLinkDialog();
    const filled = fillLink({ from: 'e-5', relationship: 'guards', to: 'e-1' });
    h.fault = (table, calls) => (table === 'graph_edges' && calls.includes('select') ? fail : null);

    await submitForm(filled);

    expect(db.table('graph_edges').map((row) => row.relation)).toContain('guards');
    expect(h.toasts.error).toEqual(['Saved, but this screen could not load the new version. Refresh the page to see it.']);
    expect(h.toasts.success).toEqual([]);
    expect(dialogTitles(screen())).toEqual([]);
  });

  it('CONTROL-D83578FCF2E2 the "Link two entities" dialog closes through the modal\'s own close (X / Escape) without saving', async () => {
    seedGraph();
    const tree = await openLinkDialog();
    const [dialog] = dialogs(tree);
    expect(dialog.props['aria-label']).toBe('Link two entities');
    fillLink({ from: 'e-5', relationship: 'guards', to: 'e-1' });

    (dialog.props.onClose as () => void)();

    expect(dialogTitles(screen())).toEqual([]);
    expect(inserts('graph_edges')).toHaveLength(0);
    expect(db.table('graph_edges')).toHaveLength(3);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-D08DE5FAC586 submitting the link form saves source, target, trimmed relationship and strength for this family and user', async () => {
    seedGraph();
    await openLinkDialog();
    const filled = fillLink({ from: 'e-4', relationship: '  drives  ', to: 'e-3', strength: '0.4' });

    await submitForm(filled);

    expect(inserts('graph_edges')).toHaveLength(1);
    const saved = db.table('graph_edges').filter((row) => !['g-1', 'g-2', 'g-3'].includes(String(row.id)));
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      family_id: h.app.familyId, source_id: 'e-4', target_id: 'e-3', relation: 'drives', weight: 0.4, created_by: 'user-1',
    });
    await click(pick(entityList(screen()), /^Coach Dana/));
    // Both go out from Coach Dana; their order follows the new row's generated id.
    expect(selectedCard(screen()).connections.map((node) => text(node)).sort()).toEqual(['coaches Soccer', 'drives Riverside Field']);
  });

  it('CONTROL-D08DE5FAC586 the link form refuses a missing end, a link from an entity to itself and a blank relationship, each with its reason and no write', async () => {
    seedGraph();
    await openLinkDialog();

    await submitForm(fillLink({ from: 'e-5', relationship: 'guards' }));
    expect(h.toasts.error).toEqual(['Pick both ends']);

    await submitForm(fillLink({ to: 'e-5' }));
    expect(h.toasts.error).toEqual(['Pick both ends', 'An entity can’t link to itself']);

    await submitForm(fillLink({ to: 'e-1', relationship: '   ' }));
    expect(h.toasts.error).toEqual(['Pick both ends', 'An entity can’t link to itself', 'Describe the relationship']);

    expect(inserts('graph_edges')).toHaveLength(0);
    expect(db.table('graph_edges')).toHaveLength(3);
    expect(dialogTitles(screen())).toEqual(['Link two entities']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-D08DE5FAC586 a database refusal keeps the link dialog open with what was picked, shows the described error and re-enables Link', async () => {
    seedGraph();
    await openLinkDialog();
    const filled = fillLink({ from: 'e-5', relationship: 'guards', to: 'e-1' });
    h.fault = (table, calls) => (table === 'graph_edges' && calls.includes('insert') ? fail : null);

    await submitForm(filled);

    expect(h.toasts.error).toEqual([failed]);
    expect(h.toasts.success).toEqual([]);
    expect(h.refreshes).toEqual([]);
    const after = screen();
    expect(dialogTitles(after)).toEqual(['Link two entities']);
    expect(field(after, 'From').props.value).toBe('e-5');
    expect(field(after, 'Relationship').props.value).toBe('guards');
    expect(byName(within(form(after)), 'Link', 'button').props.disabled).toBe(false);
    expect(db.table('graph_edges')).toHaveLength(3);
  });

  it('CONTROL-948FAB4BEF8C the From select offers every entity after a blank choice, and the one picked is saved as the link\'s source', async () => {
    seedGraph();
    const tree = await openLinkDialog();
    const from = field(tree, 'From');
    expect(from.type).toBe('select');
    expect(from.props.value).toBe('');
    expect(optionValues(from)).toEqual(['', 'e-1', 'e-2', 'e-3', 'e-4', 'e-5']);
    expect(nodes(within(from)).filter((node) => node.type === 'option').map((node) => text(node))).toEqual(['Choose…', 'Emma', 'Soccer', 'Riverside Field', 'Coach Dana', 'Rex']);

    change(from, 'e-3');
    expect(field(screen(), 'From').props.value).toBe('e-3');
    await submitForm(fillLink({ relationship: 'hosts', to: 'e-5' }));

    expect(db.table('graph_edges').find((row) => row.relation === 'hosts')).toMatchObject({ source_id: 'e-3', target_id: 'e-5' });
    await click(pick(entityList(screen()), /^Riverside Field/));
    expect(selectedCard(screen()).connections.map((node) => text(node))).toEqual(['hosts Rex', '←at Soccer']);
  });

  it('CONTROL-FC79FD1B200D the Relationship field takes what is typed and names the saved link', async () => {
    seedGraph();
    const tree = await openLinkDialog();
    const relationship = field(tree, 'Relationship');
    expect(relationship.type).toBe('input');
    expect(relationship.props.value).toBe('');
    expect(relationship.props.placeholder).toBe('plays, at, coached_by, needs, affects…');

    change(relationship, 'walks_with');
    expect(field(screen(), 'Relationship').props.value).toBe('walks_with');
    await submitForm(fillLink({ from: 'e-1', to: 'e-5' }));

    expect(db.table('graph_edges').find((row) => row.source_id === 'e-1' && row.target_id === 'e-5')).toMatchObject({ relation: 'walks_with' });
    await click(pick(entityList(screen()), /^Rex/));
    expect(selectedCard(screen()).connections.map((node) => text(node))).toEqual(['←walks_with Emma']);
  });

  it('CONTROL-2DC00A9C62CD the To select offers every entity after a blank choice, and the one picked is saved as the link\'s target', async () => {
    seedGraph();
    const tree = await openLinkDialog();
    const to = field(tree, 'To');
    expect(to.type).toBe('select');
    expect(to.props.value).toBe('');
    expect(optionValues(to)).toEqual(['', 'e-1', 'e-2', 'e-3', 'e-4', 'e-5']);

    change(to, 'e-4');
    expect(field(screen(), 'To').props.value).toBe('e-4');
    await submitForm(fillLink({ from: 'e-5', relationship: 'likes' }));

    expect(db.table('graph_edges').find((row) => row.relation === 'likes')).toMatchObject({ source_id: 'e-5', target_id: 'e-4' });
    await click(pick(entityList(screen()), /^Coach Dana/));
    expect(selectedCard(screen()).connections.map((node) => text(node))).toEqual(['coaches Soccer', '←likes Rex']);
  });

  it('CONTROL-23E65A6D3AC7 the Strength field is a 0–1 number starting at 0.8; the typed strength is saved, and one above the range is held to 1', async () => {
    seedGraph();
    const tree = await openLinkDialog();
    const strength = field(tree, 'Strength (0–1) — how strongly a change propagates');
    expect(strength.type).toBe('input');
    expect(strength.props).toMatchObject({ type: 'number', min: '0', max: '1', step: '0.1', value: '0.8' });

    change(strength, '0.25');
    expect(field(screen(), 'Strength (0–1) — how strongly a change propagates').props.value).toBe('0.25');
    await submitForm(fillLink({ from: 'e-5', relationship: 'guards', to: 'e-1' }));

    expect(db.table('graph_edges').find((row) => row.relation === 'guards')).toMatchObject({ weight: 0.25 });
    await click(pick(entityList(screen()), /^Rex/));
    expect(nodes(within(selectedCard(screen()).panel)).filter((node) => node.type === 'li').map((node) => text(node))[0]).toBe('Emma25%');

    await openLinkDialog();
    await submitForm(fillLink({ from: 'e-5', relationship: 'adores', to: 'e-4', strength: '7' }));

    expect(db.table('graph_edges').find((row) => row.relation === 'adores')).toMatchObject({ weight: 1 });
  });

  it('CONTROL-23E65A6D3AC7 a strength of 0 is saved as 0, so the link ripples nothing on; a field left empty falls back to 0.8', async () => {
    seedGraph();
    await openLinkDialog();
    const zero = fillLink({ from: 'e-5', relationship: 'ignores', to: 'e-1', strength: '0' });
    expect(field(zero, 'Strength (0–1) — how strongly a change propagates').props.value).toBe('0');

    await submitForm(zero);

    expect(db.table('graph_edges').find((row) => row.relation === 'ignores')).toMatchObject({ weight: 0 });
    await click(pick(entityList(screen()), /^Rex/));
    const rex = selectedCard(screen());
    expect(rex.connections.map((node) => text(node))).toEqual(['ignores Emma']);
    expect(rex.ripples).toHaveLength(0);
    expect(has(rex.panel, 'Nothing downstream — this is a leaf.')).toBe(true);

    await openLinkDialog();
    await submitForm(fillLink({ from: 'e-4', relationship: 'feeds', to: 'e-5', strength: '' }));

    expect(db.table('graph_edges').find((row) => row.relation === 'feeds')).toMatchObject({ weight: 0.8 });
  });

  it('CONTROL-A8EC2365A6A5 Cancel in the link dialog closes it without saving', async () => {
    seedGraph();
    await openLinkDialog();
    const filled = fillLink({ from: 'e-5', relationship: 'guards', to: 'e-1' });
    const cancel = byName(within(form(filled)), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialogTitles(screen())).toEqual([]);
    expect(inserts('graph_edges')).toHaveLength(0);
    expect(db.table('graph_edges')).toHaveLength(3);
  });

  it('CONTROL-E037234E0F52 Link is the link form\'s submit button, and reads "Linking…" and is disabled while the save and its read-back run', async () => {
    seedGraph();
    await openLinkDialog();
    const filled = fillLink({ from: 'e-5', relationship: 'guards', to: 'e-1' });
    const link = byName(within(form(filled)), 'Link', 'button');
    expect(link.props.type).toBe('submit');
    expect(link.props.disabled).toBe(false);

    const running = start(form(filled).props.onSubmit);
    const pending = screen();
    expect(allByName(within(form(pending)), 'Link', 'button')).toHaveLength(0);
    const linking = byName(within(form(pending)), 'Linking…', 'button');
    expect(linking.props.type).toBe('submit');
    expect(linking.props.disabled).toBe(true);
    expect(byName(within(form(pending)), 'Cancel', 'button').props.disabled).toBeFalsy();

    await running;
    await settle();

    expect(dialogTitles(screen())).toEqual([]);
    expect(h.toasts.success).toEqual(['Linked']);
  });
});
