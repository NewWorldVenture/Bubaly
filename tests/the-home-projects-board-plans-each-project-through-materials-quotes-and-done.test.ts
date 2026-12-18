// components/modules/projects-module.tsx — the Home Projects board. A family
// member opens a project card, moves it through its statuses, plans its
// materials (by hand or from a starter scope), logs and compares contractor
// quotes, and accepts one. Every control on it is driven here the way a person
// would use it, and each test asserts what the family sees and what the
// database holds afterwards.
//
// The real ProjectsModule, rendered with tests/helpers/module-harness.tsx: the
// database is an InMemorySupabase, `useRealtimeQuery` is the harness's screen
// model (the list changes only when the component re-reads or sets it, or when
// a test `deliver`s the realtime event the real channel would send).
import { createElement, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, change, click, deliver, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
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
// The shared stub drops ErrorState's retry; this one keeps it as the button the
// real ErrorState renders, so the retry can be pressed.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) =>
      el('div', { role: 'alert' }, message, onRetry ? el('button', { type: 'button', onClick: onRetry }, 'Try again') : null),
  };
});
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { ProjectsModule } = await import('@/components/modules/projects-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
type Db = ReturnType<typeof createInMemorySupabase>;
let db: Db;

const CONTRACTOR = { id: 'contractor-1', family_id: h.app.familyId, name: 'Bell Plumbing', company: 'Bell & Sons', trade: 'plumber', phone: '555-0100', is_preferred: true, deleted_at: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  db.seed('home_contractors', [CONTRACTOR]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(ProjectsModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'dialog');
const dialog = (tree: ReactNode, title: string | RegExp) => {
  const found = dialogs(tree).filter((n) => {
    const label = String(n.props['aria-label'] ?? '');
    return typeof title === 'string' ? label === title : title.test(label);
  });
  expect(found, `dialog ${String(title)}`).toHaveLength(1);
  return found[0];
};
/** A named field of the topmost open form. */
const field = (tree: ReactNode, name: string): Node => {
  const found = nodes(form(tree)).filter((n) => n.props.name === name);
  expect(found, `field ${name}`).toHaveLength(1);
  return found[0];
};
const hasField = (tree: ReactNode, name: string) => nodes(form(tree)).some((n) => n.props.name === name);
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => String(n.props.value));
const tabs = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'tab');
const row = (table: string, id: string) => db.table(table).find((r) => r.id === id);

function seedProject(extra: Record<string, unknown> = {}) {
  db.seed('home_projects', [{ id: 'project-1', title: 'Fix the fence', ...extra }]);
}

/** The board, with the project's detail dialog open. */
async function openDetail(title = 'Fix the fence'): Promise<ReactNode> {
  await click(byName(screen(), new RegExp(title)));
  const tree = screen();
  dialog(tree, new RegExp(`${title}$`));
  return tree;
}

async function quotesTab(): Promise<ReactNode> {
  const tree = await openDetail();
  await click(tabs(tree)[1]);
  return screen();
}

describe('the home projects board', () => {
  it('CONTROL-1508B3966B23 a failed load shows the error and Try again re-reads all four lists', async () => {
    seedProject();
    h.readErrors.home_projects = 'connection reset';
    const failed = screen();
    const alert = nodes(failed).find((n) => n.props.role === 'alert');
    expect(text(alert)).toContain(t('projectsModule.couldNotLoadYourProjects'));
    expect(has(failed, 'Fix the fence')).toBe(false);

    await click(byName(failed, 'Try again', 'button'));

    expect([...h.refreshes].sort()).toEqual(['home_contractors', 'home_projects', 'project_materials', 'project_quotes']);
    const tree = screen();
    expect(nodes(tree).some((n) => n.props.role === 'alert')).toBe(false);
    expect(has(tree, 'Fix the fence')).toBe(true);
  });

  it('CONTROL-365822685745 the Contractors link goes to the home and maintenance page', () => {
    const link = byName(screen(), 'Contractors', 'a');
    expect(link.props.href).toBe('/dashboard/home');
    expect(allByName(screen(), 'Contractors')).toHaveLength(1);
  });

  it('CONTROL-863F3B326946 an empty board offers First project, which opens the new-project form', async () => {
    const tree = screen();
    expect(has(tree, t('projects.noProjectsYet'))).toBe(true);
    expect(dialogs(tree)).toHaveLength(0);
    await click(byName(tree, t('projects.firstProject'), 'button'));
    const after = screen();
    dialog(after, t('dialogTitle.newProject'));
    expect(field(after, 'title').props.value).toBe('');
  });

  it('CONTROL-E7809AB5C73D CONTROL-90B2B10F6AB5 New project opens an empty form that the dialog close dismisses without writing', async () => {
    seedProject();
    await click(byName(screen(), t('projects.newProject'), 'button'));
    const tree = screen();
    const modal = dialog(tree, t('dialogTitle.newProject'));
    expect(field(tree, 'title').props.value).toBe('');
    expect(field(tree, 'status').props.defaultValue).toBe('idea');

    (modal.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table('home_projects')).toHaveLength(1);
  });

  it('CONTROL-3A451B0D7F1D Cancel closes the project form and saves nothing', async () => {
    await click(byName(screen(), t('projects.firstProject'), 'button'));
    const tree = screen();
    change(field(tree, 'title'), 'Paint the hall');
    await click(byName(screen(), t('projects.cancel'), 'button'));
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table('home_projects')).toHaveLength(0);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-751192F696CF CONTROL-B90DFA5D013B CONTROL-5F9762C733B6 CONTROL-A834DEDE2A3C CONTROL-70637B72DDA9 saving a typed project inserts it for the family and opens it', async () => {
    await click(byName(screen(), t('projects.firstProject'), 'button'));
    change(field(screen(), 'title'), '  Repair the gate  ');
    change(field(screen(), 'description'), '  Hinge is loose  ');
    const tree = screen();
    expect(field(tree, 'title').props.value).toBe('  Repair the gate  ');
    const save = byName(tree, t('projects.saveProject'), 'button');
    expect(save.props.type).toBe('submit');
    expect(save.props.disabled).toBe(false);

    await submit(form(tree));

    const saved = db.table('home_projects');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      family_id: h.app.familyId, created_by: h.app.userId, title: 'Repair the gate', description: 'Hinge is loose',
      kind: 'repair', is_diy: true, priority: 'medium', status: 'idea', owner_id: 'member-1', contractor_id: null,
    });
    expect(h.toasts).toEqual({ success: [t('projectsModule.projectSaved')], error: [] });
    const after = screen();
    expect(dialogs(after).some((n) => n.props['aria-label'] === t('dialogTitle.newProject'))).toBe(false);
    dialog(after, /Repair the gate$/);
  });

  it('CONTROL-70637B72DDA9 a project with no name is refused with Name the project', async () => {
    await click(byName(screen(), t('projects.firstProject'), 'button'));
    change(field(screen(), 'title'), '   ');
    await submit(form(screen()));
    expect(db.table('home_projects')).toHaveLength(0);
    expect(h.toasts.error).toEqual([t('projectsModule.nameTheProject')]);
    dialog(screen(), t('dialogTitle.newProject'));
  });

  it('CONTROL-261424400154 a starter scope chip sets the kind and DIY, shows its labour hint, and seeds its materials on save', async () => {
    await click(byName(screen(), t('projects.firstProject'), 'button'));
    change(field(screen(), 'title'), 'Paint the bedroom');
    const tree = screen();
    const chip = nodes(form(tree)).find((n) => n.type === 'button' && /paint room/.test(text(n)));
    expect(chip).toBeDefined();
    expect(chip!.props['aria-pressed']).toBe(false);
    // Hire a pro first, so the chip's DIY is visible as a change.
    await click(byName(tree, t('projects.hireAPro'), 'button'));

    await click(chip!);
    const after = screen();
    const pressed = nodes(form(after)).find((n) => n.type === 'button' && /paint room/.test(text(n)));
    expect(pressed!.props['aria-pressed']).toBe(true);
    expect(field(after, 'kind').props.value).toBe('decor');
    expect(byName(after, t('projects.wellDoIt'), 'button').props['aria-pressed']).toBe(true);
    expect(has(after, 'One weekend for a bedroom')).toBe(true);

    await submit(form(after));
    const project = db.table('home_projects')[0];
    expect(project).toMatchObject({ title: 'Paint the bedroom', kind: 'decor', is_diy: true });
    const materials = db.table('project_materials');
    expect(materials).toHaveLength(6);
    expect(materials.every((m) => m.project_id === project.id && m.family_id === h.app.familyId)).toBe(true);
    expect(materials.map((m) => m.name)).toContain('Interior paint (gallon)');
  });

  it('CONTROL-41B4DA1ACF3B CONTROL-248EECD24F8E the kind select and the room field are saved with the project', async () => {
    await click(byName(screen(), t('projects.firstProject'), 'button'));
    change(field(screen(), 'title'), 'Childproof the stairs');
    const kind = field(screen(), 'kind');
    expect(optionValues(kind)).toEqual(expect.arrayContaining(['repair', 'renovation', 'upgrade', 'outdoor', 'decor', 'safety']));
    change(kind, 'upgrade');
    expect(field(screen(), 'kind').props.value).toBe('upgrade');
    await submit(form(screen()), { room: '  Hallway  ' });
    expect(db.table('home_projects')[0]).toMatchObject({ kind: 'upgrade', room: 'Hallway' });
  });

  it('CONTROL-E7DA8C02B696 CONTROL-C9E76FF8487C CONTROL-8D44071EEF30 Hire a pro shows the contractor picker and We will do it hides it again', async () => {
    await click(byName(screen(), t('projects.firstProject'), 'button'));
    change(field(screen(), 'title'), 'Fix the boiler');
    let tree = screen();
    expect(byName(tree, t('projects.wellDoIt'), 'button').props['aria-pressed']).toBe(true);
    expect(byName(tree, t('projects.hireAPro'), 'button').props['aria-pressed']).toBe(false);
    expect(hasField(tree, 'contractor_id')).toBe(false);

    await click(byName(tree, t('projects.hireAPro'), 'button'));
    tree = screen();
    expect(byName(tree, t('projects.hireAPro'), 'button').props['aria-pressed']).toBe(true);
    expect(byName(tree, t('projects.wellDoIt'), 'button').props['aria-pressed']).toBe(false);
    const picker = field(tree, 'contractor_id');
    expect(optionValues(picker)).toEqual(['', 'contractor-1']);
    expect(text(picker)).toContain('Bell Plumbing · Bell & Sons (plumber)');

    await click(byName(tree, t('projects.wellDoIt'), 'button'));
    expect(hasField(screen(), 'contractor_id')).toBe(false);
    await click(byName(screen(), t('projects.hireAPro'), 'button'));

    await submit(form(screen()), { contractor_id: 'contractor-1' });
    expect(db.table('home_projects')[0]).toMatchObject({ is_diy: false, contractor_id: 'contractor-1' });
  });

  it('CONTROL-9906E40BD8B3 CONTROL-DBD0C20FBB45 CONTROL-BFA9D222171E the priority, status and owner selects are saved as chosen', async () => {
    await click(byName(screen(), t('projects.firstProject'), 'button'));
    change(field(screen(), 'title'), 'Clean the gutters');
    const tree = screen();
    expect(field(tree, 'priority').props.defaultValue).toBe('medium');
    expect(optionValues(field(tree, 'priority'))).toEqual(['high', 'medium', 'low']);
    expect(optionValues(field(tree, 'status'))).toEqual(['idea', 'planning', 'quoting', 'scheduled', 'in_progress', 'on_hold', 'done', 'cancelled']);
    expect(field(tree, 'owner_id').props.defaultValue).toBe('member-1');
    expect(optionValues(field(tree, 'owner_id'))).toEqual(['', 'member-1']);

    await submit(form(tree), { priority: 'high', status: 'scheduled', owner_id: '' });
    expect(db.table('home_projects')[0]).toMatchObject({ priority: 'high', status: 'scheduled', owner_id: null });
  });

  it('CONTROL-C031F255A03E CONTROL-ABB62AAAEF8E the budget and labour fields are stored in cents', async () => {
    await click(byName(screen(), t('projects.firstProject'), 'button'));
    change(field(screen(), 'title'), 'New fence');
    await submit(form(screen()), { budget: '1250.50', labor: '300' });
    expect(db.table('home_projects')[0]).toMatchObject({ budget_cents: 125050, labor_cents: 30000 });
  });

  it('CONTROL-C271DE470229 CONTROL-9DE7B11DF834 the start and finish-by dates are saved as the family typed them', async () => {
    await click(byName(screen(), t('projects.firstProject'), 'button'));
    change(field(screen(), 'title'), 'Reseal the deck');
    expect(field(screen(), 'target_start').props.type).toBe('date');
    await submit(form(screen()), { target_start: '2026-10-20', target_end: '2026-10-25' });
    expect(db.table('home_projects')[0]).toMatchObject({ target_start: '2026-10-20', target_end: '2026-10-25' });
  });

  it('CONTROL-0CBD8B508D10 the project notes are saved trimmed', async () => {
    await click(byName(screen(), t('projects.firstProject'), 'button'));
    change(field(screen(), 'title'), 'Reseal the deck');
    await submit(form(screen()), { notes: '  Buy stain on Friday  ' });
    expect(db.table('home_projects')[0].notes).toBe('Buy stain on Friday');
  });

  it('CONTROL-80B68C2D5A31 the Done column shows three projects until Show all expands it, and Show fewer folds it back', async () => {
    db.seed('home_projects', ['A', 'B', 'C', 'D', 'E'].map((x) => ({ id: `done-${x}`, title: `Finished ${x}`, status: 'done' })));
    const cards = (tree: ReactNode) => allByName(tree, /^.*Finished [A-E]/, 'button').length;
    const tree = screen();
    expect(cards(tree)).toBe(3);
    await click(byName(tree, t('listToggle.showAll', { n: 5 }), 'button'));
    const all = screen();
    expect(cards(all)).toBe(5);
    await click(byName(all, t('listToggle.showFewer'), 'button'));
    expect(cards(screen())).toBe(3);
  });

  it('CONTROL-BB9F3AB696FA CONTROL-96CFF2ADCD72 CONTROL-800F3194418C a project card opens its detail dialog and closing the dialog returns to the board', async () => {
    seedProject({ room: 'Garden', budget_cents: 50000 });
    const board = screen();
    expect(dialogs(board)).toHaveLength(0);
    const card = byName(board, /Fix the fence/, 'button');
    expect(text(card)).toContain('Garden');

    await click(card);
    const tree = screen();
    const detail = dialog(tree, /Fix the fence$/);
    expect(String(detail.props['aria-label'])).toBe('🔧 Fix the fence');
    expect(has(tree, t('projects.schedule'))).toBe(true);

    (detail.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-FB0F02A8CA18 a status button moves the project and says so; a failed move is reported, not claimed', async () => {
    seedProject();
    const tree = await openDetail();
    const statusButtons = ['Getting quotes', 'Scheduled', 'In progress', 'Done'].map((label) => byName(tree, label, 'button'));
    expect(statusButtons).toHaveLength(4);

    await click(byName(tree, 'Done', 'button'));
    expect(row('home_projects', 'project-1')).toMatchObject({ status: 'done', completed_at: '2026-10-10T15:00:00.000Z' });
    expect(h.toasts.success).toEqual(['Fix the fence: done']);

    h.fault = (table, calls) => (table === 'home_projects' && calls.includes('update') ? { message: 'permission denied', code: '42501' } : null);
    await click(byName(screen(), 'In progress', 'button'));
    expect(row('home_projects', 'project-1')!.status).toBe('done');
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.success).toHaveLength(1);
  });

  it('CONTROL-4DE3F0921806 Edit project opens the form filled in and saves the change; a refused save is reported', async () => {
    seedProject({ room: 'Garden', priority: 'high' });
    const tree = await openDetail();
    await click(byName(tree, t('projects.editProject'), 'button'));
    const editing = screen();
    dialog(editing, t('dialogTitle.editProject'));
    expect(field(editing, 'title').props.value).toBe('Fix the fence');
    expect(field(editing, 'room').props.defaultValue).toBe('Garden');
    expect(field(editing, 'priority').props.defaultValue).toBe('high');

    change(field(editing, 'title'), 'Fix the back fence');
    await submit(form(screen()));
    expect(row('home_projects', 'project-1')).toMatchObject({ title: 'Fix the back fence', priority: 'high', room: 'Garden' });
    expect(h.toasts.success).toEqual([t('projectsModule.projectSaved')]);

    // The row is gone (another member deleted it): the update matches nothing.
    await click(byName(screen(), t('projects.editProject'), 'button'));
    db.table('home_projects').splice(0);
    await submit(form(screen()));
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.success).toHaveLength(1);
    dialog(screen(), t('dialogTitle.editProject'));
  });

  it('CONTROL-91C7EBCACF33 Delete project asks first, and only a yes deletes it and closes the detail', async () => {
    seedProject();
    const tree = await openDetail();
    h.confirmAnswer = false;
    await click(byName(tree, t('projects.deleteProject'), 'button'));
    expect(db.table('home_projects')).toHaveLength(1);
    dialog(screen(), /Fix the fence$/);

    h.confirmAnswer = true;
    await click(byName(screen(), t('projects.deleteProject'), 'button'));
    expect(db.table('home_projects')).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('projectsModule.projectDeleted')]);
    const after = screen();
    expect(dialogs(after)).toHaveLength(0);
    expect(has(after, 'Fix the fence')).toBe(false);
  });

  it('CONTROL-C9004DA53152 CONTROL-B4550E8F0696 the materials and quotes tabs switch the panel', async () => {
    seedProject();
    db.seed('project_materials', [{ id: 'mat-1', project_id: 'project-1', name: 'Fence posts' }]);
    db.seed('project_quotes', [
      { id: 'quote-1', project_id: 'project-1', contractor_name: 'Bob Builders', status: 'received', amount_cents: 48000 },
      { id: 'quote-2', project_id: 'project-1', contractor_name: 'Ann Fences', status: 'received', amount_cents: 52000 },
    ]);
    const tree = await openDetail();
    const [materials, quotes] = tabs(tree);
    // Each tab is named whole, with its count in a matched pair of brackets.
    expect(text(materials)).toBe('Materials (1)');
    expect(text(quotes)).toBe('Quotes (2)');
    expect(materials.props['aria-selected']).toBe(true);
    expect(quotes.props['aria-selected']).toBe(false);
    expect(has(tree, 'Fence posts')).toBe(true);

    await click(quotes);
    const onQuotes = screen();
    expect(tabs(onQuotes)[1].props['aria-selected']).toBe(true);
    expect(has(onQuotes, 'Bob Builders')).toBe(true);
    expect(has(onQuotes, 'Fence posts')).toBe(false);

    await click(tabs(onQuotes)[0]);
    expect(has(screen(), 'Fence posts')).toBe(true);
  });

  it('CONTROL-A84E711BF19F Suggest adds the starter scope materials the project lacks, then says when there is nothing to add', async () => {
    seedProject({ title: 'Paint the hallway' });
    db.seed('project_materials', [{ id: 'mat-1', project_id: 'project-1', name: 'Primer' }]);
    const tree = await openDetail('Paint the hallway');
    const suggest = byName(tree, t('projects.suggest'), 'button');
    expect(suggest.props.disabled).toBe(false);

    await click(suggest);
    const added = db.table('project_materials').filter((m) => m.id !== 'mat-1');
    expect(added).toHaveLength(5);
    expect(added.map((m) => m.name)).not.toContain('Primer');
    expect(added.every((m) => m.project_id === 'project-1' && m.created_by === h.app.userId)).toBe(true);
    expect(h.toasts.success).toEqual([t('projects.materialsAddedMany', { count: 5 })]);

    deliver(h, 'project_materials');
    await click(byName(screen(), t('projects.suggest'), 'button'));
    expect(db.table('project_materials')).toHaveLength(6);
    expect(h.toasts.error).toEqual([t('projectsModule.everySuggestedMaterialIsAlready')]);
  });

  it('CONTROL-A23AE1343B69 CONTROL-C9DF0C3817D0 + Material opens the add-material form on the materials tab', async () => {
    seedProject();
    const tree = await openDetail();
    await click(byName(tree, t('projects.material'), 'button'));
    const after = screen();
    dialog(after, t('dialogTitle.addMaterial'));
    expect(field(after, 'name').props.defaultValue).toBe('');
    expect(field(after, 'quantity').props.defaultValue).toBe(1);
  });

  it('CONTROL-2676DE62ACAE CONTROL-247C1CECDE50 + Quote opens the log-a-quote form on the quotes tab', async () => {
    seedProject();
    const tree = await quotesTab();
    expect(allByName(tree, t('projects.material'), 'button')).toHaveLength(0);
    await click(byName(tree, t('projects.quote'), 'button'));
    const after = screen();
    dialog(after, t('dialogTitle.logAQuote'));
    expect(field(after, 'contractor_id').props.value).toBe('');
  });

  it('CONTROL-0D62A2FA24B0 the purchased check marks a material bought at its estimate; a refused toggle is reported', async () => {
    seedProject();
    db.seed('project_materials', [
      { id: 'mat-1', project_id: 'project-1', name: 'Fence posts', est_cost_cents: 1000 },
      { id: 'mat-2', project_id: 'project-1', name: 'Gravel', est_cost_cents: 500 },
    ]);
    const tree = await openDetail();
    await click(byName(tree, 'Mark Fence posts purchased', 'button'));
    expect(row('project_materials', 'mat-1')).toMatchObject({ is_purchased: true, actual_cost_cents: 1000 });
    expect(h.toasts.error).toEqual([]);

    deliver(h, 'project_materials');
    expect(allByName(screen(), 'Mark Fence posts not purchased', 'button')).toHaveLength(1);

    db.table('project_materials').splice(db.table('project_materials').findIndex((m) => m.id === 'mat-2'), 1);
    await click(byName(screen(), 'Mark Gravel purchased', 'button'));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
  });

  it('CONTROL-B5CE2DE20BE8 CONTROL-B3945553AB95 Open link opens a stored web link in a new tab, and never a script link', async () => {
    seedProject();
    db.seed('project_materials', [
      { id: 'mat-1', project_id: 'project-1', name: 'Fence posts', url: 'https://example.com/posts' },
      { id: 'mat-2', project_id: 'project-1', name: 'Gravel', url: 'javascript:alert(1)' },
    ]);
    const tree = await openDetail();
    const links = allByName(tree, t('projects.openLink'), 'a');
    const safe = links.find((a) => a.props.href === 'https://example.com/posts');
    expect(safe).toBeDefined();
    expect(safe!.props.target).toBe('_blank');
    expect(safe!.props.rel).toBe('noreferrer');
    expect(nodes(safe!.props.children as ReactNode).some((n) => n.type === ExternalLink)).toBe(true);
    // A link that is not a safe web link gets no anchor at all, never a dead one.
    expect(links).toHaveLength(1);
    expect(nodes(tree).filter((n) => n.type === 'a' && !n.props.href)).toHaveLength(0);
  });

  it('CONTROL-EEFF99BF89D7 Edit on a material opens its form filled in and saves the change', async () => {
    seedProject();
    db.seed('project_materials', [{ id: 'mat-1', project_id: 'project-1', name: 'Fence posts', quantity: 4, est_cost_cents: 1250 }]);
    const tree = await openDetail();
    await click(byName(tree, t('itemAction.edit', { name: 'Fence posts' }), 'button'));
    const editing = screen();
    dialog(editing, t('dialogTitle.editMaterial'));
    expect(field(editing, 'name').props.defaultValue).toBe('Fence posts');
    expect(field(editing, 'est').props.defaultValue).toBe('12.5');
    await submit(form(editing), { quantity: '6' });
    expect(row('project_materials', 'mat-1')).toMatchObject({ name: 'Fence posts', quantity: 6, est_cost_cents: 1250 });
    expect(h.toasts.success).toEqual([t('projectsModule.materialSaved')]);
    expect(dialogs(screen()).some((n) => n.props['aria-label'] === t('dialogTitle.editMaterial'))).toBe(false);
  });

  it('CONTROL-1603EB606D79 Delete on a material asks first and a yes removes it from the list', async () => {
    seedProject();
    db.seed('project_materials', [{ id: 'mat-1', project_id: 'project-1', name: 'Fence posts' }]);
    const tree = await openDetail();
    const label = t('itemAction.delete', { name: 'Fence posts' });
    h.confirmAnswer = false;
    await click(byName(tree, label, 'button'));
    expect(db.table('project_materials')).toHaveLength(1);

    h.confirmAnswer = true;
    await click(byName(screen(), label, 'button'));
    expect(db.table('project_materials')).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('projectsModule.materialRemoved')]);
    expect(allByName(screen(), label)).toHaveLength(0);
  });

  it('CONTROL-76AED331A087 CONTROL-984DB8528F54 the material dialog closes from its close control and from Cancel without saving', async () => {
    seedProject();
    const tree = await openDetail();
    await click(byName(tree, t('projects.material'), 'button'));
    (dialog(screen(), t('dialogTitle.addMaterial')).props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(1);

    await click(byName(screen(), t('projects.material'), 'button'));
    await click(byName(screen(), t('projects.cancel'), 'button'));
    expect(dialogs(screen())).toHaveLength(1);
    expect(db.table('project_materials')).toHaveLength(0);
  });

  it('CONTROL-FB60886531AA CONTROL-1A00868B6657 CONTROL-98FF6E443FF9 CONTROL-A4FD560C1FC7 CONTROL-AAAB1296D481 CONTROL-E1F8C5462BB6 CONTROL-040BC36A6474 CONTROL-9B74B3AF6969 CONTROL-EE4F234B5C3A CONTROL-3E7053BB2AA7 CONTROL-19B4998C42FA adding a material saves every field it was given', async () => {
    seedProject();
    const tree = await openDetail();
    await click(byName(tree, t('projects.material'), 'button'));
    const adding = screen();
    const purchased = byName(adding, t('projects.purchased'), 'button');
    expect(purchased.props['aria-pressed']).toBe(false);
    await click(purchased);
    const toggled = screen();
    expect(byName(toggled, t('projects.purchased'), 'button').props['aria-pressed']).toBe(true);
    const save = byName(toggled, t('projects.saveMaterial'), 'button');
    expect(save.props.type).toBe('submit');

    await submit(form(toggled), {
      name: '  Fence posts  ', quantity: '4', unit: ' each ', est: '12.50', actual: '11', store: ' Hardware Co ',
      url: ' https://example.com/posts ', notes: ' pressure treated ',
    });
    const saved = db.table('project_materials');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      family_id: h.app.familyId, project_id: 'project-1', created_by: h.app.userId, name: 'Fence posts', quantity: 4, unit: 'each',
      est_cost_cents: 1250, actual_cost_cents: 1100, is_purchased: true, store: 'Hardware Co', url: 'https://example.com/posts', notes: 'pressure treated',
    });
    expect(h.toasts.success).toEqual([t('projectsModule.materialSaved')]);
    expect(dialogs(screen())).toHaveLength(1);
  });

  it('CONTROL-FB60886531AA CONTROL-19B4998C42FA a material without a name is refused, and a failed save keeps the form open with the error', async () => {
    seedProject();
    const tree = await openDetail();
    await click(byName(tree, t('projects.material'), 'button'));
    await submit(form(screen()), { name: '   ' });
    expect(h.toasts.error).toEqual([t('projectsModule.nameTheMaterial')]);
    expect(db.table('project_materials')).toHaveLength(0);

    h.fault = (table, calls) => (table === 'project_materials' && calls.includes('insert') ? { message: 'permission denied', code: '42501' } : null);
    await submit(form(screen()), { name: 'Gravel' });
    expect(db.table('project_materials')).toHaveLength(0);
    expect(h.toasts.error).toHaveLength(2);
    expect(h.toasts.success).toEqual([]);
    dialog(screen(), t('dialogTitle.addMaterial'));
    expect(byName(screen(), t('projects.saveMaterial'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-1C24BD79989E Received on a requested quote opens it for its number and saves it as received', async () => {
    seedProject({ is_diy: false });
    db.seed('project_quotes', [{ id: 'quote-1', project_id: 'project-1', contractor_name: 'Bob Builders', amount_cents: 0, status: 'requested' }]);
    const tree = await openDetail();
    await click(byName(tree, t('projects.received'), 'button'));
    const editing = screen();
    dialog(editing, t('dialogTitle.editQuote'));
    expect(field(editing, 'status').props.defaultValue).toBe('received');
    await submit(form(editing), { amount: '480' });
    expect(row('project_quotes', 'quote-1')).toMatchObject({ status: 'received', amount_cents: 48000, received_on: '2026-10-10' });
    expect(h.toasts.success).toEqual([t('projectsModule.quoteSaved')]);
  });

  it('CONTROL-C1DF95010129 Accept takes the quote, declines the other accepted one, and schedules the project with that contractor', async () => {
    seedProject({ is_diy: false, status: 'quoting' });
    db.seed('project_quotes', [
      { id: 'quote-1', project_id: 'project-1', contractor_name: 'Bell Plumbing', contractor_id: 'contractor-1', amount_cents: 50000, status: 'received' },
      { id: 'quote-2', project_id: 'project-1', contractor_name: 'Old Pick', amount_cents: 70000, status: 'accepted' },
    ]);
    const tree = await openDetail();
    const accepts = allByName(tree, t('projects.accept'), 'button');
    expect(accepts).toHaveLength(1);
    await click(accepts[0]);
    expect(row('project_quotes', 'quote-1')!.status).toBe('accepted');
    expect(row('project_quotes', 'quote-2')!.status).toBe('declined');
    expect(row('home_projects', 'project-1')).toMatchObject({ contractor_id: 'contractor-1', status: 'scheduled' });
    expect(h.toasts.error).toEqual([]);
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.success[0]).toMatch(/^Accepted Bell Plumbing at .*500/);
  });

  it('CONTROL-C1DF95010129 an acceptance that does not land stops there and never says Accepted', async () => {
    seedProject({ is_diy: false, status: 'quoting' });
    db.seed('project_quotes', [{ id: 'quote-1', project_id: 'project-1', contractor_name: 'Bell Plumbing', amount_cents: 50000, status: 'received' }]);
    const tree = await openDetail();
    db.table('project_quotes').splice(0);
    await click(byName(tree, t('projects.accept'), 'button'));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toEqual([]);
    expect(row('home_projects', 'project-1')).toMatchObject({ status: 'quoting', contractor_id: null });
  });

  it('CONTROL-36A9A0B4ED3E Decline quote marks a received quote declined', async () => {
    seedProject({ is_diy: false });
    db.seed('project_quotes', [{ id: 'quote-1', project_id: 'project-1', contractor_name: 'Bob Builders', amount_cents: 50000, status: 'received' }]);
    const tree = await openDetail();
    await click(byName(tree, t('projects.declineQuote'), 'button'));
    expect(row('project_quotes', 'quote-1')!.status).toBe('declined');
    expect(row('home_projects', 'project-1')!.status).toBe('planning');
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-4BC79C3D43F0 Undo on an accepted quote puts it back to received', async () => {
    seedProject({ is_diy: false });
    db.seed('project_quotes', [{ id: 'quote-1', project_id: 'project-1', contractor_name: 'Bob Builders', amount_cents: 50000, status: 'accepted' }]);
    const tree = await openDetail();
    expect(allByName(tree, t('projects.accept'), 'button')).toHaveLength(0);
    await click(byName(tree, t('projects.undo'), 'button'));
    expect(row('project_quotes', 'quote-1')!.status).toBe('received');
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-B42643473764 Edit quote opens the quote filled in and saves the change', async () => {
    seedProject({ is_diy: false });
    db.seed('project_quotes', [{ id: 'quote-1', project_id: 'project-1', contractor_name: 'Bob Builders', amount_cents: 50000, status: 'received', lead_time_days: 7 }]);
    const tree = await openDetail();
    await click(byName(tree, t('projects.editQuote'), 'button'));
    const editing = screen();
    dialog(editing, t('dialogTitle.editQuote'));
    expect(field(editing, 'contractor_name').props.defaultValue).toBe('Bob Builders');
    expect(field(editing, 'amount').props.defaultValue).toBe('500');
    expect(field(editing, 'lead_time_days').props.defaultValue).toBe(7);
    await submit(form(editing), { amount: '450' });
    expect(row('project_quotes', 'quote-1')).toMatchObject({ amount_cents: 45000, contractor_name: 'Bob Builders', lead_time_days: 7 });
    expect(h.toasts.success).toEqual([t('projectsModule.quoteSaved')]);
  });

  it('CONTROL-B1572F674876 Delete quote asks first and a yes removes it from the list', async () => {
    seedProject({ is_diy: false });
    db.seed('project_quotes', [{ id: 'quote-1', project_id: 'project-1', contractor_name: 'Bob Builders', amount_cents: 50000 }]);
    const tree = await openDetail();
    h.confirmAnswer = false;
    await click(byName(tree, t('projects.deleteQuote'), 'button'));
    expect(db.table('project_quotes')).toHaveLength(1);
    h.confirmAnswer = true;
    await click(byName(screen(), t('projects.deleteQuote'), 'button'));
    expect(db.table('project_quotes')).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('projectsModule.quoteRemoved')]);
    expect(allByName(screen(), t('projects.deleteQuote'))).toHaveLength(0);
  });

  it('CONTROL-B079D7F1DF73 CONTROL-A5B5F31893FE the quote dialog closes from its close control and from Cancel without saving', async () => {
    seedProject();
    await quotesTab();
    await click(byName(screen(), t('projects.quote'), 'button'));
    (dialog(screen(), t('dialogTitle.logAQuote')).props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(1);

    await click(byName(screen(), t('projects.quote'), 'button'));
    await click(byName(screen(), t('projects.cancel'), 'button'));
    expect(dialogs(screen())).toHaveLength(1);
    expect(db.table('project_quotes')).toHaveLength(0);
  });

  it('CONTROL-36007C255EF9 CONTROL-22519BB8C461 picking a contractor from the book names the quote after them; someone new must be named', async () => {
    seedProject();
    await quotesTab();
    await click(byName(screen(), t('projects.quote'), 'button'));
    let tree = screen();
    expect(field(tree, 'contractor_name').props.placeholder).toBe('Bell Plumbing');
    await submit(form(tree), { contractor_name: '', amount: '500' });
    expect(h.toasts.error).toEqual([t('projectsModule.whoIsTheQuoteFrom')]);
    expect(db.table('project_quotes')).toHaveLength(0);

    change(field(screen(), 'contractor_id'), 'contractor-1');
    tree = screen();
    expect(field(tree, 'contractor_id').props.value).toBe('contractor-1');
    await submit(form(tree), { contractor_name: '', amount: '500' });
    expect(db.table('project_quotes')).toHaveLength(1);
    expect(db.table('project_quotes')[0]).toMatchObject({ contractor_id: 'contractor-1', contractor_name: 'Bell Plumbing', amount_cents: 50000 });
  });

  it('CONTROL-3961CFC48AF5 CONTROL-3FEAA8E37E30 a received quote needs an amount, and a requested one is logged without one', async () => {
    seedProject();
    await quotesTab();
    await click(byName(screen(), t('projects.quote'), 'button'));
    const tree = screen();
    expect(field(tree, 'status').props.defaultValue).toBe('received');
    expect(optionValues(field(tree, 'status'))).toEqual(['requested', 'received', 'accepted', 'declined', 'expired']);
    await submit(form(tree), { contractor_name: 'Bob Builders', amount: '' });
    expect(h.toasts.error).toEqual([t('projectsModule.enterTheQuotedAmount')]);
    expect(db.table('project_quotes')).toHaveLength(0);

    await submit(form(screen()), { contractor_name: 'Bob Builders', amount: '', status: 'requested' });
    expect(db.table('project_quotes')[0]).toMatchObject({ contractor_name: 'Bob Builders', status: 'requested', amount_cents: 0, received_on: null });
  });

  it('CONTROL-A48FA324910D CONTROL-EBB4046C1B5E CONTROL-D577C7CB8DE8 CONTROL-E9FFAD810E9E CONTROL-32FCEF2052C5 CONTROL-1922FB2DF157 CONTROL-9F8FECC600E8 logging a quote saves its lead time, dates, materials flag and notes', async () => {
    seedProject();
    await quotesTab();
    await click(byName(screen(), t('projects.quote'), 'button'));
    const tree = screen();
    expect(field(tree, 'received_on').props.defaultValue).toBe('2026-10-10');
    const includes = byName(tree, t('projects.includesMaterials'), 'button');
    expect(includes.props['aria-pressed']).toBe(false);
    await click(includes);
    const after = screen();
    expect(byName(after, t('projects.includesMaterials'), 'button').props['aria-pressed']).toBe(true);
    const save = byName(after, t('projects.saveQuote'), 'button');
    expect(save.props.type).toBe('submit');
    expect(save.props.disabled).toBe(false);

    await submit(form(after), {
      contractor_name: ' Bob Builders ', amount: '1200.75', lead_time_days: '14', received_on: '2026-10-08', valid_until: '2026-11-08', notes: ' 50% deposit ',
    });
    expect(db.table('project_quotes')).toHaveLength(1);
    expect(db.table('project_quotes')[0]).toMatchObject({
      family_id: h.app.familyId, project_id: 'project-1', created_by: h.app.userId, contractor_id: null, contractor_name: 'Bob Builders',
      amount_cents: 120075, includes_materials: true, lead_time_days: 14, received_on: '2026-10-08', valid_until: '2026-11-08', status: 'received', notes: '50% deposit',
    });
    expect(h.toasts.success).toEqual([t('projectsModule.quoteSaved')]);
    expect(dialogs(screen())).toHaveLength(1);
  });

  it('CONTROL-A48FA324910D CONTROL-9F8FECC600E8 a quote save the database refuses keeps the form open with the error', async () => {
    seedProject();
    await quotesTab();
    await click(byName(screen(), t('projects.quote'), 'button'));
    h.fault = (table, calls) => (table === 'project_quotes' && calls.includes('insert') ? { message: 'permission denied', code: '42501' } : null);
    await submit(form(screen()), { contractor_name: 'Bob Builders', amount: '100' });
    expect(db.table('project_quotes')).toHaveLength(0);
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.success).toEqual([]);
    dialog(screen(), t('dialogTitle.logAQuote'));
    expect(byName(screen(), t('projects.saveQuote'), 'button').props.disabled).toBe(false);
  });
});
