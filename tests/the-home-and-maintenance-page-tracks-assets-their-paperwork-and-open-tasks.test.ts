// components/modules/home-module.tsx — Home & Maintenance. A family keeps its
// appliances (home_assets), each one's manuals and warranty files (documents +
// the private `documents` bucket), a warranty date, and the open maintenance
// tasks (maintenance_tasks). Every control on the page and in its three
// dialogs is driven here the way a user would: click, type, pick, choose a
// file, submit; the outcome is read back from the database, the bucket, the
// screen and the toasts.
//
// The REAL HomeModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client (database and storage), app context, toast, confirm, the
// locale provider, next/link, the browser `window`, and the UI primitives
// (plain host elements).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The shared Badge stub, keeping the tone so a test can read which one a badge was given.
vi.mock('@/components/ui/badge', async () => {
  const { createElement: el } = await import('react');
  return { Badge: ({ tone, children }: { tone?: string; children?: ReactNode }) => el('span', { 'data-tone': tone }, children) };
});
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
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

const { HomeModule } = await import('@/components/modules/home-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const NOW = '2026-10-10T15:00:00.000Z';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError({ ...fail, details: null, hint: null });
const NOT_SAVED = "That change wasn't saved — you may not have permission. Refresh and try again.";

const ASSET_DEFAULTS = { family_id: FAMILY, created_by: 'user-1', category: null, brand: null, model: null, location: null, warranty_until: null };
const TASK_DEFAULTS = { family_id: FAMILY, created_by: 'user-1', description: null, priority: 'medium', status: 'todo', recurrence: 'none', interval_days: null, asset_id: null, due_at: null, completed_at: null };
const DOC_DEFAULTS = { family_id: FAMILY, created_by: 'user-1', asset_id: null, category: null, mime_type: null, size_bytes: null, expires_at: null, is_secure: false };

const FRIDGE = { id: 'asset-fridge', name: 'Fridge', brand: 'Bosch', model: 'KGN39' };
const WASHER = { id: 'asset-washer', name: 'Washer' };
const FRIDGE_MANUAL_PATH = `${FAMILY}/manuals/asset-fridge/1790000000000-fridge-manual.pdf`;
const FRIDGE_WARRANTY_PATH = `${FAMILY}/warranties/asset-fridge/1790000000001-fridge-card.pdf`;
const WASHER_WARRANTY_PATH = `${FAMILY}/warranties/asset-washer/1790000000002-washer-card.pdf`;
const FRIDGE_MANUAL = { id: 'doc-fridge-manual', asset_id: 'asset-fridge', title: 'fridge-manual.pdf', category: 'manual', storage_path: FRIDGE_MANUAL_PATH, size_bytes: 2048, created_at: '2026-09-01T12:00:00Z' };
const FRIDGE_WARRANTY = { id: 'doc-fridge-card', asset_id: 'asset-fridge', title: 'fridge-card.pdf', category: 'warranty', storage_path: FRIDGE_WARRANTY_PATH, expires_at: '2027-06-01', created_at: '2026-09-02T12:00:00Z' };
const WASHER_WARRANTY = { id: 'doc-washer-card', asset_id: 'asset-washer', title: 'washer-card.pdf', category: 'warranty', storage_path: WASHER_WARRANTY_PATH, expires_at: '2028-01-15', created_at: '2026-09-03T12:00:00Z' };

type Tab = { opener: unknown; closed: boolean; location: { href: string }; close: ReturnType<typeof vi.fn> };
let db: ReturnType<typeof createInMemorySupabase>;
let tab: Tab;
let opened: ReturnType<typeof vi.fn>;
let location: { search: string; assign: ReturnType<typeof vi.fn> };
const bucket = () => h.storage.objects.get('documents') ?? new Set<string>();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { home_assets: ASSET_DEFAULTS, maintenance_tasks: TASK_DEFAULTS, documents: DOC_DEFAULTS } });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.storage = { objects: new Map(), refused: new Set() };
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  Object.assign(h.app, { role: 'parent', family: { id: FAMILY, name: 'Fixture family', timezone: 'UTC' } });
  tab = { opener: {}, closed: false, location: { href: 'about:blank' }, close: vi.fn() };
  opened = vi.fn(() => tab);
  location = { search: '', assign: vi.fn() };
  vi.stubGlobal('window', { open: opened, location });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(HomeModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const row = (table: string, id: string) => db.table(table).find((item) => item.id === id);
const mutations = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const labels = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'label').map((node) => (node.props.children as unknown[])[0]);
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);

/**
 * The list item (or asset card) that shows `name`, so a control is taken from
 * the right row. Rows are the keyed elements (the harness writes an absent key
 * as the string 'null').
 */
function rowOf(tree: ReactNode, name: string, type: 'li' | 'div'): Node {
  const found = nodes(tree).filter((node) => node.type === type && node.key != null && node.key !== 'null'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'p' && text(child) === name));
  if (found.length !== 1) throw new Error(`${found.length} rows show ${name}`);
  return found[0];
}
/** The three cards of the page, in order: warranties, tasks, assets. */
function section(tree: ReactNode, heading: string): Node {
  const card = nodes(tree).find((node) => node.type === 'div'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'h2' && text(child).trim() === heading)
    && String(node.props.className ?? '').includes('glass-card'));
  if (!card) throw new Error(`no section ${heading}`);
  return card;
}
const warranties = (tree: ReactNode) => section(tree, 'All warranties');
const tasksCard = (tree: ReactNode) => section(tree, 'Maintenance tasks');
const assetsCard = (tree: ReactNode) => section(tree, 'Home assets');

async function open(tree: ReactNode, control: Node): Promise<ReactNode> {
  expect(nodes(tree)).toContain(control);
  await click(control);
  return screen();
}
async function openFrom(name: string): Promise<ReactNode> {
  const tree = screen();
  return open(tree, byName(tree, name, 'button'));
}
const openAssetForm = () => openFrom('Add asset');
const openTaskForm = () => openFrom('Add task');
/** Open the files dialog of one asset from its card. */
async function openFiles(name: string): Promise<ReactNode> {
  const tree = screen();
  return open(tree, byName(rowOf(assetsCard(tree), name, 'div'), 'Manuals and warranty', 'button'));
}
const submitButton = (tree: ReactNode) => nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
const fileInput = (tree: ReactNode) => {
  const inputs = nodes(tree).filter((node) => node.type === 'input' && node.props.type === 'file');
  expect(inputs).toHaveLength(1);
  return inputs[0];
};
const pdf = (name: string, size = 1234) => ({ name, size, type: 'application/pdf' });
/** Choose a file the way the picker does: the input's change event carries it. */
async function choose(tree: ReactNode, files: unknown[]): Promise<void> {
  const target = { value: 'C:\\fakepath\\chosen', files };
  await (fileInput(tree).props.onChange as (event: unknown) => unknown)({ target });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(target.value).toBe('');
}

