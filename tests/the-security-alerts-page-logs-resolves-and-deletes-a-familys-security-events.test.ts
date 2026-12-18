// components/modules/security-module.tsx — the Security Alerts page. A family
// logs an alarm, a camera event or a sensor alert, filters the log by open and
// resolved, marks an event resolved (or reopens it), and deletes one.
//
// The REAL SecurityModule, rendered with tests/helpers/module-harness.tsx,
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook (its list is the screen, and changes only when the component
// re-reads it — `home_security_events` is not in the realtime publication, so
// that is exactly what production does), the Supabase client, app context,
// toast, the locale provider, the UI primitives (plain host elements) and the
// browser's own `confirm()`.
//
// The family's clock is New York and the device runs in whatever TZ the suite
// is given.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { SECURITY_KINDS, SECURITY_SEVERITIES } from '@/lib/home/security';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
/** The network between the page and the database: a write can be held. */
const wire = vi.hoisted(() => ({ gate: null as Promise<void> | null }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The harness states, with an error state that keeps its retry.
vi.mock('@/components/ui/states', async () => {
  const { createElement: el } = await import('react');
  const { ui } = await import('./helpers/module-harness');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry: () => void }) =>
      el('div', { role: 'alert' }, message, el('button', { type: 'button', onClick: onRetry }, 'Try again')),
  };
});

