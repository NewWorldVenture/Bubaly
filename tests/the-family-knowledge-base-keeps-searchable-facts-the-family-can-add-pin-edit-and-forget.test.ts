// components/modules/knowledge-base-module.tsx — the Family Knowledge Base
// (/dashboard/knowledge). Durable facts the family looks up again and again,
// read from `family_facts` and written through the three fact server actions.
// Every control on the page and in its Add / Edit dialog is driven here the way
// a user would: click, type, pick, submit; and the outcome is read back from
// the action's arguments, the screen and the toasts.
//
// The REAL KnowledgeBaseModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the three
// server actions (fakes that write the same in-memory database, so a re-read
// sees what they did), the realtime hook, the Supabase client, app context,
// toast, confirm, the locale provider and the UI primitives (plain host
// elements). `family_facts` is not in the realtime publication
// (lib/realtime/published-tables.ts), so the harness's rule — the list changes
// only when the component re-reads — is exactly production's.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Check, Copy } from 'lucide-react';
import { REALTIME_TABLES } from '@/lib/realtime/published-tables';
import { FACT_CATEGORY_ORDER } from '@/lib/memory/facts';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
type Result = { ok: true; id: string } | { ok: false; error: string };
type SaveInput = { memberId: string | null; category: string; label: string; value: string; notes: string | null };
const actions = vi.hoisted(() => ({
  saveFactAction: vi.fn<(id: string | null, input: SaveInput) => Promise<Result>>(),
  setFactPinnedAction: vi.fn<(id: string, pinned: boolean) => Promise<Result>>(),
  forgetFactAction: vi.fn<(id: string) => Promise<Result>>(),
}));
const confirms = vi.hoisted(() => ({ asked: [] as { title?: string; body?: string }[] }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// The confirm dialog, answering what the test says and keeping what it was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (options: { title?: string; body?: string }) => { confirms.asked.push(options); return h.confirmAnswer; },
}));
vi.mock('@/app/(app)/dashboard/knowledge/actions', () => actions);

const { KnowledgeBaseModule } = await import('@/components/modules/knowledge-base-module');

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };

