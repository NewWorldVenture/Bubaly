// School tools: the events, homework and timetable a week plan has to
// respect. All read-only, all `education`. Member names are resolved through
// the shared roster resolver so "Ava's homework" and "member_id: …" land on
// the same rows.
import 'server-only';
import { z } from 'zod';
import { isManager } from '@/lib/constants/roles';
import { isOverdue } from '@/lib/homework/board';
import { findSchoolCalendars, gateSchoolCalendarLookup } from '@/lib/school/calendar-finder';
import { listClasses, listEventsBetween, listHomeworkDue } from '@/lib/services/school';
import { scopeNow } from '@/lib/services/scope';
import { fail, ok } from '@/lib/services/types';
import { resolveAssigneeId } from './family';
import { defineTool, describeWhen, plural, type ToolDefinition } from './types';

const memberInput = {
  member: z.string().nullish().describe('Family member name'),
  member_id: z.string().nullish(),
};

export const schoolTools: ToolDefinition[] = [
  defineTool({
    name: 'school.listEventsBetween',
    aliases: ['list_school_events', 'school_events_between'],
    description: 'School events (holidays, field trips, parent meetings, exams) in a window, soonest first. Defaults to the coming week.',
    domain: 'education',
    capability: 'view',
    risk: 'low',
    readOnly: true,
    input: z.object({ from: z.string().nullish().describe('ISO 8601'), to: z.string().nullish().describe('ISO 8601'), ...memberInput }),
    output: z.object({
      events: z.array(z.object({
        id: z.string(), title: z.string(), event_type: z.string().nullable(), school_name: z.string().nullable(),
        starts_at: z.string(), ends_at: z.string().nullable(), when: z.string(), member_id: z.string().nullable(),
      })),
    }),
    summarize: (_input, output) => (output.events.length === 0
      ? 'No school events in that window'
      : `${plural(output.events.length, 'school event')}, starting with ${output.events[0].title} ${output.events[0].when}`),
    execute: async (scope, input) => {
      const member = await resolveAssigneeId(scope, { assignee: input.member, assignee_id: input.member_id });
      if (!member.ok) return member;
      const res = await listEventsBetween(scope, { from: input.from ?? null, to: input.to ?? null, memberId: member.data });
      if (!res.ok) return res;
      const now = scopeNow(scope);
      return ok({
        events: res.data.map((e) => ({
          id: e.id, title: e.title, event_type: e.event_type, school_name: e.school_name, starts_at: e.starts_at, ends_at: e.ends_at,
          when: describeWhen(e.starts_at, scope.tz, now), member_id: e.member_id,
        })),
      });
    },
  }),

  defineTool({
    name: 'school.listHomeworkDue',
    aliases: ['list_homework', 'homework_due'],
    description: 'Homework still to do that is due in a window, soonest first. Defaults to the coming week, plus any open homework that is already overdue (marked overdue).',
    domain: 'education',
    capability: 'view',
    risk: 'low',
    readOnly: true,
    input: z.object({
      from: z.string().nullish().describe('ISO 8601'),
      to: z.string().nullish().describe('ISO 8601'),
      include_done: z.boolean().nullish(),
      ...memberInput,
    }),
    output: z.object({
      homework: z.array(z.object({
        id: z.string(), title: z.string(), subject: z.string().nullable(), due_at: z.string().nullable(), when: z.string(), status: z.string(), member_id: z.string().nullable(),
        overdue: z.boolean(),
      })),
    }),
    summarize: (_input, output) => {
      if (output.homework.length === 0) return 'No homework due in that window';
      const overdue = output.homework.filter((h) => h.overdue).length;
      return `${plural(output.homework.length, 'homework assignment')} due${overdue ? `, ${overdue} overdue` : ''}; first is ${output.homework[0].title} ${output.homework[0].when}`;
    },
    execute: async (scope, input) => {
      const member = await resolveAssigneeId(scope, { assignee: input.member, assignee_id: input.member_id });
      if (!member.ok) return member;
      // With no start, the question is "what still needs doing", and work that
      // is already late is the first answer. It used to fall before the default
      // window, and a child two assignments behind was told there was none.
      const res = await listHomeworkDue(scope, {
        from: input.from ?? null, to: input.to ?? null, memberId: member.data, includeDone: input.include_done ?? false,
        includeOverdue: !input.from,
      });
      if (!res.ok) return res;
      const now = scopeNow(scope);
      return ok({
        homework: res.data.map((h) => ({
          id: h.id, title: h.title, subject: h.subject, due_at: h.due_at, when: describeWhen(h.due_at, scope.tz, now), status: h.status, member_id: h.member_id,
          overdue: isOverdue(h, now),
        })),
      });
    },
  }),

  defineTool({
    name: 'school.listClasses',
    aliases: ['list_school_classes', 'school_timetable'],
    description: 'The school timetable, optionally for one child and one weekday, with A/B-week alternation already resolved.',
    domain: 'education',
    capability: 'view',
    risk: 'low',
    readOnly: true,
    // Names a child's teacher and room. A `sensitiveRead`: this TOOL is refused
    // to a teen, child, caregiver or guest requester. The `activities` context
    // slice still gives household members (not guests) each class's subject,
    // day and slot, without teacher or room; RLS shows the rows in the app.
    sensitiveRead: true,
    input: z.object({
      day_of_week: z.number().int().nullish().describe('0 = Sunday … 6 = Saturday'),
      for_date: z.string().nullish().describe('ISO 8601 date inside the week to resolve A/B classes for; defaults to now'),
      ...memberInput,
    }),
    output: z.object({
      classes: z.array(z.object({
        id: z.string(), subject: z.string(), teacher: z.string().nullable(), room: z.string().nullable(), time_slot: z.string().nullable(),
        day_of_week: z.number().int().nullable(), week_pattern: z.string(), member_id: z.string(),
      })),
    }),
    summarize: (_input, output) => (output.classes.length === 0 ? 'No classes on the timetable' : `${plural(output.classes.length, 'class', 'classes')} on the timetable`),
    execute: async (scope, input) => {
      const member = await resolveAssigneeId(scope, { assignee: input.member, assignee_id: input.member_id });
      if (!member.ok) return member;
      const res = await listClasses(scope, { memberId: member.data, dayOfWeek: input.day_of_week ?? null, forDate: input.for_date ?? null });
      if (!res.ok) return res;
      return ok({
        classes: res.data.map((c) => ({
          id: c.id, subject: c.subject, teacher: c.teacher, room: c.room, time_slot: c.time_slot, day_of_week: c.day_of_week, week_pattern: c.week_pattern, member_id: c.member_id,
        })),
      });
    },
  }),
  // The one school tool that reaches outside the family's own rows: it reads
  // the public page a parent named (and the calendar links on it) through the
  // shared public-fetch guard, and writes nothing. Subscribing stays the
  // parent's tap on the School page, where the found calendars are listed with
  // the child each one is for. Parents and adults only, per family rate limit —
  // the same gate the School page's own finder goes through.
  defineTool({
    name: 'school.findCalendars',
    aliases: ['find_school_calendars', 'school_calendar_finder'],
    description: "Find the calendars a school publishes, from the school's website address (or a calendar link) the parent gives. Reads that one page and the calendar links on it; returns each calendar's name and how many upcoming events it has. Does not subscribe: tell the parent to pick the ones they want under School > Add a school calendar. Never guess a school's address.",
    domain: 'education',
    capability: 'view',
    risk: 'low',
    readOnly: true,
    // Refused to a teen, child, caregiver or guest by the executor; the
    // execute below also refuses anyone who is not a parent or adult.
    sensitiveRead: true,
    input: z.object({ url: z.string().min(1).max(2048).describe("The school's website address or a calendar link, exactly as the parent gave it") }),
    output: z.object({
      status: z.enum(['found', 'none']),
      page_url: z.string().nullable(),
      calendars: z.array(z.object({
        url: z.string(), kind: z.enum(['ics', 'google', 'outlook']), name: z.string().nullable(), label: z.string().nullable(), upcoming: z.number().int().nullable(),
      })),
    }),
    summarize: (_input, output) => {
      if (output.status === 'none' || output.calendars.length === 0) {
        return "No calendar links on that page. The parent can paste the school's calendar link under School > Add a school calendar";
      }
      const names = output.calendars.map((c) => c.name ?? c.label ?? 'Unnamed calendar').slice(0, 3).join(', ');
      return `Found ${plural(output.calendars.length, 'school calendar')} (${names}); pick which to add under School > Add a school calendar`;
    },
    execute: async (scope, input) => {
      if (!isManager(scope.role)) return fail('Only a parent or adult can look up a school calendar', { code: 'denied' });
      // A lookup is counted against the person asking; a system run has no one to count.
      if (!scope.userId) return fail('Only a parent or adult can look up a school calendar', { code: 'denied' });
      const gate = await gateSchoolCalendarLookup(scope.db, scope.familyId, scope.userId, scope.role);
      if (gate === 'denied') return fail('Only a parent or adult can look up a school calendar', { code: 'denied' });
      if (gate === 'rate_limited') return fail('Too many school calendar lookups just now; try again in a few minutes', { code: 'rate_limited', retryable: true });
      const result = await findSchoolCalendars(input.url, { now: scopeNow(scope) });
      if (result.status === 'invalid_url') return fail("That isn't a public web address Bubaly can read", { code: 'invalid_input' });
      if (result.status === 'unreachable') return fail("The school's page could not be reached", { code: 'unavailable', retryable: true });
      if (result.status === 'none') return ok({ status: 'none' as const, page_url: result.pageUrl, calendars: [] });
      return ok({ status: 'found' as const, page_url: result.pageUrl, calendars: result.calendars });
    },
  }),
];
