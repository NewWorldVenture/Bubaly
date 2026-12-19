// components/modules/health-module.tsx — the family Health page. Its controls
// open six dialogs (metric, workout, symptom, goal, checkup, AI coach), write
// through the browser Supabase client, resolve or delete a symptom, switch the
// tab bar and retry a failed load.
//
// The REAL HealthModule, rendered with tests/helpers/module-harness.tsx against
// an in-memory database. Module boundaries only are mocked: the Supabase
// client, useRealtimeQuery, the app context, toast, confirm, the locale
// provider, the UI primitives and `fetch` for the coach route. ErrorState is the
// real one, so its Try again button is the one a visitor sees.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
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
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await vi.importActual<typeof import('@/components/ui/states-client')>('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);

const { HealthModule } = await import('@/components/modules/health-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
const ADA = { id: 'member-1', user_id: 'user-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', user_id: 'user-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };

let db: InMemorySupabase;
let fetchMock: ReturnType<typeof vi.fn>;

function signInAs(member: typeof ADA) {
  Object.assign(h.app as Record<string, unknown>, {
    familyId: FAMILY, userId: member.user_id, members: [ADA, BEN], selfMember: member, role: member.role,
  });
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  h.timeZone = 'America/New_York';
  signInAs(ADA);
  fetchMock = vi.fn(async () => { throw new Error('unexpected fetch'); });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(HealthModule));

function dialogIn(tree: ReactNode, title: string): Node | undefined {
  return nodes(tree).find((node) => node.props.role === 'dialog' && node.props['aria-label'] === title);
}
function dialog(title: string): Node {
  const found = dialogIn(screen(), title);
  if (!found) throw new Error(`no dialog titled ${title}`);
  return found;
}
/** The control a Field labels, by the label's own text. */
function field(title: string, label: string): Node {
  const labels = nodes(dialog(title)).filter((node) => node.type === 'label'
    && (Array.isArray(node.props.children) ? node.props.children[0] : node.props.children) === label);
  expect(labels, `one field labelled ${label}`).toHaveLength(1);
  const control = nodes(labels[0]).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`no control under ${label}`);
  return control;
}
const submitButton = (title: string, label: string) => byName(dialog(title), label, 'button');
/** The `<Button>` stub carries data-loading; a plain `<button>` does not. */
const isButtonComponent = (node: Node) => 'data-loading' in node.props;
/** The action inside the EmptyState that shows `title`. */
function emptyStateAction(title: string, label: string): Node {
  const box = nodes(screen()).filter((node) => node.type === 'div' && Array.isArray(node.props.children)
    && (node.props.children as ReactNode[])[0] === title);
  expect(box, `one empty state titled ${title}`).toHaveLength(1);
  return byName(box[0], new RegExp(`^${label}$`), 'button');
}
const closeDialog = (title: string) => (dialog(title).props.onClose as () => void)();

const METRIC = t('health.logHealthMetric');
const WORKOUT = t('health.logWorkout');
const SYMPTOM = t('health.logSymptom');
const GOAL = t('health.setHealthGoal');
const APPT = t('health.addAppointment');
const COACH = t('health.aiHealthCoach');

describe('the health page loads, or says it could not and retries', () => {
  it('CONTROL-D48394F2C07F a failed read shows the load error, and Try again re-reads every list and shows the page', async () => {
    h.readErrors.health_metrics = 'connection reset';
    const failed = screen();
    expect(text(failed)).toContain(t('healthDashboard.loadError'));
    expect(has(failed, t('health.health'))).toBe(false);

    await click(byName(failed, t('states.tryAgain'), 'button'));

    expect([...h.refreshes].sort()).toEqual(['appointments', 'health_goals', 'health_metrics', 'reminders', 'symptom_logs', 'workout_logs']);
    const loaded = screen();
    expect(has(loaded, t('healthDashboard.loadError'))).toBe(false);
    expect(has(loaded, t('health.health'))).toBe(true);
  });
});

describe('every way in opens the dialog it names', () => {
  it('CONTROL-3AD5A45EB0A4 the header Log metric button opens the Log health metric dialog', async () => {
    expect(dialogIn(screen(), METRIC)).toBeUndefined();
    const header = nodes(screen()).find((node) => node.type === 'header')!;
    await click(byName(header, new RegExp(`^${t('health.logMetric')}$`), 'button'));
    expect(dialogIn(screen(), METRIC)).toBeDefined();
  });

  it('CONTROL-711DC8A602EE the header Log workout button opens the Log workout dialog', async () => {
    const header = nodes(screen()).find((node) => node.type === 'header')!;
    await click(byName(header, new RegExp(`^${WORKOUT}$`), 'button'));
    expect(dialogIn(screen(), WORKOUT)).toBeDefined();
  });

  it('CONTROL-91DECA9AE2E2 the Set goals link in Activity summary opens the Set health goal dialog', async () => {
    expect(dialogIn(screen(), GOAL)).toBeUndefined();
    await click(byName(screen(), new RegExp(`^${t('health.setGoals')}$`), 'button'));
    expect(dialogIn(screen(), GOAL)).toBeDefined();
  });

  it('CONTROL-A182F2634D88 the empty Activity summary offers Log metric, which opens the metric dialog', async () => {
    await click(emptyStateAction(t('health.noActivityDataYet'), t('health.logMetric')));
    expect(dialogIn(screen(), METRIC)).toBeDefined();
  });

  it('CONTROL-D7FEFCA74BF0 the empty Family health at a glance offers Log metric, which opens the metric dialog', async () => {
    await click(emptyStateAction(t('health.noMemberHealthData'), t('health.logMetric')));
    expect(dialogIn(screen(), METRIC)).toBeDefined();
  });

  it('CONTROL-A2869237A980 the Log workout link beside Recent workouts opens the workout dialog', async () => {
    const plain = allByName(screen(), WORKOUT, 'button').filter((node) => !isButtonComponent(node));
    expect(plain).toHaveLength(1);
    await click(plain[0]);
    expect(dialogIn(screen(), WORKOUT)).toBeDefined();
  });

  it('CONTROL-35A11668C1AF the empty Recent workouts offers Log workout, which opens the workout dialog', async () => {
    await click(emptyStateAction(t('health.noWorkoutsLogged'), WORKOUT));
    expect(dialogIn(screen(), WORKOUT)).toBeDefined();
  });

  it('CONTROL-6522C4BF516F the Log symptom button on the Symptom journal opens the Log symptom dialog', async () => {
    db.seed('symptom_logs', [{ id: 's-1', family_id: FAMILY, member_id: 'member-1', symptom: 'Cough', severity: 2, status: 'active', started_at: '2026-10-10T12:00:00.000Z', body_area: null, notes: null }]);
    const buttons = allByName(screen(), new RegExp(`^${SYMPTOM}$`), 'button');
    expect(buttons).toHaveLength(1);
    await click(buttons[0]);
    expect(dialogIn(screen(), SYMPTOM)).toBeDefined();
  });

  it('CONTROL-C8CF10FDDD56 the empty Symptom journal offers Log symptom, which opens the symptom dialog', async () => {
    await click(emptyStateAction(t('health.noSymptomsLogged'), SYMPTOM));
    expect(dialogIn(screen(), SYMPTOM)).toBeDefined();
  });

  it('CONTROL-DAF740DE09C4 the Add checkup button under Upcoming checkups opens the Add appointment dialog', async () => {
    expect(dialogIn(screen(), APPT)).toBeUndefined();
    await click(byName(screen(), new RegExp(`${t('health.addCheckup')}$`), 'button'));
    expect(dialogIn(screen(), APPT)).toBeDefined();
  });

  it('CONTROL-67AE1FE16BFD the Ask AI button opens the AI health coach dialog', async () => {
    expect(dialogIn(screen(), COACH)).toBeUndefined();
    await click(byName(screen(), t('health.askAi'), 'button'));
    expect(dialogIn(screen(), COACH)).toBeDefined();
  });
});

describe('the tab bar', () => {
  it('CONTROL-D878F382B2BF each tab is a named button and clicking one makes it the active tab', async () => {
    const tabs = nodes(screen()).filter((node) => node.type === 'button' && String(node.props.className).includes('tab-item'));
    expect(tabs.map((node) => text(node))).toEqual([
      'healthDashboard.overview', 'health.activity', 'healthDashboard.nutrition', 'health.sleep',
      'healthDashboard.checkups', 'healthDashboard.medications', 'healthDashboard.documents', 'healthDashboard.vitals',
    ].map((key) => t(key)));
    const active = () => nodes(screen()).filter((node) => String(node.props.className).includes('tab-item-active')).map((node) => text(node));
    expect(active()).toEqual([t('healthDashboard.overview')]);

    await click(byName(screen(), t('healthDashboard.medications'), 'button'));
    expect(active()).toEqual([t('healthDashboard.medications')]);
  });
});

describe('Add appointment', () => {
  async function openAppt() {
    await click(byName(screen(), new RegExp(`${t('health.addCheckup')}$`), 'button'));
  }

  it('CONTROL-E5DBE4BB98A3 the Add appointment dialog closes from its close control', async () => {
    await openAppt();
    closeDialog(APPT);
    expect(dialogIn(screen(), APPT)).toBeUndefined();
  });

  it('CONTROL-85D033CD5A51 CONTROL-DB22A8E520D4 CONTROL-37B09BCA7582 CONTROL-E10914998E4F CONTROL-F109473CA2B1 CONTROL-5EAE968B25A9 CONTROL-81586E68C8C6 title, member, date, provider, location and notes are saved as one appointment on the family clock', async () => {
    await openAppt();
    expect(submitButton(APPT, APPT).props.disabled).toBe(true);

    change(field(APPT, t('health.title')), 'Dentist');
    expect(submitButton(APPT, APPT).props.disabled).toBe(true);
    const members = nodes(field(APPT, t('health.member'))).filter((node) => node.type === 'option').map((node) => text(node));
    expect(members).toEqual([t('healthDashboard.allMembers'), 'Ada', 'Ben']);
    change(field(APPT, t('health.member')), 'member-2');
    change(field(APPT, t('health.dateTime')), '2026-10-13T15:00');
    change(field(APPT, t('health.provider')), '  Dr. Lee ');
    change(field(APPT, t('health.location')), ' Oak Medical ');
    change(field(APPT, t('health.notes')), 'Bring the insurance card');
    expect(field(APPT, t('health.title')).props.value).toBe('Dentist');
    expect(field(APPT, t('health.member')).props.value).toBe('member-2');
    expect(submitButton(APPT, APPT).props.disabled).toBe(false);

    await click(submitButton(APPT, APPT));

    expect(db.table('appointments')).toEqual([expect.objectContaining({
      family_id: FAMILY, title: 'Dentist', starts_at: '2026-10-13T19:00:00.000Z', member_id: 'member-2',
      provider: 'Dr. Lee', location: 'Oak Medical', notes: 'Bring the insurance card', created_by: 'user-1',
    })]);
    expect(h.toasts.success).toEqual([t('healthModule.appointmentAdded')]);
    expect(dialogIn(screen(), APPT)).toBeUndefined();
  });

  it('CONTROL-81586E68C8C6 a refused appointment insert says it failed and keeps the dialog open', async () => {
    h.fault = (table, calls) => (table === 'appointments' && calls.includes('insert') ? { message: 'denied', code: '42501' } : null);
    await openAppt();
    change(field(APPT, t('health.title')), 'Dentist');
    change(field(APPT, t('health.dateTime')), '2026-10-13T15:00');
    await click(submitButton(APPT, APPT));

    expect(h.toasts.error).toEqual([t('healthModule.failedToSaveAppointment')]);
    expect(h.toasts.success).toEqual([]);
    expect(dialogIn(screen(), APPT)).toBeDefined();
    expect(field(APPT, t('health.title')).props.value).toBe('Dentist');
  });
});

describe('Log health metric', () => {
  async function openMetric() {
    const header = nodes(screen()).find((node) => node.type === 'header')!;
    await click(byName(header, new RegExp(`^${t('health.logMetric')}$`), 'button'));
  }

  it('CONTROL-1E3F77CC4BAC the Log health metric dialog closes from its close control', async () => {
    await openMetric();
    closeDialog(METRIC);
    expect(dialogIn(screen(), METRIC)).toBeUndefined();
  });

  it('CONTROL-A3A001D59E8D CONTROL-E422392CC18F CONTROL-3E3F223F950C CONTROL-646615AA9900 CONTROL-8549ACD15891 member, type, value and time log one metric with its unit', async () => {
    await openMetric();
    const save = () => submitButton(METRIC, t('health.logMetric'));
    expect(save().props.disabled).toBe(true);

    change(field(METRIC, t('health.familyMember')), 'member-2');
    expect(save().props.disabled).toBe(true);
    change(field(METRIC, t('health.metricType')), 'heart_rate');
    change(field(METRIC, t('health.value')), '72');
    change(field(METRIC, t('health.dateTimeOptional')), '2026-10-13T21:00');
    expect(field(METRIC, t('health.metricType')).props.value).toBe('heart_rate');
    expect(save().props.disabled).toBe(false);

    await click(save());

    expect(db.table('health_metrics')).toEqual([expect.objectContaining({
      family_id: FAMILY, member_id: 'member-2', type: 'heart_rate', value: 72, unit: 'bpm',
      recorded_at: '2026-10-14T01:00:00.000Z', created_by: 'user-1',
    })]);
    expect(h.toasts.success).toEqual([t('healthModule.metricLogged')]);
    expect(dialogIn(screen(), METRIC)).toBeUndefined();
  });

  it('CONTROL-8549ACD15891 a refused metric insert says it failed and keeps the dialog open', async () => {
    h.fault = (table, calls) => (table === 'health_metrics' && calls.includes('insert') ? { message: 'denied' } : null);
    await openMetric();
    change(field(METRIC, t('health.familyMember')), 'member-1');
    change(field(METRIC, t('health.value')), '9000');
    await click(submitButton(METRIC, t('health.logMetric')));

    expect(h.toasts.error).toEqual([t('healthModule.failedToLogMetric')]);
    expect(dialogIn(screen(), METRIC)).toBeDefined();
  });
});

describe('Log workout', () => {
  async function openWorkout() {
    const header = nodes(screen()).find((node) => node.type === 'header')!;
    await click(byName(header, new RegExp(`^${WORKOUT}$`), 'button'));
  }

  it('CONTROL-4EC06DD857DD the Log workout dialog closes from its close control', async () => {
    await openWorkout();
    closeDialog(WORKOUT);
    expect(dialogIn(screen(), WORKOUT)).toBeUndefined();
  });

  it('CONTROL-D19357155CBE CONTROL-233BF321961F CONTROL-ADCA727B6AE9 CONTROL-B4C0EC68A2A1 CONTROL-474D0BFE27B2 CONTROL-115F2F4A404C CONTROL-030F8898AF41 CONTROL-4465890F6450 member, activity, duration, calories, distance, time and notes log one workout', async () => {
    await openWorkout();
    const save = () => submitButton(WORKOUT, WORKOUT);
    expect(save().props.disabled).toBe(true);

    change(field(WORKOUT, t('health.familyMember')), 'member-1');
    expect(save().props.disabled).toBe(true);
    change(field(WORKOUT, t('health.activity')), 'Swim practice');
    change(field(WORKOUT, t('health.durationMin')), '45');
    change(field(WORKOUT, t('health.calories')), '320');
    change(field(WORKOUT, t('health.distanceMiles')), '1.5');
    change(field(WORKOUT, t('health.dateTime')), '2026-10-13T18:15');
    change(field(WORKOUT, t('health.notesOptional')), 'Felt great');
    expect(save().props.disabled).toBe(false);

    await click(save());

    expect(db.table('workout_logs')).toEqual([expect.objectContaining({
      family_id: FAMILY, member_id: 'member-1', activity: 'Swim practice', duration_minutes: 45, calories: 320,
      distance: 1.5, notes: 'Felt great', recorded_at: '2026-10-13T22:15:00.000Z', created_by: 'user-1',
    })]);
    expect(h.toasts.success).toEqual([t('healthModule.workoutLogged')]);
    expect(dialogIn(screen(), WORKOUT)).toBeUndefined();
    // workout_logs is not in the realtime publication: the page shows it itself.
    expect(has(screen(), 'Swim practice')).toBe(true);
    expect(has(screen(), t('health.noWorkoutsLogged'))).toBe(false);
  });

  it('CONTROL-4465890F6450 a refused workout insert says it failed and keeps the dialog open', async () => {
    h.fault = (table, calls) => (table === 'workout_logs' && calls.includes('insert') ? { message: 'denied' } : null);
    await openWorkout();
    change(field(WORKOUT, t('health.familyMember')), 'member-1');
    change(field(WORKOUT, t('health.activity')), 'Run');
    await click(submitButton(WORKOUT, WORKOUT));

    expect(h.toasts.error).toEqual([t('healthModule.failedToLogWorkout')]);
    expect(dialogIn(screen(), WORKOUT)).toBeDefined();
  });
});

describe('Log symptom', () => {
  async function openSymptom() {
    await click(emptyStateAction(t('health.noSymptomsLogged'), SYMPTOM));
  }

  it('CONTROL-A2867D367288 the Log symptom dialog closes from its close control', async () => {
    await openSymptom();
    closeDialog(SYMPTOM);
    expect(dialogIn(screen(), SYMPTOM)).toBeUndefined();
  });

  it('CONTROL-5114ED760698 CONTROL-E0786A449436 CONTROL-33A4371F9A65 CONTROL-702BEF1E5928 CONTROL-769D6BEF7C3F CONTROL-D71A82A1B93D CONTROL-FFBF2A32A6E8 member, symptom, severity, body area, start and notes log one trimmed symptom', async () => {
    await openSymptom();
    const save = () => submitButton(SYMPTOM, SYMPTOM);
    expect(save().props.disabled).toBe(true);

    change(field(SYMPTOM, t('health.familyMember')), 'member-2');
    change(field(SYMPTOM, t('health.symptom')), '   ');
    expect(save().props.disabled).toBe(true);
    change(field(SYMPTOM, t('health.symptom')), ' Fever ');
    const severities = nodes(field(SYMPTOM, t('health.severity'))).filter((node) => node.type === 'option').map((node) => node.props.value);
    expect(severities).toEqual(['1', '2', '3', '4', '5']);
    expect(field(SYMPTOM, t('health.severity')).props.value).toBe('3');
    change(field(SYMPTOM, t('health.severity')), '5');
    change(field(SYMPTOM, t('health.bodyAreaOptional')), ' Head ');
    change(field(SYMPTOM, t('health.startedOptional')), '2026-10-13T07:30');
    change(field(SYMPTOM, t('health.notesOptional')), ' Took ibuprofen ');
    expect(field(SYMPTOM, t('health.notesOptional')).type).toBe('textarea');
    expect(save().props.disabled).toBe(false);

    await click(save());

    expect(db.table('symptom_logs')).toEqual([expect.objectContaining({
      family_id: FAMILY, member_id: 'member-2', symptom: 'Fever', severity: 5, body_area: 'Head',
      notes: 'Took ibuprofen', started_at: '2026-10-13T11:30:00.000Z', created_by: 'user-1',
    })]);
    expect(h.toasts.success).toEqual([t('healthModule.symptomLogged')]);
    expect(dialogIn(screen(), SYMPTOM)).toBeUndefined();
    // symptom_logs is not in the realtime publication: the page shows it itself.
    expect(has(screen(), 'Fever')).toBe(true);
    expect(has(screen(), t('health.noSymptomsLogged'))).toBe(false);
  });

  it('CONTROL-FFBF2A32A6E8 a refused symptom insert says it failed and keeps the dialog open', async () => {
    h.fault = (table, calls) => (table === 'symptom_logs' && calls.includes('insert') ? { message: 'denied' } : null);
    await openSymptom();
    change(field(SYMPTOM, t('health.familyMember')), 'member-1');
    change(field(SYMPTOM, t('health.symptom')), 'Cough');
    await click(submitButton(SYMPTOM, SYMPTOM));

    expect(h.toasts.error).toEqual([t('healthModule.failedToLogSymptom')]);
    expect(dialogIn(screen(), SYMPTOM)).toBeDefined();
  });
});

describe('a logged symptom can be resolved or deleted', () => {
  const COUGH = { id: 's-1', family_id: FAMILY, member_id: 'member-1', symptom: 'Cough', severity: 2, status: 'active', started_at: '2026-10-10T12:00:00.000Z', ended_at: null, body_area: null, notes: null };
  const byTitle = (title: string) => {
    const found = nodes(screen()).filter((node) => node.type === 'button' && node.props.title === title);
    expect(found).toHaveLength(1);
    return found[0];
  };

  it('CONTROL-D0F2E097A32B Mark resolved resolves the active symptom in this family and says so', async () => {
    db.seed('symptom_logs', [{ ...COUGH }]);
    await click(byTitle(t('health.markResolved')));

    expect(db.table('symptom_logs')[0]).toEqual(expect.objectContaining({ id: 's-1', status: 'resolved' }));
    expect(typeof db.table('symptom_logs')[0].ended_at).toBe('string');
    expect(h.toasts.success).toEqual([t('healthModule.markedResolved')]);
    expect(h.calls.find((call) => call.table === 'symptom_logs')?.calls).toEqual(['update', 'eq', 'eq', 'select']);
    // The row on screen is the resolved one: labelled, and no longer offering Mark resolved.
    const after = screen();
    expect(has(after, 'Cough')).toBe(true);
    expect(has(after, t('health.resolved'))).toBe(true);
    expect(nodes(after).filter((node) => node.type === 'button' && node.props.title === t('health.markResolved'))).toEqual([]);
  });

  it('CONTROL-D0F2E097A32B Mark resolved over a row the write did not reach says it failed', async () => {
    db.seed('symptom_logs', [{ ...COUGH }]);
    const resolve = byTitle(t('health.markResolved'));
    db.replace('symptom_logs', []);
    await click(resolve);

    expect(h.toasts.error).toEqual([t('healthModule.failedToUpdateSymptom')]);
    expect(h.toasts.success).toEqual([]);
    expect(has(screen(), t('health.resolved'))).toBe(false);
  });

  it('CONTROL-0FFA587F2CA1 Delete asks first, and a declined confirm deletes nothing', async () => {
    db.seed('symptom_logs', [{ ...COUGH }]);
    h.confirmAnswer = false;
    await click(byTitle(t('health.delete')));

    expect(db.table('symptom_logs')).toHaveLength(1);
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toEqual([]);
    expect(has(screen(), 'Cough')).toBe(true);
  });

  it('CONTROL-0FFA587F2CA1 Delete, once confirmed, removes the symptom and says so; a delete that reached no row says it failed', async () => {
    db.seed('symptom_logs', [{ ...COUGH }]);
    const remove = byTitle(t('health.delete'));
    await click(remove);
    expect(db.table('symptom_logs')).toEqual([]);
    expect(h.toasts.success).toEqual([t('healthModule.symptomRemoved')]);
    // The deleted symptom leaves the journal without a reload.
    expect(has(screen(), 'Cough')).toBe(false);
    expect(has(screen(), t('health.noSymptomsLogged'))).toBe(true);

    await click(remove);
    expect(h.toasts.error).toEqual([t('healthModule.failedToDeleteSymptom')]);
  });
});

describe('a saved write shows on the page without a reload', () => {
  // None of these tables is in the realtime publication, so no channel will
  // ever re-read them: the page has to show its own write.
  it('CONTROL-81586E68C8C6 a saved upcoming appointment appears under Upcoming checkups', async () => {
    expect(has(screen(), t('health.noUpcomingCheckups'))).toBe(true);
    await click(byName(screen(), new RegExp(`${t('health.addCheckup')}$`), 'button'));
    change(field(APPT, t('health.title')), 'Dentist');
    change(field(APPT, t('health.dateTime')), '2099-01-05T15:00');
    await click(submitButton(APPT, APPT));

    expect(h.toasts.success).toEqual([t('healthModule.appointmentAdded')]);
    const after = screen();
    expect(has(after, 'Dentist')).toBe(true);
    expect(has(after, t('health.noUpcomingCheckups'))).toBe(false);
  });

  it('CONTROL-8549ACD15891 a metric logged for now appears in the activity summary and the member card', async () => {
    expect(has(screen(), t('health.noActivityDataYet'))).toBe(true);
    const header = nodes(screen()).find((node) => node.type === 'header')!;
    await click(byName(header, new RegExp(`^${t('health.logMetric')}$`), 'button'));
    change(field(METRIC, t('health.familyMember')), 'member-2');
    change(field(METRIC, t('health.metricType')), 'heart_rate');
    change(field(METRIC, t('health.value')), '72');
    await click(submitButton(METRIC, t('health.logMetric')));

    expect(h.toasts.success).toEqual([t('healthModule.metricLogged')]);
    const after = screen();
    expect(has(after, t('health.noActivityDataYet'))).toBe(false);
    expect(has(after, t('health.noMemberHealthData'))).toBe(false);
    expect(has(after, `72 ${t('healthDashboard.unitBpm')}`)).toBe(true);
  });

  it('CONTROL-87CB0014A34D a saved step goal changes the family goal the activity summary counts against', async () => {
    db.seed('health_metrics', [{ id: 'm-1', family_id: FAMILY, member_id: 'member-1', type: 'steps', value: 1200, unit: 'steps', recorded_at: new Date().toISOString(), created_by: 'user-1' }]);
    // Two members, 10,000 steps each by default.
    expect(has(screen(), '1,200 / 20,000')).toBe(true);
    await click(byName(screen(), new RegExp(`^${t('health.setGoals')}$`), 'button'));
    change(field(GOAL, t('health.familyMember')), 'member-1');
    change(field(GOAL, t('health.target')), '6000');
    await click(submitButton(GOAL, t('healthDashboard.saveGoal')));

    expect(h.toasts.success).toEqual([t('healthModule.goalSaved')]);
    expect(has(screen(), '1,200 / 16,000')).toBe(true);
  });

  it('a refused write re-reads nothing', async () => {
    h.fault = (table, calls) => (table === 'workout_logs' && calls.includes('insert') ? { message: 'denied' } : null);
    const header = nodes(screen()).find((node) => node.type === 'header')!;
    await click(byName(header, new RegExp(`^${WORKOUT}$`), 'button'));
    change(field(WORKOUT, t('health.familyMember')), 'member-1');
    change(field(WORKOUT, t('health.activity')), 'Run');
    await click(submitButton(WORKOUT, WORKOUT));

    expect(h.refreshes).toEqual([]);
    expect(has(screen(), t('health.noWorkoutsLogged'))).toBe(true);
  });
});

describe('Set health goal', () => {
  async function openGoal() {
    await click(byName(screen(), new RegExp(`^${t('health.setGoals')}$`), 'button'));
  }

  it('CONTROL-CC73BEBACEED the Set health goal dialog closes from its close control', async () => {
    await openGoal();
    closeDialog(GOAL);
    expect(dialogIn(screen(), GOAL)).toBeUndefined();
  });

  it('CONTROL-35557398B64D CONTROL-B68499029AC2 CONTROL-F34A3B995CAC CONTROL-2E9EBB9804E0 CONTROL-87CB0014A34D member, metric, period and target save one goal per member, metric and period', async () => {
    await openGoal();
    const save = () => submitButton(GOAL, t('healthDashboard.saveGoal'));
    expect(save().props.disabled).toBe(true);

    change(field(GOAL, t('health.familyMember')), 'member-2');
    change(field(GOAL, t('health.metric')), 'sleep_hours');
    change(field(GOAL, t('health.period')), 'weekly');
    change(field(GOAL, t('health.target')), '8');
    expect(field(GOAL, t('health.period')).props.value).toBe('weekly');
    expect(save().props.disabled).toBe(false);

    await click(save());

    expect(db.table('health_goals')).toEqual([expect.objectContaining({
      family_id: FAMILY, member_id: 'member-2', metric_type: 'sleep_hours', period: 'weekly', target: 8,
      label: 'Sleep', is_active: true, created_by: 'user-1',
    })]);
    expect(h.toasts.success).toEqual([t('healthModule.goalSaved')]);
    expect(dialogIn(screen(), GOAL)).toBeUndefined();
  });

  it('CONTROL-87CB0014A34D a target of zero or less is refused and nothing is saved', async () => {
    await openGoal();
    change(field(GOAL, t('health.familyMember')), 'member-1');
    change(field(GOAL, t('health.target')), '-5');
    await click(submitButton(GOAL, t('healthDashboard.saveGoal')));

    expect(db.table('health_goals')).toEqual([]);
    expect(h.toasts.error).toEqual([t('healthModule.targetMustBeGreaterThan')]);
    expect(dialogIn(screen(), GOAL)).toBeDefined();
  });

  it('CONTROL-87CB0014A34D a refused goal write says it failed and keeps the dialog open', async () => {
    h.fault = (table, calls) => (table === 'health_goals' && calls.includes('upsert') ? { message: 'denied' } : null);
    await openGoal();
    change(field(GOAL, t('health.familyMember')), 'member-1');
    change(field(GOAL, t('health.target')), '10000');
    await click(submitButton(GOAL, t('healthDashboard.saveGoal')));

    expect(h.toasts.error).toEqual([t('healthModule.failedToSaveGoal')]);
    expect(dialogIn(screen(), GOAL)).toBeDefined();
  });
});

describe('the AI health coach', () => {
  async function openCoach() {
    await click(byName(screen(), t('health.askAi'), 'button'));
  }
  const askButton = () => byName(dialog(COACH), new RegExp(`${t('health.askTheCoach')}$`), 'button');
  const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

  it('CONTROL-3DAEF6BCC421 the AI health coach dialog closes from its close control', async () => {
    await openCoach();
    closeDialog(COACH);
    expect(dialogIn(screen(), COACH)).toBeUndefined();
  });

  it('CONTROL-3EA14E8A0DE2 CONTROL-2458D82460F9 CONTROL-66AE26DA7C02 a manager asks about one member, sees Thinking while it runs, then the answer', async () => {
    let answer!: (value: unknown) => void;
    fetchMock.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await openCoach();
    expect(askButton().props.disabled).toBe(true);

    const about = nodes(field(COACH, t('health.aboutOptional'))).filter((node) => node.type === 'option').map((node) => text(node));
    expect(about).toEqual([t('health.generalWholeFamily'), 'Ada', 'Ben']);
    change(field(COACH, t('health.aboutOptional')), 'member-2');
    change(field(COACH, t('health.question')), '   ');
    expect(askButton().props.disabled).toBe(true);
    change(field(COACH, t('health.question')), '  How much sleep does Ben need?  ');
    expect(field(COACH, t('health.question')).type).toBe('textarea');
    expect(askButton().props.disabled).toBe(false);

    const asking = (askButton().props.onClick as () => Promise<void>)();
    const pending = byName(dialog(COACH), new RegExp(`${t('healthDashboard.thinking')}$`), 'button');
    expect(pending.props.disabled).toBe(true);
    expect(pending.props['data-loading']).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/ai/health/coach');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ question: 'How much sleep does Ben need?', memberId: 'member-2' });

    answer(reply(200, { text: 'About ten hours a night.' }));
    await asking;
    await settle();
    expect(text(dialog(COACH))).toContain('About ten hours a night.');
    expect(askButton().props.disabled).toBe(false);
  });

  it('CONTROL-3EA14E8A0DE2 a child may ask only about themselves or the family in general, and a general question sends no member', async () => {
    signInAs(BEN);
    fetchMock.mockResolvedValue(reply(200, { text: 'Drink water.' }));
    await openCoach();
    const about = nodes(field(COACH, t('health.aboutOptional'))).filter((node) => node.type === 'option').map((node) => text(node));
    expect(about).toEqual([t('health.generalWholeFamily'), 'Ben']);

    change(field(COACH, t('health.question')), 'Tips for staying hydrated?');
    await click(askButton());
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({ question: 'Tips for staying hydrated?', memberId: null });
    expect(text(dialog(COACH))).toContain('Drink water.');
  });

  it('CONTROL-66AE26DA7C02 the route\'s refusal is shown in the dialog, and a missing reason falls back to Coach unavailable', async () => {
    fetchMock.mockResolvedValueOnce(reply(403, { error: 'Only your own health.' }));
    await openCoach();
    change(field(COACH, t('health.question')), 'How is Ben?');
    await click(askButton());
    expect(text(dialog(COACH))).toContain('Only your own health.');

    fetchMock.mockResolvedValueOnce(reply(503, {}));
    await click(askButton());
    expect(text(dialog(COACH))).toContain(t('healthDashboard.coachUnavailable'));
    expect(text(dialog(COACH))).not.toContain('Only your own health.');
  });

  it('CONTROL-66AE26DA7C02 a network failure says so and re-enables the button', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await openCoach();
    change(field(COACH, t('health.question')), 'Any tips?');
    await click(askButton());
    expect(text(dialog(COACH))).toContain(t('healthDashboard.networkError'));
    expect(askButton().props.disabled).toBe(false);
  });
});
