// components/modules/career-module.tsx — the Career hub. A member keeps one or
// more job searches (career_profiles); each search holds its applications
// (job_applications, moved stage by stage) and its resume versions
// (resume_versions, scored against the search's keywords). Every control on the
// screen and in its three dialogs is driven here the way a user would: click,
// type, pick, submit; and the outcome is read back from the database, the
// screen and the toasts.
//
// The REAL CareerModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, app context, toast, confirm, the locale provider and the
// UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { atsScore } from '@/lib/career/hub';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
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
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// As tests/contacts-current-read-state.test.ts does: the shared ErrorState with
// its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { CareerModule } = await import('@/components/modules/career-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TODAY = '2026-10-10';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'parent', is_active: true, color: null, birthday: null };
const PROFILE = { id: 'profile-1', member_id: 'member-1', title: 'Backend roles', target_roles: ['backend engineer'], target_keywords: ['go', 'sql'], skills: ['go'], created_at: '2026-09-01T00:00:00Z' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(CareerModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);

/** Open a dialog from a control, and return the screen with it open. */
async function open(tree: ReactNode, name: string | RegExp): Promise<ReactNode> {
  await click(byName(tree, name));
  return screen();
}

function seedSearch() {
  db.seed('career_profiles', [PROFILE]);
}

describe('the career hub', () => {
  it('CONTROL-695B3A089BB2 a failed read shows the error with a retry that re-reads all three lists', async () => {
    seedSearch();
    h.readErrors = { career_profiles: 'network down' };
    const broken = screen();
    expect(nodes(broken).find((node) => node.props.role === 'alert')).toBeTruthy();
    expect(has(broken, t('careerModule.couldNotLoadTheCareer'))).toBe(true);
    expect(has(broken, 'Backend roles')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['career_profiles', 'job_applications', 'resume_versions']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(text(nodes(healed).find((node) => node.type === 'h2'))).toBe('Ada · Backend roles');
  });

  describe('an application row', () => {
    it('CONTROL-676B124B7BB9 the next-stage button moves an application on, stamps today, and reports a refused or failed move', async () => {
      seedSearch();
      db.seed('job_applications', [
        { id: 'app-1', profile_id: 'profile-1', company: 'Acme', role_title: 'Engineer', stage: 'applied', applied_on: '2026-10-01' },
        { id: 'app-2', profile_id: 'profile-1', company: 'Initech', role_title: 'SRE', stage: 'saved', applied_on: null },
      ]);
      const tree = screen();
      // Named for where it moves the application: applied → Screening, saved → Applied.
      await click(byName(tree, 'Screening', 'button'));
      expect(db.table('job_applications').find((row) => row.id === 'app-1')).toMatchObject({ stage: 'screening', last_activity_on: TODAY, applied_on: '2026-10-01' });
      expect(h.toasts.success).toEqual(['Acme: screening']);

      await click(byName(screen(), 'Applied', 'button'));
      expect(db.table('job_applications').find((row) => row.id === 'app-2')).toMatchObject({ stage: 'applied', applied_on: TODAY, last_activity_on: TODAY });

      // A write the database refuses outright is reported, not toasted as done.
      faultOn = (table, calls) => (table === 'job_applications' && calls.some((c) => c.method === 'update') ? fail : null);
      await click(byName(screen(), 'Applied', 'button'));
      expect(h.toasts.error).toEqual([failed]);
      faultOn = null;

      // A write that matched no row (RLS, or the row is gone) is not "done" either.
      db.replace('job_applications', []);
      await click(byName(screen(), 'Applied', 'button'));
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toHaveLength(2);
    });

    it('CONTROL-D15B997313BB CONTROL-6635FD9CEED6 the posting link is a named external link to a safe address and drops an unsafe one', () => {
      seedSearch();
      db.seed('job_applications', [
        { id: 'app-1', profile_id: 'profile-1', company: 'Acme', role_title: 'Engineer', url: 'https://jobs.example/acme/1' },
        { id: 'app-2', profile_id: 'profile-1', company: 'Evil', role_title: 'Engineer', url: 'javascript:alert(1)' },
        { id: 'app-3', profile_id: 'profile-1', company: 'Plain', role_title: 'Engineer', url: null },
      ]);
      const links = allByName(screen(), t('career.openPosting'), 'a');
      expect(links).toHaveLength(2);
      const [safe, unsafe] = links;
      expect(safe.props).toMatchObject({ href: 'https://jobs.example/acme/1', target: '_blank', rel: 'noreferrer' });
      expect(unsafe.props.href).toBeUndefined();
      // The ExternalLink icon is the link's only content; the name comes from aria-label.
      expect(text(safe).trim()).toBe('');
    });

    it('CONTROL-F89C4581BBB6 the edit button opens that application in the edit dialog and saves changes to it', async () => {
      seedSearch();
      db.seed('job_applications', [{ id: 'app-1', profile_id: 'profile-1', company: 'Acme', role_title: 'Engineer', stage: 'interview', notes: 'old' }]);
      const editing = await open(screen(), t('itemAction.edit', { name: 'Acme' }));
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editApplication')]);
      expect(field(editing, t('career.company')).props.defaultValue).toBe('Acme');
      expect(field(editing, t('career.stage')).props.defaultValue).toBe('interview');

      await submit(form(editing), { notes: 'Panel booked' });

      expect(db.table('job_applications')).toHaveLength(1);
      expect(db.table('job_applications')[0]).toMatchObject({ id: 'app-1', company: 'Acme', stage: 'interview', notes: 'Panel booked' });
      expect(h.toasts.success).toEqual([t('careerModule.applicationSaved')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-CF33CBC55CF5 the delete button removes the application after a confirm and leaves it on a decline', async () => {
      seedSearch();
      db.seed('job_applications', [{ id: 'app-1', profile_id: 'profile-1', company: 'Acme', role_title: 'Engineer' }]);
      const label = t('itemAction.delete', { name: 'Acme' });

      h.confirmAnswer = false;
      await click(byName(screen(), label));
      expect(db.table('job_applications')).toHaveLength(1);
      expect(writes('job_applications')).toHaveLength(0);

      h.confirmAnswer = true;
      await click(byName(screen(), label));
      expect(db.table('job_applications')).toEqual([]);
      expect(h.toasts.success).toEqual([t('careerModule.applicationRemoved')]);
      expect(allByName(screen(), label)).toHaveLength(0);
    });
  });

  describe('the header and empty states', () => {
    it('CONTROL-A99247676B4D the header Resume button opens a new resume version for the selected search', async () => {
      seedSearch();
      const tree = await open(screen(), t('career.resume'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.newResumeVersion')]);
      expect(field(tree, t('career.targetRole')).props.defaultValue).toBe('backend engineer');
    });

    it('CONTROL-57D27C2E3D55 the header Application button opens a new application for the selected search', async () => {
      seedSearch();
      const tree = await open(screen(), t('career.application'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addAnApplication')]);
      expect(field(tree, t('career.company')).props.defaultValue).toBe('');
      expect(field(tree, t('career.role')).props.defaultValue).toBe('backend engineer');
    });

    it('CONTROL-3C2AC13CE7BA the header search button reads Start a search with none and New search with one, and opens a blank search', async () => {
      expect(allByName(screen(), 'Start a search', 'button')).toHaveLength(1);
      seedSearch();
      resetHookSlots(h.hooks); h.rows = {};
      const tree = await open(screen(), 'New search');
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.startAJobSearch')]);
      expect(field(tree, t('career.searchName')).props.defaultValue).toBe('');
    });

    it('CONTROL-4EA3A28C309B with no search the empty state offers Start a profile, which opens the new search dialog', async () => {
      const empty = screen();
      expect(has(empty, t('career.noCareerProfilesYet'))).toBe(true);
      const tree = await open(empty, t('career.startAProfile'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.startAJobSearch')]);
    });

    it('CONTROL-B32DF267AA07 an empty pipeline offers First application, which opens the add dialog', async () => {
      seedSearch();
      const empty = screen();
      expect(has(empty, t('career.nothingInThePipeline'))).toBe(true);
      const tree = await open(empty, t('career.firstApplication'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addAnApplication')]);
    });

    it('CONTROL-032E3B0B05DD an empty resumes tab offers Add a resume, which opens a new resume version', async () => {
      seedSearch();
      const resumesTab = await open(screen(), 'Resumes (0)');
      expect(has(resumesTab, t('career.noResumeVersions'))).toBe(true);
      const tree = await open(resumesTab, t('career.addAResume'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.newResumeVersion')]);
    });

    it('a guest sees the searches but is offered no control that writes', async () => {
      Object.assign(h.app, { role: 'guest' });
      seedSearch();
      db.seed('job_applications', [{ id: 'app-1', profile_id: 'profile-1', company: 'Acme', role_title: 'Engineer', stage: 'applied', url: 'https://jobs.example/1' }]);
      db.seed('resume_versions', [{ id: 'resume-1', profile_id: 'profile-1', title: 'Resume v1' }]);
      const tree = screen();
      expect(has(tree, 'Backend roles')).toBe(true);
      for (const name of [t('career.resume'), t('career.application'), 'New search', 'Screening', t('itemAction.edit', { name: 'Acme' }), t('itemAction.delete', { name: 'Acme' }), 'Archive search', t('career.editProfile'), t('career.deleteProfile')]) {
        expect(allByName(tree, name), name).toHaveLength(0);
      }
      expect(allByName(tree, t('career.openPosting'), 'a')).toHaveLength(1);
      const resumes = await open(tree, 'Resumes (1)');
      expect(has(resumes, 'Resume v1')).toBe(true);
      expect(allByName(resumes, t('career.makePrimary'))).toHaveLength(0);
      expect(allByName(resumes, t('itemAction.delete', { name: 'Resume v1' }))).toHaveLength(0);
    });
  });

  describe('the search switcher and the search card', () => {
    function seedThree() {
      db.seed('career_profiles', [
        PROFILE,
        { id: 'profile-2', member_id: 'member-2', title: 'Design roles', created_at: '2026-09-02T00:00:00Z' },
        { id: 'profile-3', member_id: 'member-1', title: 'Old search', is_active: false, created_at: '2026-08-01T00:00:00Z' },
      ]);
    }
    const tabs = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && node.props.role === 'tab' && text(node).includes(' · '));

    it('CONTROL-22A76700ABF0 a search tab selects that search and shows its card', async () => {
      seedThree();
      const tree = screen();
      expect(tabs(tree).map((tab) => [text(tab), tab.props['aria-selected']])).toEqual([['Ada · Backend roles', true], ['Ben · Design roles', false]]);
      await click(byName(tree, 'Ben · Design roles', 'button'));
      const after = screen();
      expect(tabs(after).map((tab) => tab.props['aria-selected'])).toEqual([false, true]);
      expect(text(nodes(after).find((node) => node.type === 'h2'))).toBe('Ben · Design roles');
    });

    it('CONTROL-18A8C37D1D8C the past searches toggle shows and hides archived searches', async () => {
      seedThree();
      const tree = screen();
      expect(allByName(tree, 'Ada · Old search')).toHaveLength(0);
      await click(byName(tree, `Show ${t('career.pastSearches')}`, 'button'));
      const shown = screen();
      expect(allByName(shown, 'Ada · Old search')).toHaveLength(1);
      await click(byName(shown, `Hide ${t('career.pastSearches')}`, 'button'));
      expect(allByName(screen(), 'Ada · Old search')).toHaveLength(0);
    });

    it('CONTROL-3130BB95E47C Archive search archives the search, Reopen reopens it, and a refused write is reported', async () => {
      seedSearch();
      await click(byName(screen(), 'Archive search', 'button'));
      expect(db.table('career_profiles')[0].is_active).toBe(false);
      expect(h.toasts.success).toEqual(['Search archived']);

      deliver(h, 'career_profiles');
      const archived = screen();
      expect(has(archived, t('career.pastSearch'))).toBe(true);
      await click(byName(archived, 'Reopen', 'button'));
      expect(db.table('career_profiles')[0].is_active).toBe(true);
      expect(h.toasts.success).toEqual(['Search archived', 'Search reopened']);

      faultOn = (table, calls) => (table === 'career_profiles' && calls.some((c) => c.method === 'update') ? fail : null);
      await click(byName(screen(), 'Reopen', 'button'));
      expect(h.toasts.error).toEqual([failed]);
    });

    it('CONTROL-31B0D5A12156 Edit profile opens the search in the edit dialog with its saved values', async () => {
      db.seed('career_profiles', [{ ...PROFILE, headline: 'Go dev', location: 'Austin, TX', salary_target_cents: 15000050, weekly_goal: 7, status: 'interviewing' }]);
      const tree = await open(screen(), t('career.editProfile'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.editJobSearch')]);
      expect(field(tree, t('career.searchName')).props.defaultValue).toBe('Backend roles');
      expect(field(tree, t('career.headline')).props.defaultValue).toBe('Go dev');
      expect(field(tree, t('career.status')).props.defaultValue).toBe('interviewing');
      expect(field(tree, t('career.targetRolesCommaSeparated')).props.defaultValue).toBe('backend engineer');
      expect(field(tree, t('career.targetPayYrOrHr')).props.defaultValue).toBe('150000.5');
      expect(field(tree, t('career.applicationsPerWeekGoal')).props.defaultValue).toBe(7);
      const who = field(tree, 'Who');
      expect(who.props.defaultValue).toBe('member-1');
      expect(optionValues(who)).not.toContain('');
    });

    it('an edited search saves: the locked Who select is left out of the form, and the search keeps its member', async () => {
      db.seed('career_profiles', [{ ...PROFILE, member_id: 'member-2' }]);
      const tree = await open(screen(), t('career.editProfile'));
      expect(field(tree, 'Who').props).toMatchObject({ disabled: true, defaultValue: 'member-2' });
      await submit(form(tree), { title: 'Platform roles', headline: 'Go dev' });
      expect(h.toasts.error).toEqual([]);
      expect(db.table('career_profiles')).toHaveLength(1);
      expect(db.table('career_profiles')[0]).toMatchObject({ id: 'profile-1', member_id: 'member-2', title: 'Platform roles', headline: 'Go dev' });
      expect(h.toasts.success).toEqual([t('careerModule.profileSaved')]);
      expect(dialogTitles(screen())).toEqual([]);
      deliver(h, 'career_profiles');
      expect(has(screen(), 'Ben · Platform roles')).toBe(true);
    });

    it('CONTROL-70EDB59DF91E Delete profile removes the search with its applications and resumes after a confirm', async () => {
      seedSearch();
      db.seed('job_applications', [{ id: 'app-1', profile_id: 'profile-1', company: 'Acme', role_title: 'Engineer' }]);
      db.seed('resume_versions', [{ id: 'resume-1', profile_id: 'profile-1', title: 'Resume v1' }]);

      h.confirmAnswer = false;
      await click(byName(screen(), t('career.deleteProfile')));
      expect(db.table('career_profiles')).toHaveLength(1);
      expect(writes('career_profiles')).toHaveLength(0);

      h.confirmAnswer = true;
      await click(byName(screen(), t('career.deleteProfile')));
      expect(db.table('career_profiles')).toEqual([]);
      expect(h.toasts.success).toEqual([t('careerModule.profileDeleted')]);
      expect(h.rows.job_applications).toEqual([]);
      expect(h.rows.resume_versions).toEqual([]);
      const after = screen();
      expect(has(after, 'Backend roles')).toBe(false);
      expect(has(after, t('career.noCareerProfilesYet'))).toBe(true);
    });
  });

  describe('the tabs', () => {
    it('CONTROL-B28160B78594 the Pipeline, Resumes and Career map tabs switch the panel', async () => {
      db.seed('career_profiles', [{ ...PROFILE, skills: ['go', 'sql'] }]);
      db.seed('job_applications', [{ id: 'app-1', profile_id: 'profile-1', company: 'Acme', role_title: 'Engineer', stage: 'saved' }]);
      db.seed('resume_versions', [{ id: 'resume-1', profile_id: 'profile-1', title: 'Resume v1' }]);
      const tree = screen();
      const selected = (view: ReactNode) => nodes(view).filter((node) => node.props.role === 'tab' && node.props['aria-selected'] === true).map(text);
      expect(selected(tree)).toEqual(['Pipeline (1)']);
      expect(has(tree, 'Engineer')).toBe(true);

      const resumes = await open(tree, 'Resumes (1)');
      expect(selected(resumes)).toEqual(['Resumes (1)']);
      expect(has(resumes, 'Resume v1')).toBe(true);
      expect(has(resumes, 'Engineer')).toBe(false);

      const map = await open(resumes, 'Career map');
      expect(selected(map)).toEqual(['Career map']);
      expect(has(map, 'How Ada’s skills cover each target role')).toBe(true);
      expect(has(map, 'backend engineer')).toBe(true);

      expect(selected(await open(map, 'Pipeline (1)'))).toEqual(['Pipeline (1)']);
    });

    it('CONTROL-B7BB6757FADE CONTROL-6D374A839F89 the Show closed checkbox, named by its label, reveals closed applications', () => {
      seedSearch();
      db.seed('job_applications', [
        { id: 'app-1', profile_id: 'profile-1', company: 'Acme', role_title: 'Engineer', stage: 'saved' },
        { id: 'app-2', profile_id: 'profile-1', company: 'Globex', role_title: 'Analyst', stage: 'rejected' },
      ]);
      const tree = screen();
      const label = nodes(tree).find((node) => node.type === 'label' && text(node).includes(t('career.showClosed')));
      expect(label).toBeTruthy();
      const box = nodes(label!.props.children as ReactNode).find((node) => node.type === 'input');
      expect(box?.props).toMatchObject({ type: 'checkbox', checked: false });
      expect(has(tree, 'Globex')).toBe(false);

      (box!.props.onChange as (e: unknown) => void)({ target: { checked: true } });
      const shown = screen();
      expect(has(shown, 'Globex')).toBe(true);
      expect(has(shown, `${t('career.closed')} 1`)).toBe(true);
      const shownBox = nodes(shown).find((node) => node.type === 'input' && node.props.type === 'checkbox');
      expect(shownBox?.props.checked).toBe(true);

      (shownBox!.props.onChange as (e: unknown) => void)({ target: { checked: false } });
      expect(has(screen(), 'Globex')).toBe(false);
    });
  });

  describe('a resume card', () => {
    function seedResumes() {
      seedSearch();
      db.seed('resume_versions', [
        { id: 'resume-1', profile_id: 'profile-1', title: 'Resume v1', is_primary: true },
        { id: 'resume-2', profile_id: 'profile-1', title: 'Resume v2', is_primary: false, notes: 'draft' },
      ]);
    }

    it('CONTROL-4B4CF196F565 Make primary makes that resume the primary one, clears the other, and reports a refused set', async () => {
      seedResumes();
      const tree = await open(screen(), 'Resumes (2)');
      const star = byName(tree, t('career.makePrimary'));
      expect(star.props.title).toBe(t('career.makePrimary'));
      expect(allByName(tree, t('career.makePrimary'))).toHaveLength(1);
      await click(star);
      expect(db.table('resume_versions').map((r) => [r.id, r.is_primary])).toEqual([['resume-1', false], ['resume-2', true]]);
      expect(h.toasts.success).toEqual([t('modules.primaryResumeSet', { title: 'Resume v2' })]);

      // The set that matches nothing says so, and clears nothing.
      db.replace('resume_versions', [db.table('resume_versions')[0]]);
      db.table('resume_versions')[0].is_primary = true;
      await click(star);
      expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
      expect(db.table('resume_versions')[0].is_primary).toBe(true);
    });

    it('CONTROL-EC1782CEC20C the edit button opens that resume version and saves changes to it', async () => {
      seedResumes();
      const tree = await open(await open(screen(), 'Resumes (2)'), t('itemAction.edit', { name: 'Resume v2' }));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.editResumeVersion')]);
      expect(field(tree, t('career.versionName')).props.defaultValue).toBe('Resume v2');
      expect(field(tree, t('career.notes')).props.defaultValue).toBe('draft');
      await submit(form(tree), { title: 'Resume v2 (final)' });
      expect(db.table('resume_versions').find((r) => r.id === 'resume-2')).toMatchObject({ title: 'Resume v2 (final)', is_primary: false });
      expect(h.toasts.success).toEqual([t('careerModule.resumeSaved')]);
    });

    it('CONTROL-5383D7D9E5E7 the delete button removes that resume version after a confirm', async () => {
      seedResumes();
      const label = t('itemAction.delete', { name: 'Resume v2' });
      const tree = await open(screen(), 'Resumes (2)');
      h.confirmAnswer = false;
      await click(byName(tree, label));
      expect(db.table('resume_versions')).toHaveLength(2);
      h.confirmAnswer = true;
      await click(byName(screen(), label));
      expect(db.table('resume_versions').map((r) => r.id)).toEqual(['resume-1']);
      expect(h.toasts.success).toEqual([t('careerModule.resumeDeleted')]);
      expect(allByName(screen(), label)).toHaveLength(0);
    });
  });

  describe('the job search dialog', () => {
    it('CONTROL-50F51D10E639 CONTROL-EC7EEEB9CE94 CONTROL-34418AB10C91 CONTROL-51067E6020F5 CONTROL-045A652C2C65 CONTROL-5E503AE8ADB5 CONTROL-40C1925876E4 CONTROL-3A2CD6A6443D CONTROL-E71104A0CF09 CONTROL-E50A9ED4C7E9 CONTROL-E3B022A4D9E1 CONTROL-10317FE4A5DE CONTROL-ADDB7FB46055 CONTROL-BA4ABD6FA717 CONTROL-1B816E28F5D0 CONTROL-85C63C2D5549 saving a new search stores every field the user filled, closes, and selects it', async () => {
      const tree = await open(screen(), t('career.startAProfile'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.startAJobSearch')]);
      // Each control under its label, with the name the form submits it as.
      const named: [string, string][] = [
        [t('career.searchName'), 'title'], [t('career.status'), 'status'], [t('career.headline'), 'headline'],
        [t('career.targetRolesCommaSeparated'), 'target_roles'], [t('career.skillsYouHaveCommaSeparated'), 'skills'],
        [t('career.keywordsTheTargetRolesAskFor'), 'target_keywords'], [t('career.type'), 'employment_type'],
        [t('career.workMode'), 'work_mode'], [t('career.targetPayYrOrHr'), 'salary_target'], [t('career.location'), 'location'],
        [t('career.applicationsPerWeekGoal'), 'weekly_goal'], [t('career.summaryNotes'), 'summary'],
      ];
      expect(named.map(([label]) => field(tree, label).props.name)).toEqual(named.map(([, name]) => name));
      expect(field(tree, t('career.status')).props.defaultValue).toBe('exploring');
      expect(optionValues(field(tree, t('career.status')))).toEqual(['exploring', 'active_search', 'interviewing', 'offer', 'employed', 'paused']);
      expect(optionValues(field(tree, t('career.type')))).toEqual(['full_time', 'part_time', 'contract', 'internship', 'first_job', 'any']);
      expect(optionValues(field(tree, t('career.workMode')))).toEqual(['any', 'remote', 'hybrid', 'onsite']);
      expect(field(tree, t('career.applicationsPerWeekGoal')).props.defaultValue).toBe(5);
      const save = byName(tree, t('career.saveProfile'), 'button');
      expect(save.props.type).toBe('submit');
      expect(save.props.disabled).toBe(false);

      let during: ReactNode = null;
      faultOn = (table, calls) => {
        if (table === 'career_profiles' && calls.some((c) => c.method === 'insert')) during = screen();
        return null;
      };
      await submit(form(tree), {
        title: '  Platform roles ', status: 'interviewing', headline: 'Ops lead', target_roles: 'SRE, Platform engineer',
        skills: 'Go; Kubernetes', target_keywords: 'terraform, k8s, terraform', employment_type: 'contract', work_mode: 'hybrid',
        salary_target: '150000.50', location: 'Austin, TX', weekly_goal: '250', summary: 'Moving on',
      });

      // While the insert is in flight the save button is busy.
      expect(byName(during, t('career.saveProfile'), 'button').props).toMatchObject({ disabled: true, 'data-loading': true });
      const rows = db.table('career_profiles');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        family_id: FAMILY, member_id: 'member-1', created_by: 'user-1', title: 'Platform roles', status: 'interviewing',
        headline: 'Ops lead', target_roles: ['sre', 'platform engineer'], skills: ['go', 'kubernetes'], target_keywords: ['terraform', 'k8s'],
        employment_type: 'contract', work_mode: 'hybrid', salary_target_cents: 15000050, location: 'Austin, TX', weekly_goal: 100, summary: 'Moving on',
      });
      expect(h.toasts.success).toEqual([t('careerModule.profileSaved')]);

      deliver(h, 'career_profiles');
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(text(nodes(after).find((node) => node.type === 'h2'))).toBe('Ada · Platform roles');
    });

    it('CONTROL-FD09E2C17A6F the Who select lists the members, defaults to the reader, refuses no choice, and saves the chosen member', async () => {
      const tree = await open(screen(), t('career.startAProfile'));
      const who = field(tree, 'Who');
      expect(who.props.name).toBe('member_id');
      expect(who.props.disabled).toBe(false);
      expect(who.props.defaultValue).toBe('member-1');
      expect(optionValues(who)).toEqual(['', 'member-1', 'member-2']);

      await submit(form(tree), { member_id: '' });
      expect(h.toasts.error).toEqual([t('careerModule.whoseProfileIsThis')]);
      expect(db.table('career_profiles')).toEqual([]);

      await submit(form(screen()), { member_id: 'member-2', title: '' });
      expect(db.table('career_profiles')).toHaveLength(1);
      expect(db.table('career_profiles')[0]).toMatchObject({ member_id: 'member-2', title: 'Job search' });
    });

    it('a failed save of a search is reported and leaves the dialog open and usable', async () => {
      const tree = await open(screen(), t('career.startAProfile'));
      faultOn = (table, calls) => (table === 'career_profiles' && calls.some((c) => c.method === 'insert') ? fail : null);
      await submit(form(tree), { title: 'Platform roles' });
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.startAJobSearch')]);
      expect(byName(after, t('career.saveProfile'), 'button').props.disabled).toBe(false);
    });

    it('CONTROL-4C7B491E56BA Cancel closes the search dialog without writing', async () => {
      const tree = await open(screen(), t('career.startAProfile'));
      await click(byName(tree, t('career.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('career_profiles')).toHaveLength(0);
    });
  });

  describe('the application dialog', () => {
    function seedForApps() {
      seedSearch();
      db.seed('resume_versions', [
        { id: 'resume-1', profile_id: 'profile-1', title: 'Resume v1', is_primary: true },
        { id: 'resume-2', profile_id: 'profile-1', title: 'Resume v2', is_primary: false },
      ]);
    }

    it('CONTROL-AF4881C84306 CONTROL-9F64E6BA8E52 CONTROL-63D0E24D3D4A CONTROL-15A56AC449D9 CONTROL-C22C256FFB38 CONTROL-2B2746D547F3 CONTROL-346DFF986AD9 CONTROL-9F367A2AB018 CONTROL-4E20407AA8DB CONTROL-BCC137D9D635 CONTROL-0D96E6C263F8 CONTROL-63A18A42D26D CONTROL-C68028682260 CONTROL-D92CE88EF68A CONTROL-01541481C2F1 CONTROL-2187B6ECC2EC CONTROL-D42080BEEBC2 CONTROL-0DB4AA95B57C CONTROL-AF7E759D85CC CONTROL-F50AF214E793 adding an application stores every field the user filled against the selected search', async () => {
      seedForApps();
      const tree = await open(screen(), t('career.application'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addAnApplication')]);
      const named: [string, string][] = [
        [t('career.company'), 'company'], [t('career.role'), 'role_title'], [t('career.stage'), 'stage'], [t('career.appliedOn'), 'applied_on'],
        [t('career.source'), 'source'], [t('career.postingLink'), 'url'], [t('career.location'), 'location'], [t('career.workMode'), 'work_mode'],
        [t('career.salaryFrom'), 'salary_min'], [t('career.salaryTo'), 'salary_max'], [t('career.nextStep'), 'next_step'], ['Due', 'next_step_on'],
        [t('career.contact'), 'contact_name'], [t('career.contactEmail'), 'contact_email'], [t('career.resumeUsed'), 'resume_id'], [t('career.notes'), 'notes'],
      ];
      expect(named.map(([label]) => field(tree, label).props.name)).toEqual(named.map(([, name]) => name));
      expect(field(tree, t('career.company')).props.autoFocus).toBe(true);
      expect(field(tree, t('career.appliedOn')).props.type).toBe('date');
      expect(field(tree, t('career.postingLink')).props.type).toBe('url');
      expect(field(tree, t('career.contactEmail')).props.type).toBe('email');
      expect(field(tree, t('career.stage')).props.defaultValue).toBe('saved');
      expect(optionValues(field(tree, t('career.stage')))).toEqual(['saved', 'applied', 'screening', 'interview', 'offer', 'accepted', 'rejected', 'withdrawn']);
      expect(optionValues(field(tree, t('career.workMode')))).toEqual(['', 'remote', 'hybrid', 'onsite']);
      const resume = field(tree, t('career.resumeUsed'));
      expect(resume.props.defaultValue).toBe('resume-1');
      expect(optionValues(resume)).toEqual(['', 'resume-1', 'resume-2']);

      let during: ReactNode = null;
      faultOn = (table, calls) => {
        if (table === 'job_applications' && calls.some((c) => c.method === 'insert')) during = screen();
        return null;
      };
      await submit(form(tree), {
        company: ' Globex ', role_title: 'SRE', stage: 'applied', applied_on: '', source: 'Referral', url: 'https://globex.example/jobs/1',
        location: 'Remote', work_mode: 'remote', salary_min: '120000', salary_max: '140000.5', next_step: 'Phone screen', next_step_on: '2026-10-14',
        contact_name: 'Hank', contact_email: 'hank@globex.example', resume_id: 'resume-2', notes: 'Great team',
      });

      expect(byName(during, t('career.saveApplication'), 'button').props).toMatchObject({ disabled: true, 'data-loading': true });
      const rows = db.table('job_applications');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        family_id: FAMILY, profile_id: 'profile-1', created_by: 'user-1', company: 'Globex', role_title: 'SRE', stage: 'applied',
        applied_on: TODAY, last_activity_on: TODAY, source: 'Referral', url: 'https://globex.example/jobs/1', location: 'Remote', work_mode: 'remote',
        salary_min_cents: 12000000, salary_max_cents: 14000050, next_step: 'Phone screen', next_step_on: '2026-10-14',
        contact_name: 'Hank', contact_email: 'hank@globex.example', resume_id: 'resume-2', excitement: null, notes: 'Great team',
      });
      expect(h.toasts.success).toEqual([t('careerModule.applicationSaved')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('a saved role keeps no applied date, and blank optional fields are stored as empty', async () => {
      seedForApps();
      const tree = await open(screen(), t('career.application'));
      await submit(form(tree), { company: 'Acme', resume_id: '' });
      expect(db.table('job_applications')[0]).toMatchObject({
        company: 'Acme', role_title: 'backend engineer', stage: 'saved', applied_on: null, work_mode: null, url: null,
        salary_min_cents: null, salary_max_cents: null, next_step_on: null, resume_id: null, notes: null,
      });
    });

    it('a missing company is refused before anything is written', async () => {
      seedForApps();
      const tree = await open(screen(), t('career.application'));
      await submit(form(tree), { company: '   ' });
      expect(h.toasts.error).toEqual([t('careerModule.companyAndRoleAreRequired')]);
      expect(writes('job_applications')).toHaveLength(0);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('CONTROL-690DFD71FC66 the excitement stars are a named radio group: a star sets the rating, the same star again clears it', async () => {
      seedForApps();
      const tree = await open(screen(), t('career.application'));
      const group = nodes(tree).find((node) => node.props.role === 'radiogroup');
      expect(group?.props['aria-label']).toBe(t('career.excitement'));
      const stars = (view: ReactNode) => nodes(view).filter((node) => node.props.role === 'radio');
      expect(stars(tree).map((star) => star.props['aria-checked'])).toEqual([false, false, false, false, false]);

      await click(stars(tree)[3]);
      const four = screen();
      expect(stars(four).map((star) => star.props['aria-checked'])).toEqual([false, false, false, true, false]);
      await submit(form(four), { company: 'Acme' });
      expect(db.table('job_applications')[0].excitement).toBe(4);

      // Edit it, press the checked star again: the rating clears.
      deliver(h, 'job_applications');
      const editing = await open(screen(), t('itemAction.edit', { name: 'Acme' }));
      expect(stars(editing).map((star) => star.props['aria-checked'])).toEqual([false, false, false, true, false]);
      await click(stars(editing)[3]);
      const cleared = screen();
      expect(stars(cleared).every((star) => star.props['aria-checked'] === false)).toBe(true);
      await submit(form(cleared));
      expect(db.table('job_applications')[0].excitement).toBeNull();
    });

    it('a failed or refused save of an application is reported and leaves the dialog open', async () => {
      seedForApps();
      db.seed('job_applications', [{ id: 'app-1', profile_id: 'profile-1', company: 'Acme', role_title: 'Engineer' }]);
      const editing = await open(screen(), t('itemAction.edit', { name: 'Acme' }));
      faultOn = (table, calls) => (table === 'job_applications' && calls.some((c) => c.method === 'update') ? fail : null);
      await submit(form(editing));
      expect(h.toasts.error).toEqual([failed]);
      faultOn = null;

      db.replace('job_applications', []);
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.editApplication')]);
      expect(byName(after, t('career.saveApplication'), 'button').props.disabled).toBe(false);
    });

    it('CONTROL-5AAD38D2C228 Cancel closes the application dialog without writing', async () => {
      seedForApps();
      const tree = await open(screen(), t('career.application'));
      await click(byName(tree, t('career.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('job_applications')).toHaveLength(0);
    });
  });

  describe('the resume dialog', () => {
    const BODY = 'Backend engineer. Built Go services and tuned SQL queries for a logistics platform.';

    it('CONTROL-3EB6BF71C7F8 CONTROL-4AA381C0FE3F CONTROL-5D6ED02DDDF3 CONTROL-141D724AF7ED CONTROL-622E29960983 CONTROL-740AAFF3422B CONTROL-F2B73240C7EB saving the first resume version stores it as primary with its ATS score', async () => {
      seedSearch();
      const tree = await open(screen(), t('career.resume'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.newResumeVersion')]);
      expect(field(tree, t('career.versionName')).props).toMatchObject({ name: 'title', autoFocus: true });
      expect(field(tree, t('career.targetRole')).props).toMatchObject({ name: 'target_role', defaultValue: 'backend engineer' });
      expect(field(tree, t('career.notes')).props.name).toBe('notes');

      change(field(tree, t('career.resumeText')), BODY);
      const typed = screen();
      let during: ReactNode = null;
      faultOn = (table, calls) => {
        if (table === 'resume_versions' && calls.some((c) => c.method === 'insert')) during = screen();
        return null;
      };
      await submit(form(typed), { title: 'Platform v1', target_role: 'Platform engineer', notes: 'For SRE roles' });

      expect(byName(during, t('career.saveResume'), 'button').props).toMatchObject({ disabled: true, 'data-loading': true });
      const ats = atsScore(BODY, ['go', 'sql']);
      expect(db.table('resume_versions')).toHaveLength(1);
      expect(db.table('resume_versions')[0]).toMatchObject({
        family_id: FAMILY, profile_id: 'profile-1', created_by: 'user-1', title: 'Platform v1', target_role: 'Platform engineer',
        body: BODY, keywords: ['go', 'sql'], ats_score: ats.score, matched_keywords: ats.matched, missing_keywords: ats.missing,
        is_primary: true, notes: 'For SRE roles',
      });
      expect(h.toasts.success).toEqual([t('careerModule.resumeSaved')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-65620A52561E CONTROL-E54E1BF796FA the keywords and resume text fields rescore the resume live as the user types', async () => {
      seedSearch();
      const tree = await open(screen(), t('career.resume'));
      const keywords = field(tree, t('career.keywordsFromThePostingCommaSeparated'));
      expect(keywords.props).toMatchObject({ name: 'keywords', value: 'go, sql' });
      const body = field(tree, t('career.resumeText'));
      expect(body.props).toMatchObject({ name: 'body', value: '' });
      const scoreLine = (view: ReactNode) => text(nodes(view).find((node) => node.type === 'p' && text(node).startsWith(t('career.atsScore'))));
      expect(scoreLine(tree)).toContain(`${t('career.atsScore')} ${atsScore('', ['go', 'sql']).score}/100`);

      change(body, BODY);
      const withBody = screen();
      expect(field(withBody, t('career.resumeText')).props.value).toBe(BODY);
      const scored = atsScore(BODY, ['go', 'sql']);
      expect(scoreLine(withBody)).toContain(`${t('career.atsScore')} ${scored.score}/100`);
      expect(scoreLine(withBody)).toContain(`${scored.matched.length}/2`);

      change(field(withBody, t('career.keywordsFromThePostingCommaSeparated')), 'go, sql, kubernetes');
      const more = screen();
      const rescored = atsScore(BODY, ['go', 'sql', 'kubernetes']);
      expect(scoreLine(more)).toContain(`${t('career.atsScore')} ${rescored.score}/100`);
      expect(scoreLine(more)).toContain(`${rescored.matched.length}/3`);

      await submit(form(more), { title: 'v1' });
      expect(db.table('resume_versions')[0]).toMatchObject({ keywords: ['go', 'sql', 'kubernetes'], missing_keywords: rescored.missing });
    });

    it('a resume without a name or without text is refused before anything is written', async () => {
      seedSearch();
      const tree = await open(screen(), t('career.resume'));
      change(field(tree, t('career.resumeText')), BODY);
      await submit(form(screen()), { title: ' ' });
      expect(h.toasts.error).toEqual([t('careerModule.nameThisVersion')]);
      change(field(screen(), t('career.resumeText')), '   ');
      await submit(form(screen()), { title: 'v1' });
      expect(h.toasts.error).toEqual([t('careerModule.nameThisVersion'), t('careerModule.pasteTheResumeText')]);
      expect(writes('resume_versions')).toHaveLength(0);
    });

    it('a failed save of a resume is reported and leaves the dialog open', async () => {
      seedSearch();
      const tree = await open(screen(), t('career.resume'));
      change(field(tree, t('career.resumeText')), BODY);
      faultOn = (table, calls) => (table === 'resume_versions' && calls.some((c) => c.method === 'insert') ? fail : null);
      await submit(form(screen()), { title: 'v1' });
      expect(h.toasts.error).toEqual([failed]);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.newResumeVersion')]);
      expect(byName(after, t('career.saveResume'), 'button').props.disabled).toBe(false);
    });

    it('CONTROL-B952A91CC1B4 Cancel closes the resume dialog without writing', async () => {
      seedSearch();
      const tree = await open(screen(), t('career.resume'));
      await click(byName(tree, t('career.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('resume_versions')).toHaveLength(0);
    });
  });
});