function seedHousehold() {
  db.seed('home_assets', [FRIDGE, WASHER]);
  db.seed('documents', [FRIDGE_MANUAL, FRIDGE_WARRANTY, WASHER_WARRANTY]);
  h.storage.objects.set('documents', new Set([FRIDGE_MANUAL_PATH, FRIDGE_WARRANTY_PATH, WASHER_WARRANTY_PATH]));
}

describe('the home and maintenance page', () => {
  describe('a list that could not be read', () => {
    async function retries(table: string, shownAfter: string) {
      seedHousehold();
      db.seed('maintenance_tasks', [{ id: 'task-1', title: 'Replace filter' }]);
      h.readErrors = { [table]: `${table} read failed` };
      const broken = screen();
      const alerts = nodes(broken).filter((node) => node.props.role === 'alert');
      expect(alerts).toHaveLength(1);
      expect(text(alerts[0])).toContain(`${table} read failed`);
      expect(has(broken, 'Home & Maintenance')).toBe(false);

      await click(byName(alerts[0], 'Try again', 'button'));

      expect(h.refreshes).toEqual([table]);
      const healed = screen();
      expect(nodes(healed).filter((node) => node.props.role === 'alert')).toHaveLength(0);
      expect(has(healed, 'Home & Maintenance')).toBe(true);
      expect(has(healed, shownAfter)).toBe(true);
    }

    it('CONTROL-B724B756E80F a failed assets read shows its error with a retry that re-reads the assets', async () => {
      await retries('home_assets', 'Fridge');
    });

    it('CONTROL-60C96325CA76 a failed tasks read shows its error with a retry that re-reads the tasks', async () => {
      await retries('maintenance_tasks', 'Replace filter');
    });

    it('CONTROL-512B4A065840 a failed documents read shows its error with a retry that re-reads the documents', async () => {
      await retries('documents', 'Warranty files · 1');
    });
  });

  describe('the header', () => {
    it('CONTROL-65025B1EF2D1 the Add asset button opens the add-asset dialog, and only a manager is offered it', async () => {
      const tree = screen();
      const button = byName(tree, 'Add asset', 'button');
      expect(dialogs(tree)).toHaveLength(0);
      expect(dialogTitles(await open(tree, button))).toEqual(['Add home asset']);

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'teen' });
      expect(allByName(screen(), 'Add asset')).toHaveLength(0);
    });

    it('CONTROL-A8F093B485E4 the Add task button opens the add-task dialog, and only a manager is offered it', async () => {
      const tree = screen();
      const button = byName(tree, 'Add task', 'button');
      expect(dialogTitles(await open(tree, button))).toEqual(['Add maintenance task']);

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'teen' });
      expect(allByName(screen(), 'Add task')).toHaveLength(0);
    });
  });

  describe('the warranties list', () => {
    it('CONTROL-CEDE5C31491C a warranty row\'s View file button opens that warranty file in a new tab, and reports a file that cannot be opened', async () => {
      seedHousehold();
      const tree = screen();
      // The manual is not a warranty: each row offers its one warranty file.
      const fridge = byName(rowOf(warranties(tree), 'Fridge', 'li'), 'View file', 'button');
      const washer = byName(rowOf(warranties(tree), 'Washer', 'li'), 'View file', 'button');
      expect(fridge.props.title).toBe('fridge-card.pdf');
      expect(washer.props.title).toBe('washer-card.pdf');

      await click(washer);
      // The tab is opened inside the tap, then pointed at the signed link.
      expect(opened).toHaveBeenCalledTimes(1);
      expect(opened).toHaveBeenCalledWith('about:blank', '_blank');
      expect(tab.opener).toBeNull();
      expect(tab.location.href).toBe(`https://signed.invalid/documents/${WASHER_WARRANTY_PATH}`);
      expect(tab.close).not.toHaveBeenCalled();
      expect(h.toasts.error).toEqual([]);

      await click(fridge);
      expect(tab.location.href).toBe(`https://signed.invalid/documents/${FRIDGE_WARRANTY_PATH}`);

      // The object is gone from the bucket: the blank tab is closed and the failure is said.
      bucket().delete(WASHER_WARRANTY_PATH);
      await click(washer);
      expect(tab.close).toHaveBeenCalledTimes(1);
      expect(tab.location.href).toBe(`https://signed.invalid/documents/${FRIDGE_WARRANTY_PATH}`);
      expect(h.toasts.error).toHaveLength(1);
      expect(h.toasts.error[0]).not.toBe('');
    });

    it('CONTROL-A1A382776C4D a warranty row\'s Manage button opens the files dialog of that asset', async () => {
      seedHousehold();
      const tree = screen();
      const washer = await open(tree, byName(rowOf(warranties(tree), 'Washer', 'li'), 'Manage', 'button'));
      expect(dialogTitles(washer)).toEqual(['Files and manuals — Washer']);
      expect(has(dialogs(washer)[0], 'washer-card.pdf')).toBe(true);
      expect(has(dialogs(washer)[0], 'fridge-card.pdf')).toBe(false);

      resetHookSlots(h.hooks);
      const again = screen();
      const fridge = await open(again, byName(rowOf(warranties(again), 'Fridge', 'li'), 'Manage', 'button'));
      expect(dialogTitles(fridge)).toEqual(['Files and manuals — Fridge']);
    });
  });

  describe('the maintenance tasks list', () => {
    it('CONTROL-0160A6A7D98E a task\'s Done button completes that task and takes it off the list, rolls a repeating one forward, and reports a change that was not saved', async () => {
      db.seed('maintenance_tasks', [
        { id: 'task-filter', title: 'Replace filter' },
        { id: 'task-gutters', title: 'Clean gutters', priority: 'high' },
        { id: 'task-smoke', title: 'Test smoke alarms', interval_days: 30 },
      ]);
      const tree = screen();
      expect(has(tasksCard(tree), '3 open')).toBe(true);

      await click(byName(rowOf(tasksCard(tree), 'Clean gutters', 'li'), 'Done', 'button'));
      expect(row('maintenance_tasks', 'task-gutters')).toMatchObject({ status: 'done', completed_at: NOW });
      expect(row('maintenance_tasks', 'task-filter')).toMatchObject({ status: 'todo', completed_at: null });
      expect(h.toasts.success).toEqual(['Task completed']);
      const after = screen();
      expect(has(tasksCard(after), 'Clean gutters')).toBe(false);
      expect(has(tasksCard(after), 'Replace filter')).toBe(true);
      expect(has(tasksCard(after), '2 open')).toBe(true);

      // Repeating work stays open, a full interval on.
      await click(byName(rowOf(tasksCard(after), 'Test smoke alarms', 'li'), 'Done', 'button'));
      expect(row('maintenance_tasks', 'task-smoke')).toMatchObject({ status: 'todo', completed_at: NOW, due_at: '2026-11-09T15:00:00.000Z' });
      expect(has(tasksCard(screen()), 'Test smoke alarms')).toBe(true);
      expect(h.toasts.success).toEqual(['Task completed', 'Task completed']);

      // A write the database refuses is reported, and the task stays listed.
      h.fault = (table, calls) => (table === 'maintenance_tasks' && calls.includes('update') ? fail : null);
      await click(byName(rowOf(tasksCard(screen()), 'Replace filter', 'li'), 'Done', 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(row('maintenance_tasks', 'task-filter')).toMatchObject({ status: 'todo', completed_at: null });
      expect(has(tasksCard(screen()), 'Replace filter')).toBe(true);
      h.fault = null;

      // Someone else rescheduled it meanwhile: the stale row is not overwritten, and not called done.
      Object.assign(row('maintenance_tasks', 'task-filter')!, { due_at: '2026-12-01T09:00:00.000Z' });
      await click(byName(rowOf(tasksCard(screen()), 'Replace filter', 'li'), 'Done', 'button'));
      expect(h.toasts.error).toEqual([failed, NOT_SAVED]);
      expect(row('maintenance_tasks', 'task-filter')).toMatchObject({ status: 'todo', completed_at: null });
      expect(h.toasts.success).toHaveLength(2);
    });
  });

  describe('an asset card', () => {
    it('CONTROL-882F4E199F67 an asset\'s Manuals and warranty button opens the files dialog of that asset', async () => {
      seedHousehold();
      const washer = await openFiles('Washer');
      expect(dialogTitles(washer)).toEqual(['Files and manuals — Washer']);
      expect(has(dialogs(washer)[0], 'washer-card.pdf')).toBe(true);
      expect(has(dialogs(washer)[0], 'fridge-manual.pdf')).toBe(false);

      resetHookSlots(h.hooks);
      const fridge = await openFiles('Fridge');
      expect(dialogTitles(fridge)).toEqual(['Files and manuals — Fridge']);
      expect(has(dialogs(fridge)[0], 'fridge-manual.pdf')).toBe(true);
    });

    it('CONTROL-D987E5C07A76 an asset\'s View details link goes to that asset\'s own page', () => {
      seedHousehold();
      const tree = screen();
      const fridge = byName(rowOf(assetsCard(tree), 'Fridge', 'div'), 'View details', 'a');
      const washer = byName(rowOf(assetsCard(tree), 'Washer', 'div'), 'View details', 'a');
      expect(fridge.props.href).toBe('/dashboard/home/assets/asset-fridge');
      expect(washer.props.href).toBe('/dashboard/home/assets/asset-washer');
    });

    it('CONTROL-1616A5479AA5 an asset\'s Remove button deletes the asset and its files after a confirm, leaves it on a decline, and reports a refusal', async () => {
      seedHousehold();
      const remove = (tree: ReactNode, name: string) => byName(rowOf(assetsCard(tree), name, 'div'), 'Remove', 'button');

      h.confirmAnswer = false;
      await click(remove(screen(), 'Fridge'));
      expect(db.table('home_assets').map((item) => item.id)).toEqual(['asset-fridge', 'asset-washer']);
      expect(mutations('home_assets')).toHaveLength(0);
      expect(mutations('documents')).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });

      // Refused by the database: said, and the asset is still on the page.
      h.confirmAnswer = true;
      h.fault = (table, calls) => (table === 'home_assets' && calls.includes('delete') ? fail : null);
      await click(remove(screen(), 'Washer'));
      expect(h.toasts.error).toEqual([failed]);
      expect(row('home_assets', 'asset-washer')).toBeTruthy();
      expect(has(assetsCard(screen()), 'Washer')).toBe(true);
      h.fault = null;
      db.seed('documents', [WASHER_WARRANTY]);
      bucket().add(WASHER_WARRANTY_PATH);

      await click(remove(screen(), 'Fridge'));
      expect(db.table('home_assets').map((item) => item.id)).toEqual(['asset-washer']);
      // Its manual and warranty card went with it: rows and objects.
      expect(db.table('documents').map((item) => item.id)).toEqual(['doc-washer-card']);
      expect([...bucket()]).toEqual([WASHER_WARRANTY_PATH]);
      expect(h.toasts.success).toEqual(['Asset removed']);
      const after = screen();
      expect(has(assetsCard(after), 'Fridge')).toBe(false);
      expect(has(assetsCard(after), 'Washer')).toBe(true);

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), 'Remove')).toHaveLength(0);
    });
  });

  describe('the dialogs the page opens', () => {
    it('CONTROL-6743956B0821 the add-asset dialog closes when dismissed, and on a saved asset closes and puts the asset on the page', async () => {
      const opened_ = await openAssetForm();
      await (dialogs(opened_)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('home_assets')).toEqual([]);

      const again = await openAssetForm();
      expect(field(again, 'Item name').props.name).toBe('name');
      await submit(form(again), { name: 'Dryer' });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(h.refreshes).toEqual(['home_assets']);
      expect(has(assetsCard(after), 'Dryer')).toBe(true);
    });

    it('CONTROL-B302167FB481 the add-task dialog is given the assets to link, closes when dismissed, and on a saved task closes and lists the task', async () => {
      seedHousehold();
      const opened_ = await openTaskForm();
      expect(options(field(opened_, 'Related asset'))).toEqual([['', 'None'], ['asset-fridge', 'Fridge'], ['asset-washer', 'Washer']]);
      await (dialogs(opened_)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('maintenance_tasks')).toEqual([]);

      const again = await openTaskForm();
      expect(field(again, 'Task').props.name).toBe('title');
      await submit(form(again), { title: 'Descale' });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(h.refreshes).toEqual(['maintenance_tasks']);
      expect(has(tasksCard(after), 'Descale')).toBe(true);
      expect(has(tasksCard(after), '1 open')).toBe(true);
    });

    it('CONTROL-CD969660B2F3 the files dialog shows only its own asset\'s files, re-reads assets and documents after a change, and opens from an ?asset= link', async () => {
      seedHousehold();
      const tree = await openFiles('Fridge');
      const dialog = dialogs(tree)[0];
      expect(has(dialog, 'fridge-manual.pdf')).toBe(true);
      expect(has(dialog, 'fridge-card.pdf')).toBe(true);
      expect(has(dialog, 'washer-card.pdf')).toBe(false);

      await click(byName(dialog, 'Save', 'button'));
      expect(h.refreshes).toEqual(['home_assets', 'documents']);

      await (dialogs(screen())[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      // The asset page links back with ?asset=<id>.
      resetHookSlots(h.hooks);
      location.search = '?asset=asset-washer';
      expect(dialogTitles(screen())).toEqual(['Files and manuals — Washer']);
    });
  });

  describe('the files dialog', () => {
    it('CONTROL-1A92E93E4B91 the dialog is titled with its asset\'s name and closing it takes it off the page', async () => {
      seedHousehold();
      const tree = await openFiles('Washer');
      expect(dialogs(tree)).toHaveLength(1);
      expect(dialogs(tree)[0].props['aria-label']).toBe('Files and manuals — Washer');
      await (dialogs(tree)[0].props.onClose as () => void)();
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Home & Maintenance')).toBe(true);
    });

    it('CONTROL-343D02558BDB the Warranty expires date shows the saved date, takes a typed one, and is read-only for a non-manager', async () => {
      db.seed('home_assets', [{ ...FRIDGE, warranty_until: '2027-03-04' }]);
      const tree = await openFiles('Fridge');
      const input = field(dialogs(tree)[0], 'Warranty expires');
      expect(input.props).toMatchObject({ type: 'date', value: '2027-03-04', disabled: false });

      change(input, '2029-12-31');
      expect(field(dialogs(screen())[0], 'Warranty expires').props.value).toBe('2029-12-31');
      // Typing saves nothing until Save.
      expect(row('home_assets', 'asset-fridge')!.warranty_until).toBe('2027-03-04');

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'teen' });
      const readOnly = dialogs(await openFiles('Fridge'))[0];
      expect(field(readOnly, 'Warranty expires').props).toMatchObject({ value: '2027-03-04', disabled: true });
      expect(allByName(readOnly, 'Save')).toHaveLength(0);
    });

    it('CONTROL-42AA8181951A the Save button saves the typed warranty date, shows it in the warranties list, is busy while saving, and reports a date that was not saved', async () => {
      db.seed('home_assets', [FRIDGE]);
      const tree = await openFiles('Fridge');
      // No date and no warranty file: not a tracked warranty yet.
      expect(has(warranties(tree), 'No warranties tracked yet')).toBe(true);
      const save = byName(dialogs(tree)[0], 'Save', 'button');
      expect(save.props).toMatchObject({ disabled: false, 'data-loading': false });

      change(field(dialogs(tree)[0], 'Warranty expires'), '2029-12-31');
      let during: Node | undefined;
      h.fault = (table, calls) => {
        if (table === 'home_assets' && calls.includes('update')) during = byName(dialogs(screen())[0], 'Save', 'button');
        return null;
      };
      await click(byName(dialogs(screen())[0], 'Save', 'button'));
      h.fault = null;
      expect(during!.props).toMatchObject({ disabled: true, 'data-loading': true });
      expect(row('home_assets', 'asset-fridge')!.warranty_until).toBe('2029-12-31');
      expect(h.toasts.success).toEqual(['Warranty date saved']);
      const saved = screen();
      expect(byName(dialogs(saved)[0], 'Save', 'button').props).toMatchObject({ disabled: false, 'data-loading': false });
      expect(has(warranties(saved), 'No warranties tracked yet')).toBe(false);
      expect(text(rowOf(warranties(saved), 'Fridge', 'li'))).toContain('Expires');
      expect(text(rowOf(assetsCard(saved), 'Fridge', 'div'))).not.toContain('No expiration set');

      // Cleared: the date is removed, not saved as an empty string.
      change(field(dialogs(saved)[0], 'Warranty expires'), '');
      await click(byName(dialogs(screen())[0], 'Save', 'button'));
      expect(row('home_assets', 'asset-fridge')!.warranty_until).toBeNull();
      expect(has(warranties(screen()), 'No warranties tracked yet')).toBe(true);

      // Refused by the database.
      change(field(dialogs(screen())[0], 'Warranty expires'), '2030-01-01');
      h.fault = (table, calls) => (table === 'home_assets' && calls.includes('update') ? fail : null);
      await click(byName(dialogs(screen())[0], 'Save', 'button'));
      h.fault = null;
      expect(h.toasts.error).toEqual([failed]);
      expect(row('home_assets', 'asset-fridge')!.warranty_until).toBeNull();

      // Filtered by row security (or the asset is gone): no row written is not "saved".
      db.replace('home_assets', []);
      await click(byName(dialogs(screen())[0], 'Save', 'button'));
      expect(h.toasts.error).toEqual([failed, NOT_SAVED]);
      expect(h.toasts.success).toEqual(['Warranty date saved', 'Warranty date saved']);
    });

    it('CONTROL-6782C3C4435D a file\'s View file button opens that file in a new tab, and reports one that cannot be opened', async () => {
      seedHousehold();
      const dialog = dialogs(await openFiles('Fridge'))[0];
      const view = (title: string) => byName(rowOf(dialog, title, 'li'), 'View file', 'button');
      expect(allByName(dialog, 'View file', 'button')).toHaveLength(2);

      await click(view('fridge-card.pdf'));
      expect(opened).toHaveBeenCalledWith('about:blank', '_blank');
      expect(tab.location.href).toBe(`https://signed.invalid/documents/${FRIDGE_WARRANTY_PATH}`);
      await click(view('fridge-manual.pdf'));
      expect(tab.location.href).toBe(`https://signed.invalid/documents/${FRIDGE_MANUAL_PATH}`);
      expect(h.toasts.error).toEqual([]);

      bucket().delete(FRIDGE_WARRANTY_PATH);
      await click(view('fridge-card.pdf'));
      expect(tab.close).toHaveBeenCalledTimes(1);
      expect(tab.location.href).toBe(`https://signed.invalid/documents/${FRIDGE_MANUAL_PATH}`);
      expect(h.toasts.error).toHaveLength(1);
    });

    it('CONTROL-07410A1160A3 a file\'s Remove file button deletes the object and its row after a confirm, is disabled meanwhile, and keeps the row when storage keeps the file', async () => {
      seedHousehold();
      const dialog = () => dialogs(screen())[0];
      const remove = (title: string) => byName(rowOf(dialog(), title, 'li'), 'Remove file', 'button');
      await openFiles('Fridge');
      expect(remove('fridge-card.pdf').props.disabled).toBe(false);

      h.confirmAnswer = false;
      await click(remove('fridge-card.pdf'));
      expect(db.table('documents')).toHaveLength(3);
      expect(bucket().has(FRIDGE_WARRANTY_PATH)).toBe(true);
      expect(mutations('documents')).toHaveLength(0);

      // Storage silently keeps the object: the row that guards it must stay, and it is said.
      h.confirmAnswer = true;
      h.storage.refused.add(FRIDGE_WARRANTY_PATH);
      await click(remove('fridge-card.pdf'));
      expect(h.toasts.error).toEqual(['The file could not be removed.']);
      expect(row('documents', 'doc-fridge-card')).toBeTruthy();
      expect(mutations('documents')).toHaveLength(0);
      expect(remove('fridge-card.pdf').props.disabled).toBe(false);
      h.storage.refused.clear();

      let during: { card: Node; manual: Node } | undefined;
      h.fault = (table, calls) => {
        if (table === 'documents' && calls.includes('delete')) during = { card: remove('fridge-card.pdf'), manual: remove('fridge-manual.pdf') };
        return null;
      };
      await click(remove('fridge-card.pdf'));
      h.fault = null;
      expect(during!.card.props.disabled).toBe(true);
      expect(during!.manual.props.disabled).toBe(false);
      expect(db.table('documents').map((item) => item.id)).toEqual(['doc-fridge-manual', 'doc-washer-card']);
      expect([...bucket()].sort()).toEqual([FRIDGE_MANUAL_PATH, WASHER_WARRANTY_PATH].sort());
      expect(h.toasts.success).toEqual(['File removed']);
      expect(has(dialog(), 'fridge-card.pdf')).toBe(false);
      expect(has(dialog(), 'fridge-manual.pdf')).toBe(true);
      // The warranty card was the fridge's only warranty: it leaves the warranties list too.
      expect(has(warranties(screen()), 'Fridge')).toBe(false);

      // The row delete is refused after the object went: reported, not called removed.
      h.fault = (table, calls) => (table === 'documents' && calls.includes('delete') ? fail : null);
      await click(remove('fridge-manual.pdf'));
      h.fault = null;
      expect(h.toasts.error).toEqual(['The file could not be removed.', failed]);
      expect(h.toasts.success).toEqual(['File removed']);

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'teen' });
      const readOnly = dialogs(await openFiles('Washer'))[0];
      expect(allByName(readOnly, 'View file', 'button')).toHaveLength(1);
      expect(allByName(readOnly, 'Remove file')).toHaveLength(0);
    });

    it('CONTROL-2F08EE9B7D23 the File type select starts on Manual and picking Warranty files the next upload as a warranty with the typed expiry', async () => {
      db.seed('home_assets', [{ ...FRIDGE, warranty_until: '2027-03-04' }]);
      const tree = await openFiles('Fridge');
      const select = field(dialogs(tree)[0], 'File type');
      expect(select.type).toBe('select');
      expect(select.props.value).toBe('manual');
      expect(options(select)).toEqual([['manual', 'Manual'], ['warranty', 'Warranty']]);

      change(select, 'warranty');
      const picked = screen();
      expect(field(dialogs(picked)[0], 'File type').props.value).toBe('warranty');
      expect(allByName(dialogs(picked)[0], 'Upload warranty card or receipt', 'button')).toHaveLength(1);
      expect(allByName(dialogs(picked)[0], 'Upload a manual', 'button')).toHaveLength(0);

      await choose(picked, [pdf('card.pdf')]);
      const path = `${FAMILY}/warranties/asset-fridge/${Date.parse(NOW)}-card.pdf`;
      expect([...bucket()]).toEqual([path]);
      expect(db.table('documents')).toHaveLength(1);
      expect(db.table('documents')[0]).toMatchObject({ asset_id: 'asset-fridge', category: 'warranty', storage_path: path, expires_at: '2027-03-04' });
      expect(h.toasts.success).toEqual(['Warranty document saved']);
      expect(has(rowOf(assetsCard(screen()), 'Fridge', 'div'), 'Warranty files · 1')).toBe(true);

      change(field(dialogs(screen())[0], 'File type'), 'manual');
      expect(allByName(dialogs(screen())[0], 'Upload a manual', 'button')).toHaveLength(1);
    });

    it('CONTROL-0A07606A5713 the hidden file input uploads the chosen file as a manual of this asset and lists it, refuses one too large, and undoes an upload whose row was refused', async () => {
      db.seed('home_assets', [{ ...FRIDGE, warranty_until: '2027-03-04' }, WASHER]);
      const tree = await openFiles('Fridge');
      const input = fileInput(dialogs(tree)[0]);
      expect(input.props).toMatchObject({ type: 'file', accept: '.pdf,.jpg,.jpeg,.png,.heic,.doc,.docx', className: 'hidden' });
      expect(has(dialogs(tree)[0], 'No file uploaded yet.')).toBe(true);

      // The picker closed with nothing chosen.
      await choose(tree, []);
      expect(h.calls.filter((call) => call.table === 'documents')).toHaveLength(0);
      expect([...bucket()]).toEqual([]);

      await choose(screen(), [pdf('Owner manual (v2).pdf', 4096)]);
      const path = `${FAMILY}/manuals/asset-fridge/${Date.parse(NOW)}-Owner_manual__v2_.pdf`;
      expect([...bucket()]).toEqual([path]);
      expect(db.table('documents')).toHaveLength(1);
      // A manual carries no expiry, whatever the warranty date says.
      expect(db.table('documents')[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', asset_id: 'asset-fridge', title: 'Owner manual (v2).pdf', category: 'manual',
        storage_path: path, mime_type: 'application/pdf', size_bytes: 4096, expires_at: null,
      });
      expect(h.toasts.success).toEqual(['Manual saved']);
      const listed = screen();
      expect(has(dialogs(listed)[0], 'Owner manual (v2).pdf')).toBe(true);
      expect(has(dialogs(listed)[0], 'No file uploaded yet.')).toBe(false);
      expect(has(rowOf(assetsCard(listed), 'Fridge', 'div'), 'Manuals · 1')).toBe(true);
      expect(has(rowOf(assetsCard(listed), 'Washer', 'div'), 'Manuals · ')).toBe(false);

      // Over the bucket's 25 MB limit: nothing is uploaded and it is said.
      await choose(screen(), [pdf('huge.pdf', 25 * 1024 * 1024 + 1)]);
      expect(h.toasts.error).toEqual(['File is too large (25 MB limit).']);
      expect([...bucket()]).toEqual([path]);
      expect(db.table('documents')).toHaveLength(1);

      // The row is refused after the bytes landed: the object is taken back, and the failure is said.
      vi.setSystemTime(new Date('2026-10-10T15:00:01.000Z'));
      h.fault = (table, calls) => (table === 'documents' && calls.includes('insert') ? fail : null);
      await choose(screen(), [pdf('second.pdf')]);
      h.fault = null;
      expect(h.toasts.error).toEqual(['File is too large (25 MB limit).', failed]);
      expect([...bucket()]).toEqual([path]);
      expect(db.table('documents')).toHaveLength(1);
      expect(h.toasts.success).toEqual(['Manual saved']);
    });

    it('CONTROL-221E4EFE7FA4 the upload button opens the file picker, is named for the kind being uploaded, and is busy while a file uploads', async () => {
      db.seed('home_assets', [FRIDGE]);
      const tree = await openFiles('Fridge');
      const button = byName(dialogs(tree)[0], 'Upload a manual', 'button');
      expect(button.props).toMatchObject({ type: 'button', disabled: false, 'data-loading': false });

      // The button forwards the tap to the hidden input it holds a ref to.
      const picker = { click: vi.fn() };
      (fileInput(tree).props.ref as { current: unknown }).current = picker;
      await click(button);
      expect(picker.click).toHaveBeenCalledTimes(1);

      let during: Node | undefined;
      h.fault = (table, calls) => {
        if (table === 'documents' && calls.includes('insert')) during = byName(dialogs(screen())[0], 'Upload a manual', 'button');
        return null;
      };
      await choose(screen(), [pdf('manual.pdf')]);
      h.fault = null;
      expect(during!.props).toMatchObject({ disabled: true, 'data-loading': true });
      expect(byName(dialogs(screen())[0], 'Upload a manual', 'button').props).toMatchObject({ disabled: false, 'data-loading': false });

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'teen' });
      const readOnly = dialogs(await openFiles('Fridge'))[0];
      expect(allByName(readOnly, /^Upload/)).toHaveLength(0);
      expect(nodes(readOnly).filter((node) => node.type === 'input' && node.props.type === 'file')).toHaveLength(0);
      expect(labels(readOnly)).toEqual(['Warranty expires']);
    });

    it('CONTROL-B84D2FF140C3 the dialog\'s View details link goes to the open asset\'s own page', async () => {
      seedHousehold();
      const washer = byName(dialogs(await openFiles('Washer'))[0], 'View details', 'a');
      expect(washer.props.href).toBe('/dashboard/home/assets/asset-washer');
      resetHookSlots(h.hooks);
      const fridge = byName(dialogs(await openFiles('Fridge'))[0], 'View details', 'a');
      expect(fridge.props.href).toBe('/dashboard/home/assets/asset-fridge');
    });

    it('CONTROL-CF26C2850546 the Close button closes the files dialog without writing anything', async () => {
      seedHousehold();
      const tree = await openFiles('Fridge');
      const close = byName(dialogs(tree)[0], 'Close', 'button');
      expect(close.props.type).toBe('button');
      await click(close);
      expect(dialogs(screen())).toHaveLength(0);
      expect(h.calls).toEqual([]);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });
  });

  describe('the add-asset dialog', () => {
    /** Type one field (found by its label) plus a name, submit, and answer the saved row. */
    async function savesField(label: string, name: string, typed: string) {
      const tree = await openAssetForm();
      const control = field(dialogs(tree)[0], label);
      expect(control.props.name).toBe(name);
      expect(control.props.disabled).toBeFalsy();
      expect(nodes(form(tree).props.children as ReactNode)).toContain(control);
      await submit(form(tree), { [field(tree, 'Item name').props.name as string]: 'Dryer', [control.props.name as string]: typed });
      expect(db.table('home_assets')).toHaveLength(1);
      return db.table('home_assets')[0];
    }

    it('CONTROL-1BB88F09087A the dialog is titled Add home asset and closing it takes it off the page', async () => {
      const tree = await openAssetForm();
      expect(dialogs(tree)).toHaveLength(1);
      expect(dialogs(tree)[0].props['aria-label']).toBe('Add home asset');
      expect(labels(dialogs(tree)[0])).toEqual(['Item name', 'Category', 'Location', 'Brand', 'Model', 'Warranty until']);
      await (dialogs(tree)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(h.calls).toEqual([]);
    });

    it('CONTROL-AFE960762B1A submitting the form adds the asset to this family, refuses a blank name, and keeps the dialog open on a failed save', async () => {
      const tree = await openAssetForm();
      expect(field(tree, 'Item name').props.name).toBe('name');

      await submit(form(tree), { name: '   ' });
      expect(h.toasts.error).toEqual(['Name is required']);
      expect(h.calls).toEqual([]);
      expect(dialogTitles(screen())).toEqual(['Add home asset']);

      h.fault = (table, calls) => (table === 'home_assets' && calls.includes('insert') ? fail : null);
      await submit(form(screen()), { name: 'Dryer' });
      h.fault = null;
      expect(h.toasts.error).toEqual(['Name is required', failed]);
      expect(h.toasts.success).toEqual([]);
      expect(db.table('home_assets')).toEqual([]);
      expect(dialogTitles(screen())).toEqual(['Add home asset']);

      await submit(form(screen()), { name: 'Dryer' });
      expect(db.table('home_assets')).toHaveLength(1);
      // Fields left empty are saved as absent, not as empty strings.
      expect(db.table('home_assets')[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', name: 'Dryer', category: null, brand: null, model: null, location: null, warranty_until: null,
      });
      expect(h.toasts.success).toEqual(['Asset added']);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(text(rowOf(assetsCard(after), 'Dryer', 'div'))).toContain('No expiration set');
    });

    it('CONTROL-F5B6AA8B7AB8 the Item name field names the asset, trimmed, and is what the page lists it by', async () => {
      const saved = await savesField('Item name', 'name', '  Tumble dryer  ');
      expect(saved.name).toBe('Tumble dryer');
      expect(text(rowOf(assetsCard(screen()), 'Tumble dryer', 'div'))).toContain('Tumble dryer');
    });

    it('CONTROL-4754DFF44D44 the Category field is saved on the asset', async () => {
      expect((await savesField('Category', 'category', ' Laundry ')).category).toBe('Laundry');
    });

    it('CONTROL-BB341E006BA5 the Location field is saved on the asset', async () => {
      expect((await savesField('Location', 'location', ' Utility room ')).location).toBe('Utility room');
    });

    it('CONTROL-BB2C1C8A7AFE the Brand field is saved on the asset and shown on its card', async () => {
      expect((await savesField('Brand', 'brand', ' Miele ')).brand).toBe('Miele');
      expect(text(rowOf(assetsCard(screen()), 'Dryer', 'div'))).toContain('Miele');
    });

    it('CONTROL-00C2AC4ADD15 the Model field is saved on the asset and shown on its card', async () => {
      expect((await savesField('Model', 'model', ' TWF-760 ')).model).toBe('TWF-760');
      expect(text(rowOf(assetsCard(screen()), 'Dryer', 'div'))).toContain('TWF-760');
    });

    it('CONTROL-1F54EA7520EA the Warranty until date is saved on the asset and lists it under warranties', async () => {
      const tree = await openAssetForm();
      expect(field(tree, 'Warranty until').props).toMatchObject({ name: 'warranty_until', type: 'date' });
      expect(has(warranties(tree), 'No warranties tracked yet')).toBe(true);
      resetHookSlots(h.hooks);

      expect((await savesField('Warranty until', 'warranty_until', '2029-05-06')).warranty_until).toBe('2029-05-06');
      const after = screen();
      expect(text(rowOf(warranties(after), 'Dryer', 'li'))).toContain('Expires');
      expect(text(rowOf(assetsCard(after), 'Dryer', 'div'))).not.toContain('No expiration set');
    });

    it('CONTROL-566C8AD98107 the Cancel button closes the dialog and adds nothing', async () => {
      const tree = await openAssetForm();
      const cancel = byName(form(tree), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(h.calls).toEqual([]);
      expect(db.table('home_assets')).toEqual([]);
    });

    it('CONTROL-6E41ACC1E34A the Add asset button is the form\'s submit and is busy while the asset is being saved', async () => {
      const tree = await openAssetForm();
      const buttons = submitButton(tree);
      expect(buttons).toHaveLength(1);
      expect(text(buttons[0]).trim()).toBe('Add asset');
      expect(buttons[0].props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });
      expect(buttons[0].props.onClick).toBeUndefined();

      let during: Node[] = [];
      h.fault = (table, calls) => {
        if (table === 'home_assets' && calls.includes('insert')) during = submitButton(screen());
        return fail;
      };
      await submit(form(tree), { [field(tree, 'Item name').props.name as string]: 'Dryer' });
      h.fault = null;
      expect(during).toHaveLength(1);
      expect(during[0].props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      // The save failed, so the dialog is still open and the button is usable again.
      expect(submitButton(screen())[0].props).toMatchObject({ disabled: false, 'data-loading': false });
    });
  });

  describe('the add-task dialog', () => {
    async function savesField(label: string, name: string, typed: string) {
      const tree = await openTaskForm();
      const control = field(dialogs(tree)[0], label);
      expect(control.props.name).toBe(name);
      expect(control.props.disabled).toBeFalsy();
      expect(nodes(form(tree).props.children as ReactNode)).toContain(control);
      await submit(form(tree), { [field(tree, 'Task').props.name as string]: 'Descale', [control.props.name as string]: typed });
      expect(db.table('maintenance_tasks')).toHaveLength(1);
      return db.table('maintenance_tasks')[0];
    }

    it('CONTROL-4ACCFE0D62DE the dialog is titled Add maintenance task and closing it takes it off the page', async () => {
      const tree = await openTaskForm();
      expect(dialogs(tree)).toHaveLength(1);
      expect(dialogs(tree)[0].props['aria-label']).toBe('Add maintenance task');
      await (dialogs(tree)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(h.calls).toEqual([]);
    });

    it('CONTROL-C20782F7CDB0 submitting the form adds an open one-off task to this family, refuses a blank title, and keeps the dialog open on a failed save', async () => {
      const tree = await openTaskForm();
      expect(field(tree, 'Task').props.name).toBe('title');
      // With no assets there is nothing to relate the task to.
      expect(labels(dialogs(tree)[0])).toEqual(['Task', 'Priority', 'Due date', 'Description']);

      await submit(form(tree), { title: '  ' });
      expect(h.toasts.error).toEqual(['Title is required']);
      expect(h.calls).toEqual([]);

      h.fault = (table, calls) => (table === 'maintenance_tasks' && calls.includes('insert') ? fail : null);
      await submit(form(screen()), { title: 'Descale' });
      h.fault = null;
      expect(h.toasts.error).toEqual(['Title is required', failed]);
      expect(db.table('maintenance_tasks')).toEqual([]);
      expect(dialogTitles(screen())).toEqual(['Add maintenance task']);

      await submit(form(screen()), { title: 'Descale' });
      expect(db.table('maintenance_tasks')).toHaveLength(1);
      expect(db.table('maintenance_tasks')[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', title: 'Descale', description: null, priority: 'medium',
        status: 'todo', recurrence: 'none', asset_id: null, due_at: null,
      });
      expect(h.toasts.success).toEqual(['Task created']);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(byName(rowOf(tasksCard(after), 'Descale', 'li'), 'Done', 'button')).toBeTruthy();
    });

    it('CONTROL-23E8430DCC7B the Task field titles the task, trimmed, and is what the list shows', async () => {
      expect((await savesField('Task', 'title', '  Bleed radiators  ')).title).toBe('Bleed radiators');
      expect(has(tasksCard(screen()), 'Bleed radiators')).toBe(true);
    });

    it('CONTROL-17E8A2D8DC46 the Priority select starts on medium, offers low, medium and high, and the picked one is saved and shown', async () => {
      const tree = await openTaskForm();
      const select = field(dialogs(tree)[0], 'Priority');
      expect(select.type).toBe('select');
      expect(select.props).toMatchObject({ name: 'priority', defaultValue: 'medium' });
      expect(options(select).map(([value]) => value)).toEqual(['low', 'medium', 'high']);
      resetHookSlots(h.hooks);

      expect((await savesField('Priority', 'priority', 'high')).priority).toBe('high');
      expect(text(rowOf(tasksCard(screen()), 'Descale', 'li'))).toContain('high');
    });

    it('CONTROL-54A6F5405B00 the Due date field is a date-and-time box named due_at, and a task saved without one has no due date', async () => {
      const tree = await openTaskForm();
      const input = field(dialogs(tree)[0], 'Due date');
      expect(input.props).toMatchObject({ name: 'due_at', type: 'datetime-local' });
      expect(nodes(form(tree).props.children as ReactNode)).toContain(input);
      await submit(form(tree), { [field(tree, 'Task').props.name as string]: 'Descale' });
      expect(db.table('maintenance_tasks')[0]).toMatchObject({ title: 'Descale', due_at: null });
    });

    it('CONTROL-81F01628DCF4 the Related asset select offers None and each asset, and links the task to the picked asset', async () => {
      seedHousehold();
      const tree = await openTaskForm();
      const select = field(dialogs(tree)[0], 'Related asset');
      expect(select.type).toBe('select');
      expect(select.props).toMatchObject({ name: 'asset_id', defaultValue: '' });
      expect(options(select)).toEqual([['', 'None'], ['asset-fridge', 'Fridge'], ['asset-washer', 'Washer']]);
      resetHookSlots(h.hooks);

      expect((await savesField('Related asset', 'asset_id', 'asset-washer')).asset_id).toBe('asset-washer');
    });

    it('CONTROL-DF3EE9C680E2 the Description box is saved on the task, trimmed', async () => {
      const tree = await openTaskForm();
      expect(field(dialogs(tree)[0], 'Description').type).toBe('textarea');
      resetHookSlots(h.hooks);
      expect((await savesField('Description', 'description', '  Use the citric acid sachet.  ')).description).toBe('Use the citric acid sachet.');
    });

    it('CONTROL-CB25DA862A21 the Cancel button closes the dialog and adds nothing', async () => {
      const tree = await openTaskForm();
      const cancel = byName(form(tree), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(h.calls).toEqual([]);
      expect(db.table('maintenance_tasks')).toEqual([]);
    });

    it('CONTROL-F4DEFF26E352 the Create task button is the form\'s submit and is busy while the task is being saved', async () => {
      const tree = await openTaskForm();
      const buttons = submitButton(tree);
      expect(buttons).toHaveLength(1);
      expect(text(buttons[0]).trim()).toBe('Create task');
      expect(buttons[0].props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });
      expect(buttons[0].props.onClick).toBeUndefined();

      let during: Node[] = [];
      h.fault = (table, calls) => {
        if (table === 'maintenance_tasks' && calls.includes('insert')) during = submitButton(screen());
        return fail;
      };
      await submit(form(tree), { [field(tree, 'Task').props.name as string]: 'Descale' });
      h.fault = null;
      expect(during).toHaveLength(1);
      expect(during[0].props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      expect(submitButton(screen())[0].props).toMatchObject({ disabled: false, 'data-loading': false });
    });
  });

  describe('dates on the family\'s clock, whatever device reads the page', () => {
    function familyIn(zone: string) {
      h.timeZone = zone;
      Object.assign(h.app, { family: { id: FAMILY, name: 'Fixture family', timezone: zone } });
    }

    // 09:00 typed in the Due date box is 09:00 where the family lives. The same
    // reading names a different instant in each zone, and never the device's.
    it.each([
      ['America/Los_Angeles', '2026-11-20T17:00:00.000Z'],
      ['UTC', '2026-11-20T09:00:00.000Z'],
      ['Asia/Tokyo', '2026-11-20T00:00:00.000Z'],
    ])('a task\'s Due date typed as 09:00 is saved as 09:00 on the family\'s clock in %s', async (zone, instant) => {
      familyIn(zone);
      const tree = await openTaskForm();
      await submit(form(tree), { [field(tree, 'Task').props.name as string]: 'Descale', due_at: '2026-11-20T09:00' });
      expect(db.table('maintenance_tasks')).toHaveLength(1);
      expect(db.table('maintenance_tasks')[0].due_at).toBe(instant);
    });

    // A warranty date is a calendar day. It is good through the end of that day
    // where the family lives, and the badge never shows a time of day for it.
    it.each([
      // 20:00 on the 10th in Los Angeles: still the warranty's last day.
      ['America/Los_Angeles', '2026-10-11T03:00:00.000Z', '2026-10-10', 'Expires today'],
      ['America/Los_Angeles', '2026-10-11T03:00:00.000Z', '2026-10-11', 'Expires tomorrow'],
      ['America/Los_Angeles', '2026-10-11T03:00:00.000Z', '2026-10-09', 'Expired yesterday'],
      ['UTC', '2026-10-10T15:00:00.000Z', '2026-10-10', 'Expires today'],
      // 08:00 on the 11th in Tokyo: the day after the warranty's last day.
      ['Asia/Tokyo', '2026-10-10T23:00:00.000Z', '2026-10-10', 'Expired yesterday'],
      ['Asia/Tokyo', '2026-10-10T23:00:00.000Z', '2026-10-11', 'Expires today'],
      ['Asia/Tokyo', '2026-10-10T23:00:00.000Z', '2026-10-14', 'Expires in 3 days'],
    ])('for a family in %s at %s a warranty dated %s reads "%s" on its row and its asset card', (zone, now, date, badge) => {
      familyIn(zone);
      vi.setSystemTime(new Date(now));
      db.seed('home_assets', [{ ...FRIDGE, warranty_until: date }, WASHER]);
      // The same date carried by a warranty file rather than by the asset.
      db.seed('documents', [{ ...WASHER_WARRANTY, expires_at: date }]);
      const tree = screen();
      const badges = (node: Node) => nodes(node).filter((child) => child.type === 'span' && /^Expire/.test(text(child))).map((child) => text(child));
      for (const shown of [rowOf(warranties(tree), 'Fridge', 'li'), rowOf(warranties(tree), 'Washer', 'li'),
        rowOf(assetsCard(tree), 'Fridge', 'div'), rowOf(assetsCard(tree), 'Washer', 'div')]) {
        expect(text(shown)).toContain(badge);
        expect(badges(shown)).toEqual([badge]);
        expect(text(shown)).not.toMatch(/\d:\d\d/);
      }
    });

    // Expired only after its last day; due soon from 30 days out.
    it.each([
      ['2026-10-09', 'danger'], ['2026-10-10', 'warning'], ['2026-11-09', 'warning'], ['2026-11-10', 'success'],
    ])('on the evening of Oct 10 in Los Angeles a warranty dated %s has the %s tone', (date, tone) => {
      familyIn('America/Los_Angeles');
      vi.setSystemTime(new Date('2026-10-11T03:00:00.000Z'));
      db.seed('home_assets', [{ ...FRIDGE, warranty_until: date }]);
      const badge = nodes(rowOf(warranties(screen()), 'Fridge', 'li')).find((node) => node.type === 'span' && /^Expire/.test(text(node)));
      expect(badge?.props['data-tone']).toBe(tone);
    });
  });

  describe('the empty warranties list', () => {
    it('names the button that is actually on each asset card', () => {
      db.seed('home_assets', [FRIDGE]);
      const tree = screen();
      const hint = t('homeModule.openAnyAssetBelowAnd');
      expect(has(warranties(tree), hint)).toBe(true);
      const quoted = /“([^”]+)”/.exec(hint)?.[1];
      expect(quoted).toBe(t('homeAsset.manualsAndWarranty'));
      expect(allByName(rowOf(assetsCard(tree), 'Fridge', 'div'), quoted!, 'button')).toHaveLength(1);
    });

    it.each(['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'])('the %s wording quotes that catalogue\'s own name for the button', (code) => {
      const catalogue = JSON.parse(readFileSync(join(process.cwd(), 'lib/i18n/messages', `${code}.json`), 'utf8')) as Record<string, string>;
      expect(catalogue['homeModule.openAnyAssetBelowAnd']).toContain(catalogue['homeAsset.manualsAndWarranty']);
    });
  });

  it('a member who is not a manager reads the page and its files but is offered no control that adds, edits or removes an asset', async () => {
    seedHousehold();
    db.seed('maintenance_tasks', [{ id: 'task-1', title: 'Replace filter' }]);
    Object.assign(h.app, { role: 'teen' });
    const tree = screen();
    expect(has(tree, 'Fridge')).toBe(true);
    expect(has(tree, 'Replace filter')).toBe(true);
    expect(t('home.remove')).toBe('Remove');
    for (const name of ['Add asset', 'Add task', 'Remove']) expect(allByName(tree, name), name).toHaveLength(0);
    expect(allByName(tree, 'View details', 'a')).toHaveLength(2);
    expect(allByName(tree, 'Manuals and warranty', 'button')).toHaveLength(2);
  });
});