const base = { family_id: FAMILY, notes: null, is_pinned: false, source: 'user', confidence: 100, expires_at: null, created_by: 'user-1' };
const SHOE = { ...base, id: 'fact-shoe', member_id: 'member-1', category: 'sizes', label: 'Shoe size', value: 'US 2', notes: 'Narrow fit', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-03T00:00:00Z' };
const DOCTOR = { ...base, id: 'fact-doctor', member_id: null, category: 'contact', label: 'Pediatrician', value: 'Dr. Lee 555-0100', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-02T00:00:00Z' };
const PIZZA = { ...base, id: 'fact-pizza', member_id: 'member-2', category: 'preference', label: 'Pizza order', value: 'Margherita', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z' };
const BOOTS = { ...base, id: 'fact-boots', member_id: 'member-2', category: 'sizes', label: 'Boot size', value: 'EU 31', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-05T00:00:00Z' };
const WIFI = { ...base, id: 'fact-wifi', member_id: null, category: 'other', label: 'Wi-Fi password', value: 'hunter2', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z' };

let db: ReturnType<typeof createInMemorySupabase>;
let clipboard: { writeText: ReturnType<typeof vi.fn<(value: string) => Promise<void>>> };

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  confirms.asked = [];
  // The server actions, as far as this page can tell: each writes the row the
  // real one writes and answers { ok, id }.
  actions.saveFactAction.mockReset().mockImplementation(async (id, input) => {
    const row = { member_id: input.memberId, category: input.category, label: input.label, value: input.value, notes: input.notes, updated_at: '2026-10-10T00:00:00Z' };
    if (id) { await db.from('family_facts').update(row).eq('id', id); return { ok: true, id }; }
    await db.from('family_facts').insert({ ...base, ...row, id: 'fact-new', created_at: '2026-10-10T00:00:00Z' });
    return { ok: true, id: 'fact-new' };
  });
  actions.setFactPinnedAction.mockReset().mockImplementation(async (id, pinned) => {
    await db.from('family_facts').update({ is_pinned: pinned }).eq('id', id);
    return { ok: true, id };
  });
  actions.forgetFactAction.mockReset().mockImplementation(async (id) => {
    await db.from('family_facts').delete().eq('id', id);
    return { ok: true, id };
  });
  clipboard = { writeText: vi.fn<(value: string) => Promise<void>>(async () => {}) };
  vi.stubGlobal('navigator', { clipboard });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(KnowledgeBaseModule));
const seed = (...rows: object[]) => db.seed('family_facts', rows as Record<string, unknown>[]);
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const rows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li');
/** The fact labels on screen, top to bottom. */
const labels = (tree: ReactNode) => rows(tree).map((row) => text(
  nodes(row).find((node) => node.type === 'span' && String(node.props.className).includes('font-semibold')),
));
function row(tree: ReactNode, label: string): Node {
  const found = rows(tree).filter((node) => text(node).includes(label));
  expect(found).toHaveLength(1);
  return found[0];
}
const isActive = (chip: Node) => String(chip.props.className).includes('bg-brand');

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const submitButton = (tree: ReactNode) => {
  const found = nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
};

async function openAdd(): Promise<ReactNode> {
  await click(allByName(screen(), 'Add a fact', 'button')[0]);
  return screen();
}
async function openEdit(label: string): Promise<ReactNode> {
  await click(byName(row(screen(), label), 'Edit', 'button'));
  return screen();
}

describe('the family knowledge base', () => {
  it('lists the facts grouped by category in the fixed order, pinned first, with who each is about', () => {
    seed(SHOE, DOCTOR, PIZZA, BOOTS, { ...SHOE, id: 'fact-hat', label: 'Hat size', value: 'M', notes: null, is_pinned: true, updated_at: '2026-08-01T00:00:00Z' });
    const tree = screen();
    expect(text(tree)).toContain('Family Knowledge Base');
    // contact before sizes before preference; in sizes the pinned (oldest) fact
    // leads, then the most recently updated.
    expect(labels(tree)).toEqual(['Pediatrician', 'Hat size', 'Boot size', 'Shoe size', 'Pizza order']);
    expect(nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node))).toEqual(['Contacts · 1', 'Sizes · 3', 'Preferences · 1']);
    expect(text(row(tree, 'Shoe size'))).toContain('US 2');
    expect(text(row(tree, 'Shoe size'))).toContain('Narrow fit');
    expect(text(row(tree, 'Shoe size'))).toContain('Ada');
    expect(text(row(tree, 'Pizza order'))).toContain('Ben');
    expect(text(row(tree, 'Pediatrician'))).toContain('The family');
    expect(REALTIME_TABLES.has('family_facts')).toBe(false);
  });

  it('a failed read shows the error instead of an empty list', () => {
    seed(SHOE);
    h.readErrors = { family_facts: 'network down' };
    const tree = screen();
    expect(text(nodes(tree).find((node) => node.props.role === 'alert'))).toBe('network down');
    expect(rows(tree)).toHaveLength(0);
  });

  it('CONTROL-01B0DCE03693 the What Bubaly believes link goes to the AI tab of Settings', () => {
    seed(SHOE);
    const tree = screen();
    const links = nodes(tree).filter((node) => node.type === 'a');
    // The only link on the page: the old "Seed test data" link is gone.
    expect(links).toHaveLength(1);
    const link = byName(tree, 'What Bubaly believes', 'a');
    expect(link).toBe(links[0]);
    expect(link.props.href).toBe('/dashboard/settings#ai');
    expect(existsSync('app/(app)/dashboard/settings/page.tsx')).toBe(true);
  });

  it('CONTROL-1047348C81EB the header Add a fact button opens a blank Add a fact dialog', async () => {
    seed(SHOE);
    const tree = screen();
    expect(dialogTitles(tree)).toEqual([]);
    const add = allByName(tree, 'Add a fact', 'button');
    expect(add).toHaveLength(1);
    expect(nodes(nodes(tree).find((node) => node.type === 'header')).includes(add[0])).toBe(true);
    await click(add[0]);
    const open = screen();
    expect(dialogTitles(open)).toEqual(['Add a fact']);
    expect(field(open, 'About').props.value).toBe('');
    expect(field(open, 'Category').props.value).toBe('important');
    expect(field(open, 'Label').props.value).toBe('');
    expect(field(open, 'Value').props.value).toBe('');
    expect(field(open, 'Notes').props.value).toBe('');
    expect(text(submitButton(open))).toBe('Add fact');
  });

  it('CONTROL-3CE8600C9A94 typing in the search box narrows the list by label, value or notes, whatever the case', () => {
    seed(SHOE, DOCTOR, PIZZA);
    const search = () => {
      const found = nodes(screen()).filter((node) => node.type === 'input' && node.props.placeholder === 'Search facts…');
      expect(found).toHaveLength(1);
      return found[0];
    };
    expect(search().props.value).toBe('');
    expect(search().props.inputMode).toBe('search');
    expect(labels(screen())).toEqual(['Pediatrician', 'Shoe size', 'Pizza order']);

    change(search(), 'dr. LEE');
    expect(search().props.value).toBe('dr. LEE');
    expect(labels(screen())).toEqual(['Pediatrician']);
    change(search(), 'narrow');
    expect(labels(screen())).toEqual(['Shoe size']);
    change(search(), 'pizza');
    expect(labels(screen())).toEqual(['Pizza order']);
    change(search(), '');
    expect(labels(screen())).toEqual(['Pediatrician', 'Shoe size', 'Pizza order']);
  });

  it('CONTROL-F62621D1DE36 CONTROL-894D9130D26F CONTROL-3F83982715CD CONTROL-3E7C992F81FD the Everyone, Whole family and per-member chips filter by who a fact is about and show which is active', async () => {
    seed(SHOE, DOCTOR, PIZZA);
    const chip = (name: string) => byName(screen(), name, 'button');
    expect(isActive(chip('Everyone'))).toBe(true);
    expect(isActive(chip('Whole family'))).toBe(false);
    expect(isActive(chip('Ben'))).toBe(false);
    expect(labels(screen())).toEqual(['Pediatrician', 'Shoe size', 'Pizza order']);

    await click(chip('Ben'));
    expect(labels(screen())).toEqual(['Pizza order']);
    expect(isActive(chip('Ben'))).toBe(true);
    expect(isActive(chip('Everyone'))).toBe(false);
    expect(isActive(chip('Ada'))).toBe(false);

    await click(chip('Ada'));
    expect(labels(screen())).toEqual(['Shoe size']);

    await click(chip('Whole family'));
    expect(labels(screen())).toEqual(['Pediatrician']);
    expect(isActive(chip('Whole family'))).toBe(true);
    expect(isActive(chip('Ada'))).toBe(false);

    await click(chip('Everyone'));
    expect(labels(screen())).toEqual(['Pediatrician', 'Shoe size', 'Pizza order']);
    expect(isActive(chip('Everyone'))).toBe(true);
    expect(isActive(chip('Whole family'))).toBe(false);
  });

  it('CONTROL-099F622286E4 CONTROL-7B966E8F8D80 the All and per-category chips filter by category, together with the member filter', async () => {
    seed(SHOE, DOCTOR, PIZZA, BOOTS);
    const chip = (name: string) => byName(screen(), name, 'button');
    // One chip per category, in the fixed order, after All.
    const names = nodes(screen()).filter((node) => node.type === 'button' && String(node.props.className).includes('text-xs')).map((node) => text(node));
    expect(names).toEqual(['Everyone', 'Whole family', 'Ada', 'Ben', 'All', 'Important', 'Medical', 'Contacts', 'Sizes', 'Preferences', 'Accounts', 'Dates', 'About', 'Other']);
    expect(names.slice(5)).toHaveLength(FACT_CATEGORY_ORDER.length);
    expect(isActive(chip('All'))).toBe(true);

    await click(chip('Sizes'));
    expect(labels(screen())).toEqual(['Boot size', 'Shoe size']);
    expect(isActive(chip('Sizes'))).toBe(true);
    expect(isActive(chip('All'))).toBe(false);

    await click(chip('Ben'));
    expect(labels(screen())).toEqual(['Boot size']);

    await click(chip('Contacts'));
    expect(labels(screen())).toEqual([]);
    expect(isActive(chip('Sizes'))).toBe(false);

    await click(chip('All'));
    expect(labels(screen())).toEqual(['Boot size', 'Pizza order']);
    expect(isActive(chip('All'))).toBe(true);
    expect(isActive(chip('Contacts'))).toBe(false);
  });

  it('CONTROL-491C4AEC2B0F with nothing saved the empty state offers Add a fact, which opens the dialog', async () => {
    const tree = screen();
    expect(text(tree)).toContain('Nothing saved yet');
    expect(rows(tree)).toHaveLength(0);
    const add = allByName(tree, 'Add a fact', 'button');
    // The header's, then the empty state's.
    expect(add).toHaveLength(2);
    expect(nodes(nodes(tree).find((node) => node.type === 'header')).includes(add[1])).toBe(false);
    await click(add[1]);
    expect(dialogTitles(screen())).toEqual(['Add a fact']);
  });

  it('CONTROL-451E051C01E4 the Copy value button puts the fact value on the clipboard and shows a tick for a second and a half', async () => {
    seed(SHOE, DOCTOR);
    const copy = (label: string) => byName(row(screen(), label), 'Copy value', 'button');
    const icon = (label: string) => nodes(copy(label)).map((node) => node.type);
    expect(copy('Shoe size').props.title).toBe('Copy');
    expect(icon('Shoe size')).toContain(Copy);

    vi.useFakeTimers();
    await (copy('Pediatrician').props.onClick as () => Promise<void>)();
    expect(clipboard.writeText.mock.calls).toEqual([['Dr. Lee 555-0100']]);
    expect(icon('Pediatrician')).toContain(Check);
    expect(icon('Pediatrician')).not.toContain(Copy);
    // Only the row that was copied.
    expect(icon('Shoe size')).toContain(Copy);
    vi.advanceTimersByTime(1499);
    expect(icon('Pediatrician')).toContain(Check);
    vi.advanceTimersByTime(1);
    expect(icon('Pediatrician')).toContain(Copy);
  });

  it('CONTROL-4C07F6A5737E the Pin button pins an unpinned fact and Unpin unpins a pinned one, and a refusal is shown', async () => {
    seed(SHOE, { ...DOCTOR, is_pinned: true });
    const tree = screen();
    const pin = byName(row(tree, 'Shoe size'), 'Pin', 'button');
    expect(pin.props.title).toBe('Pin');
    expect(allByName(row(tree, 'Shoe size'), 'Unpin', 'button')).toHaveLength(0);
    const unpin = byName(row(tree, 'Pediatrician'), 'Unpin', 'button');
    expect(unpin.props.title).toBe('Unpin');

    await click(pin);
    expect(actions.setFactPinnedAction.mock.calls).toEqual([['fact-shoe', true]]);
    await click(unpin);
    expect(actions.setFactPinnedAction.mock.calls).toEqual([['fact-shoe', true], ['fact-doctor', false]]);
    expect(h.toasts.error).toEqual([]);

    actions.setFactPinnedAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent or adult can change a memory about someone else.' });
    await click(byName(row(screen(), 'Shoe size'), /^(Pin|Unpin)$/, 'button'));
    expect(h.toasts.error).toEqual(['Only a parent or adult can change a memory about someone else.']);
  });

  it('CONTROL-B06C7AB81042 the Edit button opens the Edit fact dialog filled with that fact, and saving sends the edit by id', async () => {
    seed(SHOE, PIZZA);
    const open = await openEdit('Shoe size');
    expect(dialogTitles(open)).toEqual(['Edit fact']);
    expect(field(open, 'About').props.value).toBe('member-1');
    expect(field(open, 'Category').props.value).toBe('sizes');
    expect(field(open, 'Label').props.value).toBe('Shoe size');
    expect(field(open, 'Value').props.value).toBe('US 2');
    expect(field(open, 'Notes').props.value).toBe('Narrow fit');
    expect(text(submitButton(open))).toBe('Save changes');

    change(field(open, 'Value'), '  US 3  ');
    change(field(screen(), 'Notes'), '   ');
    await submit(form(screen()));
    expect(actions.saveFactAction.mock.calls).toEqual([
      ['fact-shoe', { memberId: 'member-1', category: 'sizes', label: 'Shoe size', value: 'US 3', notes: null }],
    ]);
    expect(h.toasts.success).toEqual(['Updated']);
    expect(dialogTitles(screen())).toEqual([]);

    // A different row fills the dialog with its own values, not the last one's.
    const other = await openEdit('Pizza order');
    expect(field(other, 'About').props.value).toBe('member-2');
    expect(field(other, 'Label').props.value).toBe('Pizza order');
    expect(field(other, 'Notes').props.value).toBe('');
  });

  it('CONTROL-2846D92540C2 the Remove button asks first, forgets the fact only on a yes, and shows a refusal', async () => {
    seed(SHOE, DOCTOR);
    const remove = () => byName(row(screen(), 'Shoe size'), 'Remove', 'button');

    h.confirmAnswer = false;
    await click(remove());
    expect(confirms.asked).toEqual([{ title: 'Forget “Shoe size”?', body: 'Bubaly stops using this fact in its answers. This can’t be undone.' }]);
    expect(actions.forgetFactAction).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    expect(db.table('family_facts').map((r) => r.id)).toEqual(['fact-shoe', 'fact-doctor']);

    h.confirmAnswer = true;
    actions.forgetFactAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent or adult can forget a memory about someone else.' });
    await click(remove());
    expect(actions.forgetFactAction.mock.calls).toEqual([['fact-shoe']]);
    expect(h.toasts.error).toEqual(['Only a parent or adult can forget a memory about someone else.']);
    expect(h.toasts.success).toEqual([]);
    expect(labels(screen())).toContain('Shoe size');

    await click(remove());
    expect(confirms.asked).toHaveLength(3);
    expect(actions.forgetFactAction.mock.calls).toEqual([['fact-shoe'], ['fact-shoe']]);
    expect(h.toasts.success).toEqual(['Removed']);
    expect(db.table('family_facts').map((r) => r.id)).toEqual(['fact-doctor']);
  });

  it('CONTROL-307941EB651C the dialog closes through its own close and the page behind is unchanged', async () => {
    seed(SHOE);
    const open = await openAdd();
    change(field(open, 'Label'), 'Half typed');
    const dialog = dialogs(screen());
    expect(dialog).toHaveLength(1);
    (dialog[0].props.onClose as () => void)();
    const closed = screen();
    expect(dialogs(closed)).toHaveLength(0);
    expect(labels(closed)).toEqual(['Shoe size']);
    expect(actions.saveFactAction).not.toHaveBeenCalled();
  });

  it('CONTROL-BF765BB39E06 submitting the form without a label or a value is refused with a message and nothing is sent', async () => {
    seed(SHOE);
    await openAdd();
    await submit(form(screen()));
    expect(h.toasts.error).toEqual(['Add both a label and a value']);

    change(field(screen(), 'Label'), 'Dentist');
    change(field(screen(), 'Value'), '   ');
    await submit(form(screen()));
    change(field(screen(), 'Label'), '   ');
    change(field(screen(), 'Value'), 'Dr. Ito');
    await submit(form(screen()));
    expect(h.toasts.error).toEqual(['Add both a label and a value', 'Add both a label and a value', 'Add both a label and a value']);
    expect(actions.saveFactAction).not.toHaveBeenCalled();
    expect(dialogTitles(screen())).toEqual(['Add a fact']);

    // A refusal from the server is shown and the dialog keeps what was typed.
    actions.saveFactAction.mockResolvedValueOnce({ ok: false, error: 'Guests can view this family but not change it.' });
    change(field(screen(), 'Label'), 'Dentist');
    await submit(form(screen()));
    expect(actions.saveFactAction).toHaveBeenCalledTimes(1);
    expect(h.toasts.error[3]).toBe('Guests can view this family but not change it.');
    expect(h.toasts.success).toEqual([]);
    expect(dialogTitles(screen())).toEqual(['Add a fact']);
    expect(field(screen(), 'Label').props.value).toBe('Dentist');
    expect(field(screen(), 'Value').props.value).toBe('Dr. Ito');
  });

  it('CONTROL-AAE1BEA6BDC9 the About select offers Whole family and each member, and the choice is saved as the member', async () => {
    const open = await openAdd();
    const about = field(open, 'About');
    expect(about.type).toBe('select');
    expect(about.props.id).toBe('field');
    expect(optionValues(about)).toEqual(['', 'member-1', 'member-2']);
    expect(nodes(about.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node))).toEqual(['Whole family', 'Ada', 'Ben']);
    expect(about.props.value).toBe('');

    change(about, 'member-2');
    expect(field(screen(), 'About').props.value).toBe('member-2');
    change(field(screen(), 'Label'), 'Bedtime');
    change(field(screen(), 'Value'), '7:30 pm');
    await submit(form(screen()));
    expect(actions.saveFactAction.mock.calls[0][1].memberId).toBe('member-2');

    // Left on Whole family, the fact belongs to nobody in particular.
    await openAdd();
    change(field(screen(), 'Label'), 'Bin day');
    change(field(screen(), 'Value'), 'Thursday');
    await submit(form(screen()));
    expect(actions.saveFactAction.mock.calls[1][1].memberId).toBeNull();
  });

  it('CONTROL-07B8CCCC18D9 the Category select offers every category and the choice is saved', async () => {
    const open = await openAdd();
    const category = field(open, 'Category');
    expect(category.type).toBe('select');
    expect(optionValues(category)).toEqual(FACT_CATEGORY_ORDER);
    expect(category.props.value).toBe('important');

    change(category, 'date');
    expect(field(screen(), 'Category').props.value).toBe('date');
    change(field(screen(), 'Label'), 'Anniversary');
    change(field(screen(), 'Value'), '14 June');
    await submit(form(screen()));
    expect(actions.saveFactAction.mock.calls[0][1].category).toBe('date');
  });

  it('CONTROL-D3F539499DE0 the Label input takes what is typed and saves it trimmed', async () => {
    const open = await openAdd();
    const label = field(open, 'Label');
    expect(label.type).toBe('input');
    expect(label.props.placeholder).toBe('e.g. Shoe size, Allergy, Pediatrician');
    change(label, '  Piano teacher ');
    expect(field(screen(), 'Label').props.value).toBe('  Piano teacher ');
    change(field(screen(), 'Value'), 'Ms. Okafor');
    await submit(form(screen()));
    expect(actions.saveFactAction.mock.calls[0][1].label).toBe('Piano teacher');
  });

  it('CONTROL-1700CA4E1E2E the Value input takes what is typed and saves it trimmed', async () => {
    const open = await openAdd();
    const value = field(open, 'Value');
    expect(value.type).toBe('input');
    expect(value.props.placeholder).toBe('e.g. US 2, Peanuts, Dr. Lee 555-0100');
    change(value, ' 020 7946 0000  ');
    expect(field(screen(), 'Value').props.value).toBe(' 020 7946 0000  ');
    change(field(screen(), 'Label'), 'School office');
    await submit(form(screen()));
    expect(actions.saveFactAction.mock.calls[0][1].value).toBe('020 7946 0000');
  });

  it('CONTROL-24A45C3B6D20 the Notes box is optional: typed notes are saved trimmed and an empty box saves none', async () => {
    const open = await openAdd();
    const notes = field(open, 'Notes');
    expect(notes.type).toBe('textarea');
    expect(notes.props.placeholder).toBe('Any extra detail…');
    change(notes, '  Ask for the side gate code ');
    expect(field(screen(), 'Notes').props.value).toBe('  Ask for the side gate code ');
    change(field(screen(), 'Label'), 'Swim club');
    change(field(screen(), 'Value'), 'Saturdays 9am');
    await submit(form(screen()));
    expect(actions.saveFactAction.mock.calls[0][1].notes).toBe('Ask for the side gate code');

    await openAdd();
    expect(field(screen(), 'Notes').props.value).toBe('');
    change(field(screen(), 'Label'), 'Bin day');
    change(field(screen(), 'Value'), 'Thursday');
    await submit(form(screen()));
    expect(actions.saveFactAction.mock.calls[1][1].notes).toBeNull();
  });

  it('CONTROL-B16ED6EE9444 the Cancel button closes the dialog without saving, and the next Add starts blank', async () => {
    seed(SHOE);
    const open = await openAdd();
    change(field(open, 'Label'), 'Abandoned');
    change(field(screen(), 'Value'), 'Never saved');
    const cancel = byName(form(screen()), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogTitles(screen())).toEqual([]);
    expect(actions.saveFactAction).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });

    const again = await openAdd();
    expect(field(again, 'Label').props.value).toBe('');
    expect(field(again, 'Value').props.value).toBe('');
  });

  it('CONTROL-96321239185D the Add fact button is the form submit: it sends the new fact once, is disabled while saving, then confirms and closes', async () => {
    seed(SHOE);
    await openAdd();
    change(field(screen(), 'About'), 'member-2');
    change(field(screen(), 'Category'), 'preference');
    change(field(screen(), 'Label'), 'Favourite colour');
    change(field(screen(), 'Value'), 'Teal');
    change(field(screen(), 'Notes'), 'Not turquoise');

    let finish: (result: Result) => void = () => {};
    actions.saveFactAction.mockImplementationOnce(() => new Promise<Result>((resolve) => { finish = resolve; }));
    const button = submitButton(screen());
    expect(button.props.type).toBe('submit');
    expect(button.props.disabled).toBe(false);
    expect(text(button)).toBe('Add fact');

    const sending = (form(screen()).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    await settle();
    expect(submitButton(screen()).props.disabled).toBe(true);
    expect(text(submitButton(screen()))).toBe('Saving…');
    expect(dialogTitles(screen())).toEqual(['Add a fact']);
    expect(h.toasts.success).toEqual([]);

    finish({ ok: true, id: 'fact-new' });
    await sending;
    expect(actions.saveFactAction.mock.calls).toEqual([
      [null, { memberId: 'member-2', category: 'preference', label: 'Favourite colour', value: 'Teal', notes: 'Not turquoise' }],
    ]);
    expect(h.toasts.success).toEqual(['Saved to family memory']);
    expect(h.toasts.error).toEqual([]);
    expect(dialogTitles(screen())).toEqual([]);
  });

  it('a guest can read and copy but is offered no Add, Pin, Edit or Remove', async () => {
    seed(SHOE);
    Object.assign(h.app, { role: 'guest' });
    const tree = screen();
    expect(labels(tree)).toEqual(['Shoe size']);
    expect(nodes(row(tree, 'Shoe size')).filter((node) => node.type === 'button').map((node) => node.props['aria-label'])).toEqual(['Copy value']);
    expect(allByName(tree, 'Add a fact', 'button')).toHaveLength(0);
    await click(byName(row(tree, 'Shoe size'), 'Copy value', 'button'));
    expect(clipboard.writeText.mock.calls).toEqual([['US 2']]);

    await click(byName(screen(), 'Sizes', 'button'));
    await click(byName(screen(), 'Whole family', 'button'));
    expect(rows(screen())).toHaveLength(0);
    expect(allByName(screen(), 'Add a fact', 'button')).toHaveLength(0);
  });

  it('a child is not shown a fact whose words are sensitive, and a parent is', () => {
    seed(SHOE, WIFI);
    Object.assign(h.app, { role: 'child' });
    expect(labels(screen())).toEqual(['Shoe size']);
    expect(text(screen())).not.toContain('hunter2');
    Object.assign(h.app, { role: 'parent' });
    resetHookSlots(h.hooks);
    expect(labels(screen())).toEqual(['Shoe size', 'Wi-Fi password']);
  });

  // ── what the screen shows after a write ────────────────────────────────────
  // `family_facts` has no realtime event, so the page itself has to re-read.

  it('a fact that was just added is on the list, and an edited fact shows its new value', async () => {
    seed(SHOE);
    await openAdd();
    change(field(screen(), 'Label'), 'Dentist');
    change(field(screen(), 'Value'), 'Dr. Ito');
    change(field(screen(), 'Category'), 'contact');
    await submit(form(screen()));
    expect(h.toasts.success).toEqual(['Saved to family memory']);
    expect(labels(screen())).toEqual(['Dentist', 'Shoe size']);
    expect(text(row(screen(), 'Dentist'))).toContain('Dr. Ito');

    const open = await openEdit('Shoe size');
    change(field(open, 'Value'), 'US 3');
    change(field(screen(), 'Label'), 'Shoe size (school)');
    await submit(form(screen()));
    expect(h.toasts.success).toEqual(['Saved to family memory', 'Updated']);
    expect(labels(screen())).toEqual(['Dentist', 'Shoe size (school)']);
    expect(text(row(screen(), 'Shoe size (school)'))).toContain('US 3');
    expect(text(screen())).not.toContain('US 2');

    // A refused save re-reads nothing and leaves the list as it was.
    const reads = h.refreshes.length;
    actions.saveFactAction.mockResolvedValueOnce({ ok: false, error: 'Could not save that memory.' });
    await openAdd();
    change(field(screen(), 'Label'), 'Refused');
    change(field(screen(), 'Value'), 'Nope');
    await submit(form(screen()));
    expect(h.refreshes).toHaveLength(reads);
    expect(labels(screen())).toEqual(['Dentist', 'Shoe size (school)']);
  });

  it('a pinned fact moves to the top of its category and its button becomes Unpin, and unpinning puts it back', async () => {
    seed(SHOE, BOOTS);
    expect(labels(screen())).toEqual(['Boot size', 'Shoe size']);
    await click(byName(row(screen(), 'Shoe size'), 'Pin', 'button'));
    expect(labels(screen())).toEqual(['Shoe size', 'Boot size']);
    expect(allByName(row(screen(), 'Shoe size'), 'Pin', 'button')).toHaveLength(0);
    expect(String(row(screen(), 'Shoe size').props.className)).toContain('border-brand/30');

    await click(byName(row(screen(), 'Shoe size'), 'Unpin', 'button'));
    expect(actions.setFactPinnedAction.mock.calls).toEqual([['fact-shoe', true], ['fact-shoe', false]]);
    expect(labels(screen())).toEqual(['Boot size', 'Shoe size']);
    expect(byName(row(screen(), 'Shoe size'), 'Pin', 'button').props.title).toBe('Pin');
  });

  it('a removed fact leaves the list, and a refused removal leaves it there', async () => {
    seed(SHOE, DOCTOR);
    actions.forgetFactAction.mockResolvedValueOnce({ ok: false, error: 'Could not remove that memory.' });
    await click(byName(row(screen(), 'Shoe size'), 'Remove', 'button'));
    expect(labels(screen())).toEqual(['Pediatrician', 'Shoe size']);
    expect(h.refreshes).toEqual([]);

    await click(byName(row(screen(), 'Shoe size'), 'Remove', 'button'));
    expect(h.toasts.success).toEqual(['Removed']);
    expect(labels(screen())).toEqual(['Pediatrician']);
    expect(text(screen())).not.toContain('US 2');
  });

  it('a search or filter that matches nothing says No matches, not that nothing has been saved', async () => {
    seed(SHOE, DOCTOR);
    const search = () => nodes(screen()).filter((node) => node.type === 'input' && node.props.placeholder === 'Search facts…')[0];
    change(search(), 'zebra');
    const none = screen();
    expect(rows(none)).toHaveLength(0);
    expect(text(none)).toContain('No matches');
    expect(text(none)).toContain('Try a different search or clear the filter.');
    expect(text(none)).not.toContain('Nothing saved yet');
    // Only the header's Add remains; nothing invites a "first" fact.
    expect(allByName(none, 'Add a fact', 'button')).toHaveLength(1);

    change(search(), '');
    await click(byName(screen(), 'Ben', 'button'));
    expect(text(screen())).toContain('No matches');
    expect(text(screen())).not.toContain('Nothing saved yet');
    await click(byName(screen(), 'Everyone', 'button'));
    expect(labels(screen())).toEqual(['Pediatrician', 'Shoe size']);
    expect(text(screen())).not.toContain('No matches');
  });

  it('a copy the browser refuses says so and shows no tick', async () => {
    seed(SHOE);
    clipboard.writeText.mockRejectedValueOnce(new Error('NotAllowedError'));
    await click(byName(row(screen(), 'Shoe size'), 'Copy value', 'button'));
    expect(h.toasts.error).toEqual(['Could not copy']);
    const icons = nodes(byName(row(screen(), 'Shoe size'), 'Copy value', 'button')).map((node) => node.type);
    expect(icons).toContain(Copy);
    expect(icons).not.toContain(Check);
  });

  it('each filter chip says whether it is the selected one', async () => {
    seed(SHOE, PIZZA);
    const pressed = () => Object.fromEntries(nodes(screen())
      .filter((node) => node.type === 'button' && String(node.props.className).includes('text-xs'))
      .map((node) => [text(node), node.props['aria-pressed']]));
    expect(Object.keys(pressed())).toHaveLength(4 + 1 + FACT_CATEGORY_ORDER.length);
    expect(Object.entries(pressed()).filter(([, on]) => on === true).map(([name]) => name)).toEqual(['Everyone', 'All']);
    expect(Object.values(pressed()).filter((on) => on === false)).toHaveLength(12);
    await click(byName(screen(), 'Ben', 'button'));
    await click(byName(screen(), 'Preferences', 'button'));
    expect(Object.entries(pressed()).filter(([, on]) => on === true).map(([name]) => name)).toEqual(['Ben', 'Preferences']);
    expect(nodes(screen()).filter((node) => node.type === 'button' && String(node.props.className).includes('text-xs')).every((node) => node.props.type === 'button')).toBe(true);
  });
});
