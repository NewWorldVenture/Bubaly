// components/modules/behavior-module.tsx — the Behavior page. A parent or an
// adult logs how a child is doing (behavior_logs: who, kind, category, points,
// when, a note), filters the list by child, removes an entry, and asks for an AI
// parenting insight. Every control on the screen and in its dialog is driven
// here the way a user would: click, pick, type, submit; and the outcome is read
// back from the database, the screen, the toasts and the request it sends.
//
// The REAL BehaviorModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider,
// the UI primitives (plain host elements), the browser's `confirm` and `fetch`.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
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
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// The shared ErrorState with its retry button, so the retry is reachable as
// the user sees it (as tests/contacts-current-read-state.test.ts does).
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { BehaviorModule } = await import('@/components/modules/behavior-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let confirmSpy: ReturnType<typeof vi.fn>;
let fetchSpy: ReturnType<typeof vi.fn>;

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const CLEO = { id: 'member-2', display_name: 'Cleo', role: 'child', is_active: true, color: null, birthday: null };
const DAN = { id: 'member-3', display_name: 'Dan', role: 'teen', is_active: true, color: null, birthday: null };

const log = (id: string, member: string, note: string, extra: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, member_id: member, kind: 'positive', category: 'kindness', note, points: 1,
  occurred_at: '2026-10-08T12:00:00.000Z', logged_by: 'user-1', created_at: '2026-10-08T12:00:00.000Z', ...extra,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true;
  // The family keeps New York's clock; the device is whatever TZ runs the suite.
  h.timeZone = 'America/New_York';
  h.app.members = [ADA, CLEO, DAN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  confirmSpy = vi.fn(() => true);
  vi.stubGlobal('confirm', confirmSpy);
  fetchSpy = vi.fn(async () => new Response(JSON.stringify({ insight: 'Cleo is kind most days.', tips: ['Praise it', 'Name it'] }), { status: 200 }));
  vi.stubGlobal('fetch', fetchSpy);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(BehaviorModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const logRows = () => db.table('behavior_logs');
/** The Delete button on the entry with this id, as it sits on the screen. */
function deleteOf(tree: ReactNode, id: string): Node {
  const row = nodes(tree).find((node) => node.key === id);
  if (!row) throw new Error(`entry ${id} is not on screen`);
  return byName(row, t('behavior.delete'), 'button');
}

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const optionLabels = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node));

/** Open the Log behavior dialog and return the screen with it open. */
async function openLog(): Promise<ReactNode> {
  await click(byName(screen(), t('behavior.logBehavior'), 'button'));
  return screen();
}

/** Pick the child, so the insert has someone to be about, and submit. */
async function logFor(edit: (tree: ReactNode) => void): Promise<void> {
  let tree: ReactNode = await openLog();
  change(field(tree, t('behavior.child')), CLEO.id);
  tree = screen();
  edit(tree);
  await submit(form(screen()));
}

describe('the behavior page', () => {
  it('CONTROL-0EA2A8E63CFE a failed read shows the error with a retry that re-reads the log', async () => {
    db.seed('behavior_logs', [log('log-1', CLEO.id, 'Shared her lunch')]);
    h.readErrors = { behavior_logs: 'network down' };
    const broken = screen();
    const alert = nodes(broken).find((node) => node.props.role === 'alert');
    expect(text(alert)).toContain(t('behaviorModule.couldNotLoadBehaviorLogs'));
    expect(has(broken, 'Shared her lunch')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['behavior_logs']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Shared her lunch')).toBe(true);
  });

  it('CONTROL-BFE01DB67751 the child filter narrows the list to one child and back to all kids', async () => {
    db.seed('behavior_logs', [log('log-1', CLEO.id, 'Shared her lunch'), log('log-2', DAN.id, 'Finished homework early')]);
    const tree = screen();
    const filter = nodes(tree).find((node) => node.type === 'select' && node.props['aria-label'] === t('behavior.child'));
    expect(filter, 'the filter is named for what it picks').toBeTruthy();
    expect(filter!.props.value).toBe('all');
    expect(optionValues(filter!)).toEqual(['all', ADA.id, CLEO.id, DAN.id]);
    expect(optionLabels(filter!)).toEqual([t('behavior.allKids'), 'Ada', 'Cleo', 'Dan']);

    change(filter!, DAN.id);
    const danOnly = screen();
    expect(has(danOnly, 'Finished homework early')).toBe(true);
    expect(has(danOnly, 'Shared her lunch')).toBe(false);

    change(nodes(danOnly).find((node) => node.type === 'select' && node.props['aria-label'] === t('behavior.child'))!, 'all');
    const everyone = screen();
    expect(has(everyone, 'Finished homework early')).toBe(true);
    expect(has(everyone, 'Shared her lunch')).toBe(true);
  });

  it('CONTROL-0579FDE0D36B the Independence link goes to the independence page', () => {
    const link = byName(screen(), t('behavior.independence'), 'a');
    expect(link.props.href).toBe('/dashboard/independence');
  });

  it('CONTROL-8840C4EE2393 Log behavior opens a blank dialog prefilled with the family clock, and only a manager is offered it', async () => {
    expect(dialogs(screen())).toEqual([]);
    const tree = await openLog();
    expect(dialogs(tree).map((node) => node.props['aria-label'])).toEqual([t('dialogTitle.logBehavior')]);
    expect(field(tree, t('behavior.child')).props.value).toBe('');
    expect(field(tree, t('behavior.kind')).props.value).toBe('positive');
    expect(field(tree, t('behavior.category')).props.value).toBe('responsibility');
    expect(field(tree, t('behavior.pointsOptional')).props.value).toBe('1');
    // 15:00 UTC is 11:00 on the family's (New York) wall clock, whatever the device's zone.
    expect(field(tree, t('behavior.when')).props.value).toBe('2026-10-10T11:00');
    expect(field(tree, t('behavior.note')).props.value).toBe('');

    for (const role of ['teen', 'child', 'caregiver']) {
      resetHookSlots(h.hooks);
      Object.assign(h.app, { role });
      expect(allByName(screen(), t('behavior.logBehavior'), 'button'), `${role} is offered Log behavior`).toEqual([]);
    }
  });

  describe('the AI parenting insight', () => {
    it('CONTROL-C06EE9440D21 Generate asks for an insight about the filtered child, shows it pending, then shows the insight and tips', async () => {
      let answer!: (response: Response) => void;
      fetchSpy.mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
      let tree = screen();
      change(nodes(tree).find((node) => node.type === 'select' && node.props['aria-label'] === t('behavior.child'))!, CLEO.id);
      tree = screen();

      const generate = byName(tree, t('behavior.generate'), 'button');
      const running = (generate.props.onClick as () => Promise<void>)();
      const pending = screen();
      expect(byName(pending, t('behavior.generate'), 'button').props.disabled).toBe(true);
      expect(byName(pending, t('behavior.generate'), 'button').props['data-loading']).toBe(true);

      answer(new Response(JSON.stringify({ insight: 'Cleo is kind most days.', tips: ['Praise it', 'Name it'] }), { status: 200 }));
      await running;
      await settle();

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('/api/behavior/insight');
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ memberId: CLEO.id });

      const done = screen();
      expect(byName(done, t('behavior.generate'), 'button').props.disabled).toBe(false);
      expect(has(done, 'Cleo is kind most days.')).toBe(true);
      expect(nodes(done).filter((node) => node.type === 'li').map((node) => text(node))).toEqual(['Praise it', 'Name it']);
    });

    it('Generate for all kids sends no member, and a network failure says it could not generate', async () => {
      fetchSpy.mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
      await click(byName(screen(), t('behavior.generate'), 'button'));
      expect(JSON.parse((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body as string)).toEqual({});
      expect(has(screen(), t('behaviorModule.couldNotGenerateInsight'))).toBe(true);
    });

    it('Generate shows why the server refused, not a blank insight', async () => {
      fetchSpy.mockImplementationOnce(async () => new Response(JSON.stringify({ error: t('insight.tooManyBehaviorInsightRequests') }), { status: 429 }));
      await click(byName(screen(), t('behavior.generate'), 'button'));
      const refused = screen();
      const alert = nodes(refused).find((node) => node.props.role === 'alert');
      expect(text(alert)).toBe(t('insight.tooManyBehaviorInsightRequests'));

      // A refusal with no readable body still says it could not generate.
      fetchSpy.mockImplementationOnce(async () => new Response('Bad gateway', { status: 502 }));
      await click(byName(refused, t('behavior.generate'), 'button'));
      expect(text(nodes(screen()).find((node) => node.props.role === 'alert'))).toBe(t('behaviorModule.couldNotGenerateInsight'));

      // A good answer afterwards is shown as the insight, not as an error.
      await click(byName(screen(), t('behavior.generate'), 'button'));
      const healed = screen();
      expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
      expect(has(healed, 'Cleo is kind most days.')).toBe(true);
    });

    it('is not offered to a reader who sees only their own notes', () => {
      Object.assign(h.app, { role: 'teen' });
      const tree = screen();
      expect(allByName(tree, t('behavior.generate'), 'button')).toEqual([]);
      expect(has(tree, t('behaviorModule.onlyTheNotesYouLogged'))).toBe(true);
    });
  });

  describe('an entry in the log', () => {
    it('CONTROL-D932E3FFCAB1 Delete asks first, then deletes the entry; a refused or failed delete is reported', async () => {
      db.seed('behavior_logs', [log('log-1', CLEO.id, 'Shared her lunch'), log('log-2', DAN.id, 'Finished homework early')]);
      const tree = screen();
      expect(allByName(tree, t('behavior.delete'), 'button')).toHaveLength(2);

      // Cancelling the question leaves the entry alone.
      confirmSpy.mockReturnValueOnce(false);
      await click(deleteOf(tree, 'log-1'));
      expect(confirmSpy).toHaveBeenLastCalledWith(t('behaviorModule.deleteThisEntry'));
      expect(logRows().map((row) => row.id)).toEqual(['log-1', 'log-2']);
      expect(h.toasts.success).toEqual([]);

      await click(deleteOf(screen(), 'log-1'));
      expect(logRows().map((row) => row.id)).toEqual(['log-2']);
      expect(h.toasts.success).toEqual([t('behaviorModule.deleted')]);
      // The screen drops it at once: behavior_logs is not realtime-published,
      // so nothing else would.
      expect(has(screen(), 'Shared her lunch')).toBe(false);
      expect(has(screen(), 'Finished homework early')).toBe(true);

      // A delete the database refuses is reported, not toasted as done.
      faultOn = (table, calls) => (table === 'behavior_logs' && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(deleteOf(screen(), 'log-2'));
      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(logRows().map((row) => row.id)).toEqual(['log-2']);

      // A delete RLS filters away (nothing removed) is not reported as deleted.
      faultOn = null;
      db.table('behavior_logs').splice(0);
      await click(deleteOf(screen(), 'log-2'));
      expect(h.toasts.error).toEqual([describeDbError(fail), t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([t('behaviorModule.deleted')]);
    });

    it('offers Delete only to a manager', () => {
      db.seed('behavior_logs', [log('log-1', CLEO.id, 'Shared her lunch')]);
      Object.assign(h.app, { role: 'caregiver' });
      const tree = screen();
      expect(has(tree, 'Shared her lunch')).toBe(true);
      expect(allByName(tree, t('behavior.delete'), 'button')).toEqual([]);
    });
  });

  describe('the Log behavior dialog', () => {
    it('CONTROL-A53A0BE0616E closing the dialog dismisses it without writing', async () => {
      const tree = await openLog();
      const dialog = dialogs(tree)[0];
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toEqual([]);
      expect(logRows()).toEqual([]);
    });

    it('CONTROL-B07DDCD6E9C5 submitting the form logs the entry by the signed-in adult in this family and closes the dialog', async () => {
      await logFor(() => {});
      expect(logRows()).toHaveLength(1);
      expect(logRows()[0]).toMatchObject({
        family_id: FAMILY, logged_by: 'user-1', member_id: CLEO.id, kind: 'positive', category: 'responsibility',
        points: 1, note: null, occurred_at: '2026-10-10T15:00:00.000Z',
      });
      expect(h.toasts.success).toEqual([t('behaviorModule.noteLogged')]);
      expect(h.toasts.error).toEqual([]);
      expect(dialogs(screen())).toEqual([]);
    });

    it('a logged entry shows in the list at once', async () => {
      expect(has(screen(), t('behavior.noBehaviorLoggedYet'))).toBe(true);
      await logFor((tree) => change(field(tree, t('behavior.note')), 'Read to her brother'));
      const after = screen();
      expect(has(after, 'Read to her brother')).toBe(true);
      expect(has(after, t('behavior.noBehaviorLoggedYet'))).toBe(false);
      expect(allByName(after, t('behavior.delete'), 'button')).toHaveLength(1);
    });

    it('CONTROL-F99E9A3CDF76 the Child picker names whom the entry is about', async () => {
      const tree = await openLog();
      const child = field(tree, t('behavior.child'));
      expect(child.type).toBe('select');
      expect(optionValues(child)).toEqual(['', ADA.id, CLEO.id, DAN.id]);
      expect(optionLabels(child)[0]).toBe(t('behavior.select'));
      change(child, DAN.id);
      expect(field(screen(), t('behavior.child')).props.value).toBe(DAN.id);
      await submit(form(screen()));
      expect(logRows()[0].member_id).toBe(DAN.id);
    });

    it('CONTROL-1DF025D50D46 the Kind picker records a concern', async () => {
      await logFor((tree) => {
        const kind = field(tree, t('behavior.kind'));
        expect(kind.type).toBe('select');
        expect(optionValues(kind)).toEqual(['positive', 'concern', 'neutral']);
        expect(optionLabels(kind)).toEqual(['Positive', 'Concern', 'Neutral']);
        change(kind, 'concern');
      });
      expect(logRows()[0].kind).toBe('concern');
    });

    it('CONTROL-2A5413B5558B the Category picker records the category', async () => {
      await logFor((tree) => {
        const category = field(tree, t('behavior.category'));
        expect(category.type).toBe('select');
        expect(optionValues(category)).toContain('honesty');
        change(category, 'honesty');
      });
      expect(logRows()[0].category).toBe('honesty');
    });

    it('CONTROL-A8B93220FFAD the Points box records negative points as a number', async () => {
      await logFor((tree) => {
        const points = field(tree, t('behavior.pointsOptional'));
        expect(points.type).toBe('input');
        expect(points.props.type).toBe('number');
        change(points, '-3');
      });
      expect(logRows()[0].points).toBe(-3);
    });

    it('CONTROL-9D54D0F8C83A the When box reads the family clock and saves that instant', async () => {
      await logFor((tree) => {
        const when = field(tree, t('behavior.when'));
        expect(when.type).toBe('input');
        expect(when.props.type).toBe('datetime-local');
        change(when, '2026-10-09T18:30');
      });
      // 18:30 in New York (EDT, UTC-4) — never the device's 18:30.
      expect(logRows()[0].occurred_at).toBe('2026-10-09T22:30:00.000Z');
    });

    it('CONTROL-C160290A06E1 the Note box records what happened, trimmed', async () => {
      await logFor((tree) => {
        const note = field(tree, t('behavior.note'));
        expect(note.type).toBe('textarea');
        expect(note.props.placeholder).toBe(t('behavior.whatHappened'));
        change(note, '  Helped Dan tidy up  ');
      });
      expect(logRows()[0].note).toBe('Helped Dan tidy up');
    });

    it('CONTROL-68CC7EEEF38B Cancel closes the dialog without writing', async () => {
      const tree = await openLog();
      change(field(tree, t('behavior.note')), 'Not saved');
      const cancel = byName(screen(), t('behavior.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toEqual([]);
      expect(logRows()).toEqual([]);
      expect(h.toasts.success).toEqual([]);
    });

    it('CONTROL-2F9EC0F067C0 Log it is the form submit, shows pending while saving, and keeps the dialog open on a failed write', async () => {
      let tree: ReactNode = await openLog();
      change(field(tree, t('behavior.child')), CLEO.id);
      tree = screen();
      const logIt = byName(tree, 'Log it', 'button');
      expect(logIt.props.type).toBe('submit');
      expect(logIt.props.disabled).toBe(false);

      const running = (form(tree).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: {} });
      expect(byName(screen(), 'Log it', 'button').props.disabled).toBe(true);
      await running;
      await settle();
      expect(logRows()).toHaveLength(1);

      faultOn = (table, calls) => (table === 'behavior_logs' && calls.some((c) => c.method === 'insert') ? fail : null);
      tree = await openLog();
      change(field(tree, t('behavior.child')), DAN.id);
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(logRows()).toHaveLength(1);
      expect(dialogs(screen()).map((node) => node.props['aria-label'])).toEqual([t('dialogTitle.logBehavior')]);
      expect(byName(screen(), 'Log it', 'button').props.disabled).toBe(false);
    });
  });
});
