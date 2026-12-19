// FIXTURE data for the Bubaly Bot home (/home) previews: what
// lib/bubaly-home/load.ts would hand BubalyHome for one ordinary Saturday of
// the Rivera family (Maya, a parent and the viewer; Sam and Leo, the kids).
// Typed against the real BubalyHomeData, and the words come from the real
// en-US catalogue through the same pure helpers the loader uses
// (buildStatusLine, buildSuggestions, roleGreeting, workingRunsFrom,
// summarizeNeeds), so the screen reads exactly as the live page would.
// None of it is real family data, and nothing under app/, components/ or lib/
// imports this file.
import type { AppContextValue } from '@/components/app/app-context';
import type { BubalyHomeData } from '@/lib/bubaly-home/load';
import {
  buildStatusLine, buildSuggestions, type HomeMember, type HomeNext, type HomeTodayItem,
} from '@/lib/bubaly-home/compose';
import type { BubalyEngine } from '@/lib/bubaly-bot/types';
import type { ApprovalCardData } from '@/lib/approvals/card-data';
import { getMessages } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { needsHeadline, summarizeNeeds, topNeeds, type NeedItem } from '@/lib/home/needs-attention';
import { workingRunsFrom, type CompletedItem, type WorkingRunRow, type WorkingStepRow } from '@/lib/home/today';
import { roleGreeting } from '@/lib/ui/role-surface';
import type { Tables } from '@/lib/database.types';
import { fixtureMembers } from './app';
import type { FixtureHandler } from '../define-screen';
import { supabaseTable } from './supabase';

const catalogue = getMessages('en-US');
const t = (key: string, params?: Record<string, string | number>) => translate(catalogue, key, params);

/** The fixture's clock: Saturday Dec 19 2026, early afternoon in New York. */
const day = '2026-12-19';
const at = (hhmm: string) => new Date(`${day}T${hhmm}:00-05:00`).toISOString();
const clock: Record<string, string> = {
  [at('09:00')]: '9:00 AM', [at('12:30')]: '12:30 PM', [at('17:30')]: '5:30 PM', [at('19:00')]: '7:00 PM',
};
const fmtTime = (iso: string) => clock[iso] ?? '';

/** Sam is one of the kids in these previews (the shared app fixture has Sam as a parent). */
export const homeAppMembers: Tables<'family_members'>[] = fixtureMembers.map((m) => (m.display_name === 'Sam' ? { ...m, role: 'child', user_id: null } : m));
export const homeApp: Partial<AppContextValue> = { members: homeAppMembers, selfMember: homeAppMembers[0] };

const members: HomeMember[] = [
  { id: 'fixture-member-maya', name: 'Maya', color: '#7c3aed', role: 'parent', isMe: true },
  { id: 'fixture-member-sam', name: 'Sam', color: '#2563eb', role: 'child', isMe: false },
  { id: 'fixture-member-leo', name: 'Leo', color: '#f59e0b', role: 'child', isMe: false },
];

const schedule: HomeTodayItem[] = [
  { key: 'event:soccer', kind: 'event', title: 'Sam’s soccer game', href: '/dashboard/calendar', timeLabel: '9:00 AM',
    memberId: 'fixture-member-sam', reason: '', overdue: false, severity: null, past: true },
  { key: 'event:lunch', kind: 'event', title: 'Grandma’s birthday lunch', href: '/dashboard/calendar', timeLabel: '12:30 PM',
    memberId: null, reason: '', overdue: false, severity: null, past: true },
  { key: 'event:recital', kind: 'event', title: 'Leo’s piano recital', href: '/dashboard/calendar', timeLabel: '5:30 PM',
    memberId: 'fixture-member-leo', reason: 'Leave by 5:05 PM: 20 minutes to Maple Hall', overdue: false, severity: 'warn', past: false },
  { key: 'reminder:trash', kind: 'reminder', title: 'Put the recycling out', href: '/dashboard/reminders', timeLabel: '7:00 PM',
    memberId: 'fixture-member-sam', reason: '', overdue: false, severity: null, past: false },
];
const tasks: HomeTodayItem[] = [
  { key: 'todo:library', kind: 'todo', title: 'Return the library books', href: '/dashboard/todos', timeLabel: null,
    memberId: 'fixture-member-maya', reason: 'Overdue by 2 days', overdue: true, severity: null, past: false },
  { key: 'todo:permission', kind: 'todo', title: 'Sign Leo’s field trip form', href: '/dashboard/todos', timeLabel: null,
    memberId: 'fixture-member-leo', reason: 'Due today', overdue: false, severity: null, past: false },
];