const { SecurityModule } = await import('@/components/modules/security-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TABLE = 'home_security_events';
const FAMILY = h.app.familyId;
const NOW = '2026-10-13T12:00:00.000Z'; // 8 AM on Tuesday the 13th in New York
const fail = { code: 'XX000', message: 'database unavailable' };

type Row = Record<string, unknown>;
let db: ReturnType<typeof createInMemorySupabase>;
/** What the browser's confirm() was asked, and what it answers. */
let asked: string[];
let confirmAnswer: boolean;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = {
    table: (name: string) => db.table(name),
    rpc: (name: string, args?: Record<string, unknown>) => db.rpc(name, args),
    from: (table: string) => {
      const builder = db.from(table);
      // A held write answers only once the gate opens.
      const held: typeof builder = new Proxy(builder, {
        get(target, key) {
          if (key === 'then' && wire.gate) {
            const gate = wire.gate;
            return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
              gate.then(() => (target as unknown as PromiseLike<unknown>).then(resolve, reject));
          }
          const value = Reflect.get(target, key);
          if (typeof value !== 'function') return value;
          return (...args: unknown[]) => {
            const result = Reflect.apply(value, target, args);
            return result === target ? held : result;
          };
        },
      });
      return held;
    },
  };
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  h.timeZone = 'America/New_York';
  wire.gate = null;
  asked = []; confirmAnswer = true;
  vi.stubGlobal('confirm', (message: string) => { asked.push(message); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function event(id: string, title: string, extra: Row = {}): Row {
  return {
    id, family_id: FAMILY, kind: 'alert', severity: 'info', title, detail: null,
    occurred_at: '2026-10-12T03:00:00.000Z', resolved: false, resolved_at: null, created_by: 'user-1', ...extra,
  };
}
/** Two open events (one critical) and one resolved test. */
function seedEvents() {
  db.seed(TABLE, [
    event('ev-door', 'Back door forced', { kind: 'door', severity: 'critical', detail: 'Lock scratched', occurred_at: '2026-10-12T03:00:00.000Z' }),
    event('ev-smoke', 'Kitchen smoke alarm', { kind: 'smoke', severity: 'warning', occurred_at: '2026-10-10T18:00:00.000Z' }),
    event('ev-test', 'Monthly siren test', { kind: 'test', severity: 'info', occurred_at: '2026-10-01T15:00:00.000Z', resolved: true, resolved_at: '2026-10-01T16:00:00.000Z' }),
  ]);
}

const screen = () => render(h.hooks, createElement(SecurityModule));
function one<T>(found: T[], what: string): T {
  if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`);
  return found[0];
}
const stored = (id: string): Row => one(db.table(TABLE).filter((row) => row.id === id), `stored event ${id}`);
const storedByTitle = (title: string) => db.table(TABLE).filter((row) => row.title === title);

/** An event's row on the screen. */
const rows = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'div' && typeof n.props.className === 'string'
  && n.props.className.includes('rounded-xl border bg-surface/40'));
const titlesShown = (tree: ReactNode) => rows(tree).map((n) => text(nodes(n).find((c) => c.type === 'p')!).split(' · ')[0].trim());
const rowOf = (tree: ReactNode, title: string) => one(rows(tree).filter((n) => text(n).includes(title)), `row for ${title}`);
/** The resolve/reopen button: its name is its title. */
const toggleOf = (tree: ReactNode, title: string) =>
  one(nodes(rowOf(tree, title)).filter((n) => n.type === 'button' && typeof n.props.title === 'string'), `resolve toggle of ${title}`);
const deleteOf = (tree: ReactNode, title: string) => one(allByName(rowOf(tree, title), t('security.delete'), 'button'), `delete of ${title}`);
const tabs = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'button' && String(n.props.className ?? '').includes('tab-item'));
const tab = (tree: ReactNode, name: RegExp) => one(tabs(tree).filter((n) => name.test(text(n).trim())), `tab ${String(name)}`);
const dialogs = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'dialog');
const dialog = (tree: ReactNode) => one(dialogs(tree), 'dialog');
/** A form field by the label a person reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = one(nodes(dialog(tree)).filter((n) => n.type === 'label'
    && ([] as unknown[]).concat(n.props.children)[0] === label), `field labelled ${label}`);
  return one(nodes(wrapper.props.children as ReactNode).filter((n) => ['input', 'select', 'textarea'].includes(String(n.type))), `control in ${label}`);
}
const type = (control: Node, value: string) => {
  (control.props.onChange as (e: unknown) => void)({ target: { value } });
};
const logIt = (tree: ReactNode) => one(allByName(dialog(tree), t('security.logIt'), 'button'), 'Log it button');
async function openNew(): Promise<ReactNode> {
  await click(byName(screen(), t('security.logEvent'), 'button'));
  return screen();
}
/** Fill in the one field the form requires, so a submit reaches the database. */
function titled(title: string) {
  type(field(screen(), t('security.title')), title);
}

describe('the Security Alerts page', () => {
  describe('the log', () => {
    it('shows open events first, newest first, each with its severity, kind and detail, and counts the open ones', () => {
      seedEvents();
      const tree = screen();
      const shown = text(tree);

      expect(shown).toContain(t('security.securityAlerts'));
      expect(titlesShown(tree)).toEqual(['Back door forced', 'Kitchen smoke alarm', 'Monthly siren test']);
      expect(text(rowOf(tree, 'Back door forced'))).toContain('Critical');
      expect(text(rowOf(tree, 'Back door forced'))).toContain('· door');
      expect(text(rowOf(tree, 'Back door forced'))).toContain('Lock scratched');
      expect(text(rowOf(tree, 'Kitchen smoke alarm'))).toContain('Warning');
      expect(shown).toContain('2 open alerts');
    });

    it('a read that fails says so, and Try again re-reads the log and shows it', async () => {
      seedEvents();
      h.readErrors[TABLE] = 'database unavailable';
      const failed = screen();
      const alert = one(nodes(failed).filter((n) => n.props.role === 'alert'), 'error state');
      expect(text(alert)).toContain(t('securityModule.couldNotLoadSecurityEvents'));
      expect(rows(failed)).toHaveLength(0);

      await click(byName(alert, 'Try again', 'button'));

      expect(h.refreshes).toEqual([TABLE]);
      const after = screen();
      expect(nodes(after).filter((n) => n.props.role === 'alert')).toHaveLength(0);
      expect(titlesShown(after)).toEqual(['Back door forced', 'Kitchen smoke alarm', 'Monthly siren test']);
    });
  });

  describe('the filter tabs', () => {
    it('All, Open and Resolved each show only their events, and Open carries the open count', async () => {
      seedEvents();
      const tree = screen();
      expect(tabs(tree).map((n) => text(n).trim())).toEqual(['all', 'open (2)', 'resolved']);

      await click(tab(screen(), /^open/));
      expect(titlesShown(screen())).toEqual(['Back door forced', 'Kitchen smoke alarm']);
      expect(tab(screen(), /^open/).props.className).toContain('tab-item-active');

      await click(tab(screen(), /^resolved$/));
      expect(titlesShown(screen())).toEqual(['Monthly siren test']);
      expect(tab(screen(), /^resolved$/).props.className).toContain('tab-item-active');
      expect(tab(screen(), /^open/).props.className).toContain('tab-item-inactive');

      await click(tab(screen(), /^all$/));
      expect(titlesShown(screen())).toEqual(['Back door forced', 'Kitchen smoke alarm', 'Monthly siren test']);
    });
  });

  describe('the resolve toggle', () => {
    it('Resolve on an open event marks it resolved now; Reopen on a resolved one opens it again', async () => {
      seedEvents();
      const tree = screen();
      expect(toggleOf(tree, 'Back door forced').props.title).toBe(t('dialogTitle.resolve'));
      expect(toggleOf(tree, 'Monthly siren test').props.title).toBe(t('dialogTitle.reopen'));

      await click(toggleOf(screen(), 'Back door forced'));
      expect(stored('ev-door')).toMatchObject({ resolved: true, resolved_at: NOW });

      await click(toggleOf(screen(), 'Monthly siren test'));
      expect(stored('ev-test')).toMatchObject({ resolved: false, resolved_at: null });
      expect(h.toasts.error).toEqual([]);
    });

    it('a resolve shows on the screen at once: the event reads resolved, offers Reopen, and leaves the Open tab', async () => {
      seedEvents();
      await click(toggleOf(screen(), 'Back door forced'));

      const after = screen();
      expect(text(rowOf(after, 'Back door forced'))).toContain(' · resolved');
      expect(toggleOf(after, 'Back door forced').props.title).toBe(t('dialogTitle.reopen'));
      expect(text(tab(after, /^open/)).trim()).toBe('open (1)');
      expect(text(after)).toContain('1 open alert');

      await click(tab(screen(), /^open/));
      expect(titlesShown(screen())).toEqual(['Kitchen smoke alarm']);
    });

    it('a resolve the database refuses says so and leaves the event open', async () => {
      seedEvents();
      h.fault = (table, calls) => (table === TABLE && calls.includes('update') ? fail : null);

      await click(toggleOf(screen(), 'Back door forced'));

      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(stored('ev-door')).toMatchObject({ resolved: false, resolved_at: null });
    });
  });

  describe('the delete button', () => {
    it('asks first, and deletes the event only when the person agrees', async () => {
      seedEvents();
      expect(deleteOf(screen(), 'Kitchen smoke alarm').props['aria-label']).toBe('Delete');

      confirmAnswer = false;
      await click(deleteOf(screen(), 'Kitchen smoke alarm'));
      expect(asked).toEqual([t('securityModule.deleteThisEvent')]);
      expect(storedByTitle('Kitchen smoke alarm')).toHaveLength(1);
      expect(h.toasts.success).toEqual([]);

      confirmAnswer = true;
      await click(deleteOf(screen(), 'Kitchen smoke alarm'));
      expect(asked).toHaveLength(2);
      expect(storedByTitle('Kitchen smoke alarm')).toHaveLength(0);
      expect(storedByTitle('Back door forced')).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('securityModule.deleted')]);
    });

    it('a deleted event leaves the screen at once', async () => {
      seedEvents();
      await click(deleteOf(screen(), 'Kitchen smoke alarm'));

      expect(titlesShown(screen())).toEqual(['Back door forced', 'Monthly siren test']);
      expect(text(tab(screen(), /^open/)).trim()).toBe('open (1)');
    });

    it('a delete the database refuses says so and keeps the event', async () => {
      seedEvents();
      h.fault = (table, calls) => (table === TABLE && calls.includes('delete') ? fail : null);

      await click(deleteOf(screen(), 'Kitchen smoke alarm'));

      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(h.toasts.success).toEqual([]);
      expect(storedByTitle('Kitchen smoke alarm')).toHaveLength(1);
    });
  });

  describe('logging an event', () => {
    it('Log event opens the form with an info alert at the family\'s current time', async () => {
      seedEvents();
      expect(dialogs(screen())).toHaveLength(0);

      const tree = await openNew();

      expect(dialog(tree).props['aria-label']).toBe(t('security.logSecurityEvent'));
      expect(field(tree, t('security.type')).props.value).toBe('alert');
      expect(field(tree, t('security.severity')).props.value).toBe('info');
      expect(field(tree, t('security.title')).props.value).toBe('');
      // 12:00 UTC is 8 AM in New York, the family's clock, whatever the device's zone.
      expect(field(tree, t('security.when')).props.value).toBe('2026-10-13T08:00');
    });

    it('closing the dialog closes it and logs nothing', async () => {
      const tree = await openNew();
      titled('Garage door left open');

      (dialog(tree).props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(0);
    });

    it('Cancel closes the form and logs nothing', async () => {
      await openNew();
      titled('Garage door left open');
      const cancel = byName(dialog(screen()), t('security.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(0);
    });

    it('Log it is the form\'s submit and saves the event for this family, then closes the form', async () => {
      await openNew();
      const button = logIt(screen());
      expect(button.props.type).toBe('submit');
      expect(text(button).trim()).toBe(t('security.logIt'));
      titled('Garage door left open');

      await submit(form(screen()));

      const saved = one(storedByTitle('Garage door left open'), 'saved event');
      expect(saved).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', kind: 'alert', severity: 'info', detail: null,
        occurred_at: '2026-10-13T12:00:00.000Z',
      });
      expect(h.toasts.success).toEqual([t('securityModule.logged')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('a logged event shows in the log at once, in its place among the open ones', async () => {
      seedEvents();
      await openNew();
      titled('Garage door left open');
      await submit(form(screen()));

      const after = screen();
      expect(titlesShown(after)).toEqual(['Garage door left open', 'Back door forced', 'Kitchen smoke alarm', 'Monthly siren test']);
      expect(text(after)).toContain('3 open alerts');
    });

    it('Log it with no title says a title is needed, and saves nothing', async () => {
      await openNew();
      type(field(screen(), t('security.title')), '   ');

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([t('securityModule.titleRequired')]);
      expect(t('securityModule.titleRequired')).not.toBe('securityModule.titleRequired');
      expect(db.table(TABLE)).toHaveLength(0);
      expect(dialogs(screen())).toHaveLength(1);
      expect(logIt(screen()).props.disabled).toBe(false);
    });

    it('Log it with the When box emptied says when is needed, and saves nothing', async () => {
      await openNew();
      titled('Garage door left open');
      type(field(screen(), t('security.when')), '');

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([t('securityModule.whenRequired')]);
      expect(t('securityModule.whenRequired')).not.toBe('securityModule.whenRequired');
      expect(db.table(TABLE)).toHaveLength(0);
      expect(dialogs(screen())).toHaveLength(1);
      expect(logIt(screen()).props.disabled).toBe(false);
    });

    it('Log it is pending while the save is on its way, and a second submit does not log twice', async () => {
      await openNew();
      titled('Garage door left open');
      let release = () => {};
      wire.gate = new Promise<void>((resolve) => { release = resolve; });

      const going = submit(form(screen()));
      await settle();
      const during = logIt(screen());
      expect(during.props.disabled).toBe(true);
      expect(during.props['data-loading']).toBe(true);
      await submit(form(screen()));

      release();
      await going; await settle();
      expect(storedByTitle('Garage door left open')).toHaveLength(1);
    });

    it('a save the database refuses says so and keeps the form open with what was typed', async () => {
      await openNew();
      titled('Garage door left open');
      h.fault = (table, calls) => (table === TABLE && calls.includes('insert') ? fail : null);

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(h.toasts.success).toEqual([]);
      expect(db.table(TABLE)).toHaveLength(0);
      expect(field(screen(), t('security.title')).props.value).toBe('Garage door left open');
      expect(logIt(screen()).props.disabled).toBe(false);
    });

    it('the Type select saves the kind chosen', async () => {
      const tree = await openNew();
      const kind = field(tree, t('security.type'));
      expect(kind.type).toBe('select');
      expect(nodes(kind.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => n.props.value)).toEqual([...SECURITY_KINDS]);

      type(kind, 'water_leak');
      expect(field(screen(), t('security.type')).props.value).toBe('water_leak');
      titled('Basement flooded');
      await submit(form(screen()));

      expect(one(storedByTitle('Basement flooded'), 'saved event')).toMatchObject({ kind: 'water_leak' });
    });

    it('the Severity select saves the severity chosen, offered by its label', async () => {
      const tree = await openNew();
      const severity = field(tree, t('security.severity'));
      expect(severity.type).toBe('select');
      const options = nodes(severity.props.children as ReactNode).filter((n) => n.type === 'option');
      expect(options.map((n) => n.props.value)).toEqual([...SECURITY_SEVERITIES]);
      expect(options.map((n) => text(n))).toEqual(['Info', 'Warning', 'Critical']);

      type(severity, 'critical');
      expect(field(screen(), t('security.severity')).props.value).toBe('critical');
      titled('Window smashed');
      await submit(form(screen()));

      expect(one(storedByTitle('Window smashed'), 'saved event')).toMatchObject({ severity: 'critical' });
    });

    it('the Title box saves what was typed, trimmed', async () => {
      const tree = await openNew();
      const title = field(tree, t('security.title'));
      expect(title.type).toBe('input');
      expect(title.props.placeholder).toBe(t('security.frontDoorOpenedAt2am'));

      type(title, '  Side gate unlatched  ');
      expect(field(screen(), t('security.title')).props.value).toBe('  Side gate unlatched  ');
      await submit(form(screen()));

      expect(one(storedByTitle('Side gate unlatched'), 'saved event')).toMatchObject({ title: 'Side gate unlatched' });
    });

    it('the When box saves the moment typed, read on the family\'s clock', async () => {
      const tree = await openNew();
      const when = field(tree, t('security.when'));
      expect(when.type).toBe('input');
      expect(when.props.type).toBe('datetime-local');

      type(when, '2026-10-11T22:15');
      expect(field(screen(), t('security.when')).props.value).toBe('2026-10-11T22:15');
      titled('Motion on the porch');
      await submit(form(screen()));

      // 10:15 PM in New York (EDT) is 02:15 UTC the next day.
      expect(one(storedByTitle('Motion on the porch'), 'saved event')).toMatchObject({ occurred_at: '2026-10-12T02:15:00.000Z' });
    });

    it('the Detail box saves what was typed, trimmed', async () => {
      const tree = await openNew();
      const detail = field(tree, t('security.detail'));
      expect(detail.type).toBe('textarea');

      type(detail, '  Sump pump failed overnight  ');
      expect(field(screen(), t('security.detail')).props.value).toBe('  Sump pump failed overnight  ');
      titled('Basement flooded');
      await submit(form(screen()));

      expect(one(storedByTitle('Basement flooded'), 'saved event')).toMatchObject({ detail: 'Sump pump failed overnight' });
    });
  });
});