const approval: ApprovalCardData = {
  id: 'appr-dentist',
  title: 'Book Leo’s dentist cleaning, Tue Jan 5 at 3:30 PM',
  summary: 'Riverside Dental has an opening right after school. Nothing else is on the calendar then.',
  consequences: ['Adds the visit to the family calendar', 'Reminds you the day before'],
  domain: 'calendar',
  requestedBy: 'Bubaly',
  requestedAt: at('13:05'),
  expiresAt: null,
  runId: 'fixture-run-dentist',
  amountCents: null,
  canEdit: false,
};
const needItems: NeedItem[] = [
  { id: 'ai_approval:appr-dentist', kind: 'ai_approval', title: approval.title, href: '/dashboard/needs-you', urgency: 'normal', createdAt: at('13:05') },
  { id: 'approval:pa-ball', kind: 'approval', title: 'Sam asked to spend $18 on a new soccer ball', href: '/dashboard/wallet', urgency: 'normal', createdAt: at('11:40') },
];

export const workingRows: WorkingRunRow[] = [
  { id: 'fixture-run-dinners', summary: 'Planning next week’s dinners', state: 'executing', plan_id: 'fixture-plan-dinners', updated_at: at('13:10'), created_at: at('13:02') },
];
export const workingSteps: WorkingStepRow[] = [
  ...Array.from({ length: 4 }, () => ({ plan_id: 'fixture-plan-dinners', status: 'completed' })),
  ...Array.from({ length: 3 }, () => ({ plan_id: 'fixture-plan-dinners', status: 'pending' })),
];

const completed: CompletedItem[] = [
  { key: 'run:fixture-run-lunch', kind: 'run', title: 'Added 9 items to the shopping list for Grandma’s lunch', detail: '5 of 5 steps completed.',
    href: '/dashboard/grocery', at: at('10:15'), partial: false, sources: [{ tool: 'groceries.addItems', domain: 'groceries' }],
    reason: 'Grandma’s lunch is today and the list had none of the recipe’s ingredients.' },
  { key: 'activity:fixture-act-practice', kind: 'activity', title: 'Moved Sam’s practice to Thursday at 6 PM', detail: 'Coach Patel wrote that the field is closed Wednesday.',
    href: '/dashboard/calendar', at: at('08:20'), partial: false, sources: [{ tool: 'calendar', domain: 'calendar' }], reason: null },
];

export function homeData({ engine = 'family' as BubalyEngine } = {}): BubalyHomeData {
  const next: HomeNext = { title: 'Leo’s piano recital', at: at('17:30'), allDay: false, href: '/dashboard/calendar' };
  const summary = summarizeNeeds(needItems);
  const top = topNeeds(needItems, 5);
  const working = workingRunsFrom(workingRows, workingSteps);
  return {
    familyId: 'fixture-family',
    memberFirstName: 'Maya',
    role: 'parent',
    manager: true,
    kid: false,
    phase: 'midday',
    greeting: roleGreeting('parent', 'Maya', 'midday', t),
    engine,
    statusLine: buildStatusLine({ needsTotal: summary.total, needsUnavailable: false, next, overdue: 1, manager: true }, t, fmtTime),
    suggestions: buildSuggestions({
      kid: false, manager: true, phase: 'midday', needsTotal: summary.total, next,
      overdueTask: { title: 'Return the library books' }, dinnerPlanned: false,
    }, t, fmtTime),
    next,
    needs: {
      items: top.shown,
      more: top.more,
      headline: needsHeadline(summary),
      total: summary.total,
      unavailable: false,
      approvals: { [approval.id]: approval },
      moneyApprovalKinds: { 'pa-ball': 'spend_request' },
      recommendationBodies: {},
    },
    today: { schedule, tasks, scheduleUnavailable: false, dueUnavailable: false, insightsUnavailable: false },
    working,
    completed: { items: completed, error: null },
    members,
    counts: { needs: summary.total, today: schedule.length + tasks.length, working: working.length, done: completed.length },
  };
}

/** What the home's client sections read again in the browser (Working on refreshes itself). */
export function homeApi(): Record<string, FixtureHandler> {
  return {
    ...supabaseTable('family_automation_runs', workingRows),
    ...supabaseTable('ai_plan_steps', workingSteps),
  };
}
