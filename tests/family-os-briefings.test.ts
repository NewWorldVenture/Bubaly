// Spec §14, "Daily family intelligence": per-recipient briefings from stored
// rows (lib/family-os/briefings).
//
// What is pinned here, in the order the spec says it:
//   - "Only include information the recipient is allowed to see": an audience
//     matrix over every role, with the rules held EQUAL to the code they cite
//     (`isManager`, `suggestionVisibleTo`), so the copy cannot drift.
//   - "Briefings must be generated from verified stored data. Never invent
//     calendar events or task statuses": every item of every kind names an
//     input row; an empty input is an honest empty briefing; an unsourced or
//     unknown-status record is dropped, not repaired.
//   - Conflict warnings come from the stored events only.
//   - The weekly plan groups by the family's day across a DST change.
//   - The spec's own example, rendered word for word in America/New_York.
import { describe, expect, it } from 'vitest';
import {
  acceptRewrite, addDays, audienceAdmits, briefingSources, canDecideApproval, canSeeDeadline, canSeeEvent,
  canSeeReminder, canSeeTask, clockTimesIn, composeBriefing, dayKeyAt, FAMILY_BRIEFING_KINDS, isManagerRole,
  numbersIn, renderBriefing, renderWithRewrite,
  type BriefingMember, type BriefingRecipient, type ComposeInput, type FamilyBriefing, type FamilyBriefingKind,
  type RecordAudience, type StoredFacts,
} from '@/lib/family-os/briefings';
import { isManager, ROLE_ORDER } from '@/lib/constants/roles';
import { suggestionVisibleTo } from '@/lib/autopilot/audience';
import { dayKeyIn } from '@/lib/time/zoned';

const TZ = 'America/New_York';
const FAMILY = 'fam-smith';
// Friday 18 December 2026, 7:00 AM in New York.
const NOW = new Date('2026-12-18T12:00:00Z');

const SARAH: BriefingRecipient = { memberId: 'm-sarah', role: 'parent' };
const MIKE: BriefingRecipient = { memberId: 'm-mike', role: 'adult' };
const JOHN: BriefingRecipient = { memberId: 'm-john', role: 'teen' };
const EMMA: BriefingRecipient = { memberId: 'm-emma', role: 'child' };
const LILY: BriefingRecipient = { memberId: 'm-lily', role: 'child' };
const GINA: BriefingRecipient = { memberId: 'm-gina', role: 'guest' };
const CARA: BriefingRecipient = { memberId: 'm-cara', role: 'caregiver' };
const EVERYONE = [SARAH, MIKE, JOHN, EMMA, LILY, GINA, CARA];

const MEMBERS: BriefingMember[] = [
  { id: 'm-sarah', name: 'Sarah', role: 'parent' },
  { id: 'm-mike', name: 'Mike', role: 'adult' },
  { id: 'm-john', name: 'John', role: 'teen' },
  { id: 'm-emma', name: 'Emma', role: 'child' },
  { id: 'm-lily', name: 'Lily', role: 'child' },
  { id: 'm-gina', name: 'Gina', role: 'guest' },
  { id: 'm-cara', name: 'Cara', role: 'caregiver' },
];

const who = (rs: BriefingRecipient[]) => rs.map((r) => r.memberId).sort();
const visibleTo = (rule: (r: BriefingRecipient) => { visible: boolean }) => who(EVERYONE.filter((r) => rule(r).visible));

/** A family's Friday, as the tables would hold it. */
function fixture(): StoredFacts {
  return {
    events: [
      { sourceTable: 'calendar_events', sourceId: 'ev-dropoff', familyId: FAMILY, title: 'School drop-off', startsAt: '2026-12-18T13:00:00Z', endsAt: '2026-12-18T13:30:00Z', memberIds: ['m-emma'], category: 'school' },
      { sourceTable: 'appointments', sourceId: 'ap-dentist', familyId: FAMILY, title: 'Dentist', startsAt: '2026-12-18T20:30:00Z', endsAt: '2026-12-18T21:30:00Z', memberIds: ['m-emma'] },
      { sourceTable: 'sports_events', sourceId: 'sp-basketball', familyId: FAMILY, title: 'Basketball', startsAt: '2026-12-18T21:00:00Z', endsAt: '2026-12-18T22:30:00Z', memberIds: ['m-john'] },
      { sourceTable: 'calendar_events', sourceId: 'ev-private', familyId: FAMILY, title: 'Therapy', startsAt: '2026-12-18T21:00:00Z', endsAt: '2026-12-18T22:00:00Z', memberIds: ['m-mike'], ownerId: 'm-mike', isPrivate: true },
      { sourceTable: 'calendar_events', sourceId: 'ev-dinner', familyId: FAMILY, title: 'Family dinner', startsAt: '2026-12-19T23:00:00Z', endsAt: '2026-12-20T00:30:00Z', memberIds: [] },
    ],
    tasks: [
      { sourceTable: 'chore_assignments', sourceId: 'ch-lawn', familyId: FAMILY, title: 'Rake the lawn', status: 'todo', assigneeIds: ['m-john'], dueAt: '2026-12-17T22:00:00Z' },
      { sourceTable: 'chore_assignments', sourceId: 'ch-room', familyId: FAMILY, title: 'Tidy room', status: 'in_progress', assigneeIds: ['m-emma'], dueAt: '2026-12-18T23:00:00Z' },
      { sourceTable: 'chore_assignments', sourceId: 'ch-dishes', familyId: FAMILY, title: 'Dishes', status: 'submitted', assigneeIds: ['m-emma'], dueAt: '2026-12-18T01:00:00Z' },
      { sourceTable: 'chore_assignments', sourceId: 'ch-bins', familyId: FAMILY, title: 'Take out bins', status: 'rejected', assigneeIds: ['m-john'] },
      { sourceTable: 'chore_assignments', sourceId: 'ch-done', familyId: FAMILY, title: 'Feed the cat', status: 'done', assigneeIds: ['m-lily'], completedAt: '2026-12-18T14:00:00Z' },
    ],
    approvals: [
      { sourceTable: 'chore_assignments', sourceId: 'ap-dishes', familyId: FAMILY, title: 'Dishes (Emma)', status: 'pending', subject: 'task', memberIds: ['m-emma'] },
      { sourceTable: 'approval_requests', sourceId: 'ap-pickup', familyId: FAMILY, title: 'Add pickup to calendar', status: 'pending', subject: 'task', memberIds: ['m-john'] },
    ],
    reminders: [
      { sourceTable: 'reminders', sourceId: 'rm-form', familyId: FAMILY, title: 'Bring permission form', remindAt: '2026-12-18T14:00:00Z', memberIds: ['m-john'], important: true },
    ],
    deadlines: [
      { sourceTable: 'bills', sourceId: 'bill-water', familyId: FAMILY, title: 'Water bill $84', dueAt: '2026-12-19', memberIds: [] },
      { sourceTable: 'school_forms', sourceId: 'form-trip', familyId: FAMILY, title: 'Field trip form', dueAt: '2026-12-21', memberIds: ['m-emma'] },
    ],
  };
}

function compose(kind: FamilyBriefingKind, recipient: BriefingRecipient, over: Partial<ComposeInput> = {}): FamilyBriefing {
  return composeBriefing({
    kind, now: NOW, timeZone: TZ, familyId: FAMILY, familyName: 'Smith', recipient, members: MEMBERS, facts: fixture(), ...over,
  });
}

function inputRefs(facts: StoredFacts): Set<string> {
  const all = [...(facts.events ?? []), ...(facts.tasks ?? []), ...(facts.approvals ?? []), ...(facts.reminders ?? []), ...(facts.deadlines ?? [])];
  return new Set(all.map((r) => `${r.sourceTable}:${r.sourceId}`));
}

describe('audience: only what the recipient is allowed to see', () => {
  const f = fixture();
  const ev = (id: string) => f.events!.find((e) => e.sourceId === id)!;

  it('a private event is its owner\'s alone — not a parent\'s window either (0364/0416)', () => {
    expect(visibleTo((r) => canSeeEvent(r, ev('ev-private')))).toEqual(['m-mike']);
    // A private row with no owner is nobody's.
    expect(visibleTo((r) => canSeeEvent(r, { ...ev('ev-private'), ownerId: null }))).toEqual([]);
  });

  it('a child\'s health appointment reaches the managers and the child, not a sibling, a teen, a guest or a carer', () => {
    expect(visibleTo((r) => canSeeEvent(r, ev('ap-dentist')))).toEqual(['m-emma', 'm-mike', 'm-sarah']);
    // A calendar row whose category is an appointment is health too.
    const asCategory = { ...ev('ap-dentist'), sourceTable: 'calendar_events', category: 'appointment' };
    expect(visibleTo((r) => canSeeEvent(r, asCategory))).toEqual(['m-emma', 'm-mike', 'm-sarah']);
  });

  it('an explicit guardian grant opens a child\'s health item to that carer, and to nobody else', () => {
    const carer = { ...CARA, guardianOf: ['m-emma'] };
    expect(canSeeEvent(carer, ev('ap-dentist')).visible).toBe(true);
    expect(canSeeEvent(CARA, ev('ap-dentist')).visible).toBe(false);
    // A grant never reaches a guest or a child, and never a private row.
    expect(canSeeEvent({ ...GINA, guardianOf: ['m-emma'] }, ev('ap-dentist')).visible).toBe(false);
    expect(canSeeEvent({ ...LILY, guardianOf: ['m-emma'] }, ev('ap-dentist')).visible).toBe(false);
    expect(canSeeEvent({ ...carer, guardianOf: ['m-mike'] }, ev('ev-private')).visible).toBe(false);
  });

  it('a bill is the managers\' — a child, a teen, a guest and a carer are not told of it', () => {
    const bill = f.deadlines!.find((d) => d.sourceId === 'bill-water')!;
    expect(visibleTo((r) => canSeeDeadline(r, bill))).toEqual(['m-mike', 'm-sarah']);
  });

  it('a family event is everyone\'s; a sports event is not a guest\'s (activities are hiddenFromGuests)', () => {
    expect(visibleTo((r) => canSeeEvent(r, ev('ev-dinner')))).toEqual(who(EVERYONE));
    expect(visibleTo((r) => canSeeEvent(r, ev('sp-basketball')))).toEqual(['m-cara', 'm-john', 'm-mike', 'm-sarah']);
    // A child sees their own and the family's; a sibling's school run is neither.
    expect(canSeeEvent(EMMA, ev('ev-dropoff')).visible).toBe(true);
    expect(canSeeEvent(LILY, ev('ev-dropoff')).visible).toBe(false);
    expect(canSeeEvent(JOHN, ev('ev-dropoff')).visible).toBe(true);
  });

  it('another person\'s chore is not a non-manager\'s to be briefed on', () => {
    const lawn = f.tasks!.find((t) => t.sourceId === 'ch-lawn')!;
    expect(visibleTo((r) => canSeeTask(r, lawn))).toEqual(['m-john', 'm-mike', 'm-sarah']);
    const shared = { ...lawn, sourceId: 'ch-shared', assigneeIds: [] as string[] };
    expect(visibleTo((r) => canSeeTask(r, shared))).toEqual(who(EVERYONE));
  });

  it('an approval is shown only to someone who can decide it', () => {
    const a = f.approvals![0];
    expect(visibleTo((r) => canDecideApproval(r, a, NOW))).toEqual(['m-mike', 'm-sarah']);
    expect(visibleTo((r) => canDecideApproval(r, { ...a, deciders: 'parents' }, NOW))).toEqual(['m-sarah']);
    expect(visibleTo((r) => canDecideApproval(r, { ...a, votedMemberIds: ['m-sarah'] }, NOW))).toEqual(['m-mike']);
    expect(visibleTo((r) => canDecideApproval(r, { ...a, expiresAt: '2026-12-18T11:00:00Z' }, NOW))).toEqual([]);
  });

  it('a card reminder follows the card\'s audience, then the person rules', () => {
    const base = f.reminders![0];
    const family = { ...base, memberIds: [] as string[], important: false };
    expect(visibleTo((r) => canSeeReminder(r, { ...family, audience: 'not-guests' }))).toEqual(who(EVERYONE.filter((r) => r.role !== 'guest')));
    const policy = { ...base, memberIds: ['m-emma'], audience: 'policy-readers' as const };
    expect(visibleTo((r) => canSeeReminder(r, policy))).toEqual(['m-emma', 'm-mike', 'm-sarah']);
    expect(visibleTo((r) => canSeeReminder(r, base))).toEqual(['m-john', 'm-mike', 'm-sarah']);
  });

  it('the manager rule IS isManager (lib/constants/roles.ts)', () => {
    for (const role of [...ROLE_ORDER, 'system', 'unknown', null, undefined]) {
      expect(isManagerRole(role as string)).toBe(isManager(role as string));
    }
  });

  it('the audience rule IS suggestionVisibleTo (lib/autopilot/audience.ts)', () => {
    const rows: { audience: RecordAudience; row: { kind?: string; source_kind?: string; member_id?: string | null } }[] = [
      { audience: 'everyone', row: { kind: 'chores' } },
      { audience: 'not-guests', row: { kind: 'finance' } },
      { audience: 'policy-readers', row: { kind: 'insurance', member_id: 'm-emma' } },
      { audience: 'policy-readers', row: { kind: 'insurance', member_id: null } },
    ];
    for (const { audience, row } of rows) {
      for (const r of EVERYONE) {
        expect(audienceAdmits(audience, row.member_id ? [row.member_id] : [], r))
          .toBe(suggestionVisibleTo(row, { role: r.role, memberId: r.memberId }));
      }
    }
  });

  it('what is withheld is counted for audit and never rendered', () => {
    const b = compose('deadline_alerts', EMMA, { deadlineHorizonDays: 7 });
    expect(b.withheld.finance).toBe(1);
    const text = renderBriefing(b);
    expect(text).not.toContain('Water');
    expect(text).not.toContain('84');
    expect(text).toContain('Field trip form');
    // A sibling's health appointment is not in Lily's morning, not even as a count.
    const lily = compose('morning', LILY);
    expect(lily.withheld.health).toBe(1);
    expect(renderBriefing(lily)).not.toMatch(/appointment|Dentist|Emma/);
  });
});

describe('compose: every item comes from a stored row', () => {
  it.each(FAMILY_BRIEFING_KINDS)('%s — every item and every related row is an input row', (kind) => {
    const refs = inputRefs(fixture());
    for (const r of EVERYONE) {
      const b = compose(kind, r, { deadlineHorizonDays: 7 });
      for (const s of b.sections) for (const item of s.items) {
        expect(refs.has(`${item.sourceTable}:${item.sourceId}`)).toBe(true);
        for (const rel of item.related ?? []) expect(refs.has(`${rel.sourceTable}:${rel.sourceId}`)).toBe(true);
      }
      for (const src of briefingSources(b)) expect(refs.has(`${src.sourceTable}:${src.sourceId}`)).toBe(true);
    }
  });

  it.each(FAMILY_BRIEFING_KINDS)('%s — empty input is a quiet briefing, with no items and no offer', (kind) => {
    const b = compose(kind, SARAH, { facts: {} });
    expect(b.isQuiet).toBe(true);
    expect(b.needsAttention).toBe(false);
    expect(b.sections.flatMap((s) => s.items)).toEqual([]);
    const text = renderBriefing(b);
    expect(text).not.toContain('Would you like me');
    expect(clockTimesIn(text).size).toBe(0);
  });

  it('a record without a source, with an unknown status, a bad time or another family is dropped, not repaired', () => {
    const b = compose('task_followups', SARAH, {
      facts: {
        tasks: [
          { sourceTable: 'chore_assignments', sourceId: '', title: 'No id', status: 'todo', assigneeIds: [], dueAt: '2026-12-17T10:00:00Z' },
          { sourceTable: 'chore_assignments', sourceId: 't-status', title: 'Made-up status', status: 'completed' as never, assigneeIds: [], dueAt: '2026-12-17T10:00:00Z' },
          { sourceTable: 'chore_assignments', sourceId: 't-time', title: 'Bad time', status: 'todo', assigneeIds: [], dueAt: 'yesterday' },
          { sourceTable: 'chore_assignments', sourceId: 't-other', familyId: 'fam-other', title: 'Neighbour\'s', status: 'todo', assigneeIds: [], dueAt: '2026-12-17T10:00:00Z' },
          { sourceTable: 'chore_assignments', sourceId: 't-real', familyId: FAMILY, title: 'Real one', status: 'todo', assigneeIds: [], dueAt: '2026-12-17T10:00:00Z' },
        ],
      },
    });
    expect(b.rejected).toEqual({ unsourced: 1, invalid: 2, otherFamily: 1, closed: 0 });
    expect(b.sections.flatMap((s) => s.items).map((i) => i.sourceId)).toEqual(['t-real']);
  });

  it('a task\'s status is the stored one, word for word', () => {
    const b = compose('task_followups', SARAH);
    const byId = Object.fromEntries(b.sections.flatMap((s) => s.items).map((i) => [i.sourceId, i.status]));
    expect(byId).toEqual({ 'ch-lawn': 'todo', 'ch-room': 'in_progress', 'ch-dishes': 'submitted', 'ch-bins': 'rejected' });
    expect(b.sections.find((s) => s.key === 'tasks_review')!.items.map((i) => i.sourceId)).toEqual(['ch-dishes']);
    expect(b.sections.find((s) => s.key === 'tasks_redo')!.items.map((i) => i.sourceId)).toEqual(['ch-bins']);
    expect(b.counts.overdue).toBe(1);
  });

  it('morning: today\'s events, health callouts, reminders, approvals — counts from the rows', () => {
    const b = compose('morning', SARAH);
    expect(b.counts.events).toBe(3); // drop-off, dentist, basketball — Mike's private row is not Sarah's
    expect(b.counts.appointments).toBe(1);
    expect(b.counts.importantReminders).toBe(1);
    expect(b.counts.approvals).toBe(2);
    expect(b.counts.overdueTasks).toBe(1);
    expect(b.needsAttention).toBe(true);
  });

  it('evening: "finished today" needs a stored completion today; tomorrow is the family\'s tomorrow', () => {
    const b = compose('evening', SARAH);
    expect(b.sections.find((s) => s.key === 'tasks_done')!.items.map((i) => i.sourceId)).toEqual(['ch-done']);
    expect(b.sections.find((s) => s.key === 'tomorrow')!.items.map((i) => i.sourceId)).toEqual(['ev-dinner']);
    const noStamp = compose('evening', SARAH, { facts: { tasks: [{ sourceTable: 'chore_assignments', sourceId: 'x', title: 'Done sometime', status: 'done', assigneeIds: [] }] } });
    expect(noStamp.counts.tasksDone).toBe(0);
  });

  it('deadline alerts: overdue and inside the horizon, nothing past it', () => {
    const three = compose('deadline_alerts', SARAH);
    expect(three.sections[0].items.map((i) => i.sourceId).sort()).toEqual(['bill-water', 'ch-lawn', 'ch-room', 'form-trip']);
    const one = compose('deadline_alerts', SARAH, { deadlineHorizonDays: 1 });
    expect(one.sections[0].items.map((i) => i.sourceId).sort()).toEqual(['bill-water', 'ch-lawn', 'ch-room']);
    expect(one.sections[0].items.find((i) => i.sourceId === 'ch-lawn')!.overdue).toBe(true);
  });
});

describe('conflict warnings use the stored events only', () => {
  it('two overlapping events make one conflict that names both rows; the hidden private row makes none for others', () => {
    const sarah = compose('conflict_warnings', SARAH);
    const pairs = sarah.sections[0].items.map((c) => [c.sourceId, ...(c.related ?? []).map((r) => r.sourceId)].sort());
    // Dentist 3:30–4:30 and basketball 4:00–5:30 overlap; Mike's private row is not Sarah's to clash with.
    expect(pairs).toEqual([['ap-dentist', 'sp-basketball']]);
    const c = sarah.sections[0].items[0];
    expect(c.overlapStart).toBe('2026-12-18T21:00:00.000Z');
    expect(c.overlapEnd).toBe('2026-12-18T21:30:00.000Z');
    expect(c.sharedMemberIds).toEqual([]);
    // Mike sees his own private row and its clash.
    const mike = compose('conflict_warnings', MIKE);
    expect(mike.sections[0].items.length).toBe(3);
    // Lily sees neither of Emma's rows nor John's: no conflict at all.
    expect(compose('conflict_warnings', LILY).sections[0].items).toEqual([]);
  });

  it('all-day rows, free annotations and events with no end never clash; nothing is assumed', () => {
    const b = compose('conflict_warnings', SARAH, {
      facts: {
        events: [
          { sourceTable: 'calendar_events', sourceId: 'a', title: 'Holiday', startsAt: '2026-12-18T05:00:00Z', allDay: true, date: '2026-12-18', memberIds: [] },
          { sourceTable: 'calendar_events', sourceId: 'b', title: 'Free hold', startsAt: '2026-12-18T15:00:00Z', endsAt: '2026-12-18T17:00:00Z', memberIds: [], transparency: 'transparent' },
          { sourceTable: 'calendar_events', sourceId: 'c', title: 'Call', startsAt: '2026-12-18T15:30:00Z', memberIds: [] },
          { sourceTable: 'calendar_events', sourceId: 'd', title: 'Meeting', startsAt: '2026-12-18T15:00:00Z', endsAt: '2026-12-18T16:00:00Z', memberIds: ['m-sarah'] },
          { sourceTable: 'calendar_events', sourceId: 'e', title: 'Pickup', startsAt: '2026-12-18T15:45:00Z', endsAt: '2026-12-18T16:15:00Z', memberIds: ['m-sarah'] },
        ],
      },
    });
    expect(b.sections[0].items.map((c) => [c.sourceId, c.related![0].sourceId])).toEqual([['d', 'e']]);
    expect(b.sections[0].items[0].sharedMemberIds).toEqual(['m-sarah']);
    expect(renderBriefing(b)).toContain('Meeting and Pickup overlap on Friday, December 18 from 10:45 AM to 11:00 AM. Sarah is in both.');
  });
});

describe('weekly plan groups by the family\'s day', () => {
  // Fall back in New York: Sunday 1 November 2026, 2:00 AM EDT → 1:00 AM EST.
  const now = new Date('2026-10-30T16:00:00Z'); // Friday, noon EDT
  const events: StoredFacts['events'] = [
    { sourceTable: 'calendar_events', sourceId: 'sat-late', title: 'Movie', startsAt: '2026-11-01T03:30:00Z', endsAt: '2026-11-01T04:00:00Z', memberIds: [] }, // Sat 11:30 PM to midnight EDT
    { sourceTable: 'calendar_events', sourceId: 'sun-edt', title: 'Feed baby', startsAt: '2026-11-01T05:30:00Z', endsAt: '2026-11-01T05:45:00Z', memberIds: [] }, // Sun 1:30 AM EDT
    { sourceTable: 'calendar_events', sourceId: 'sun-est', title: 'Feed baby again', startsAt: '2026-11-01T06:30:00Z', endsAt: '2026-11-01T06:45:00Z', memberIds: [] }, // Sun 1:30 AM EST
    { sourceTable: 'calendar_events', sourceId: 'sun-late', title: 'Pack bags', startsAt: '2026-11-02T04:30:00Z', endsAt: '2026-11-02T04:50:00Z', memberIds: [] }, // Sun 11:30 PM EST
    { sourceTable: 'calendar_events', sourceId: 'thu', title: 'Swim', startsAt: '2026-11-05T12:00:00Z', endsAt: '2026-11-05T13:00:00Z', memberIds: [] }, // Thu 7 AM EST
    { sourceTable: 'calendar_events', sourceId: 'next-fri', title: 'Too late', startsAt: '2026-11-06T05:30:00Z', endsAt: '2026-11-06T06:00:00Z', memberIds: [] }, // Fri 12:30 AM EST
  ];
  const b = composeBriefing({ kind: 'weekly_plan', now, timeZone: TZ, familyName: 'Smith', recipient: SARAH, members: MEMBERS, facts: { events } });
  const days = b.sections.filter((s) => s.key.startsWith('day:'));

  it('has seven consecutive family days, whatever the clocks do', () => {
    expect(days.map((d) => d.dayKey)).toEqual(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']);
  });

  it('puts each event on its family-local day across the DST change', () => {
    const on = (day: string) => days.find((d) => d.dayKey === day)!.items.map((i) => i.sourceId);
    expect(on('2026-10-31')).toEqual(['sat-late']);
    expect(on('2026-11-01')).toEqual(['sun-edt', 'sun-est', 'sun-late']);
    expect(on('2026-11-02')).toEqual([]);
    expect(on('2026-11-05')).toEqual(['thu']);
    expect(b.counts.events).toBe(5);
  });

  it('reads the times in the family\'s zone', () => {
    const text = renderBriefing(b);
    expect(text).toContain('Sunday, November 1: Feed baby at 1:30 AM; Feed baby again at 1:30 AM; Pack bags at 11:30 PM.');
    expect(text).toContain('Saturday, October 31: Movie at 11:30 PM.');
    expect(text).not.toContain('Too late');
  });

  it('its day keys agree with lib/time/zoned dayKeyIn', () => {
    for (const e of events) {
      const at = new Date(e.startsAt);
      for (const tz of [TZ, 'Europe/London', 'Australia/Lord_Howe', 'Asia/Kolkata', 'UTC']) expect(dayKeyAt(at, tz)).toBe(dayKeyIn(at, tz));
    }
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
  });
});

describe('render: the spec\'s voice', () => {
  const spec: StoredFacts = {
    events: [
      { sourceTable: 'calendar_events', sourceId: 'e1', title: 'School assembly', startsAt: '2026-12-18T14:00:00Z', endsAt: '2026-12-18T15:00:00Z', memberIds: ['m-emma'] },
      { sourceTable: 'appointments', sourceId: 'e2', title: 'Pediatrician', startsAt: '2026-12-18T20:30:00Z', endsAt: '2026-12-18T21:00:00Z', memberIds: ['m-emma'] },
      { sourceTable: 'calendar_events', sourceId: 'e3', title: 'Piano lesson', startsAt: '2026-12-18T23:00:00Z', endsAt: '2026-12-18T23:45:00Z', memberIds: ['m-john'] },
    ],
    reminders: [{ sourceTable: 'reminders', sourceId: 'r1', title: 'Renew bus pass', remindAt: '2026-12-18T13:00:00Z', memberIds: ['m-john'], important: true }],
    approvals: [
      { sourceTable: 'chore_assignments', sourceId: 'a1', title: 'Laundry', status: 'pending', subject: 'task', memberIds: ['m-emma'] },
      { sourceTable: 'chore_assignments', sourceId: 'a2', title: 'Mow lawn', status: 'pending', subject: 'task', memberIds: ['m-john'] },
    ],
  };

  it('renders the spec\'s example word for word, in America/New_York', () => {
    const b = compose('morning', SARAH, { facts: spec });
    expect(renderBriefing(b)).toBe(
      'Good morning, Smith family. You have three scheduled activities today. Emma has an appointment at 3:30 PM. '
      + 'John has an important reminder. You also have two family tasks awaiting approval. '
      + 'Would you like me to help coordinate anything?',
    );
  });

  it('greets one person by name, says "you" for their own items, and counts in the singular', () => {
    const b = compose('morning', EMMA, { facts: spec });
    expect(renderBriefing(b)).toBe('Good morning, Emma. You have two scheduled activities today. You have an appointment at 3:30 PM.');
    const one = compose('morning', SARAH, { facts: { events: [spec.events![0]], approvals: [spec.approvals![0]] }, addressee: 'person' });
    expect(renderBriefing(one)).toBe('Good morning, Sarah. You have one scheduled activity today. You also have one family task awaiting approval. Would you like me to help coordinate anything?');
  });

  it('a quiet day is said to be quiet, with no offer', () => {
    expect(renderBriefing(compose('morning', SARAH, { facts: {} })))
      .toBe('Good morning, Smith family. There is nothing on your calendar today, and nothing is waiting on you.');
  });

  it('times follow the family\'s zone, not the host\'s', () => {
    // 9 AM on the 18th in Tokyo: the assembly (14:00Z) is 11 PM tonight there;
    // the pediatrician (20:30Z) and the lesson are tomorrow morning, Tokyo time.
    const tokyo = compose('morning', SARAH, { facts: spec, timeZone: 'Asia/Tokyo', now: new Date('2026-12-18T00:00:00Z') });
    expect(tokyo.asOfDate).toBe('2026-12-18');
    expect(renderBriefing(tokyo)).toBe(
      'Good morning, Smith family. You have one scheduled activity today. John has an important reminder. '
      + 'You also have two family tasks awaiting approval. Would you like me to help coordinate anything?',
    );
  });

  it('a model rewrite is used only when it states no time or number the briefing does not', async () => {
    const b = compose('morning', SARAH, { facts: spec });
    const det = renderBriefing(b);
    expect(acceptRewrite('Morning, Smiths! 3 things today, including Emma\'s 3:30 PM appointment. Two tasks need your OK.', det).used).toBe('rewrite');
    expect(acceptRewrite('Morning! Emma has an appointment at 4:00 PM.', det)).toMatchObject({ used: 'deterministic', reason: 'unverified_time' });
    expect(acceptRewrite('Morning! You have four things today.', det)).toMatchObject({ used: 'deterministic', reason: 'unverified_number' });
    expect(acceptRewrite('', det).used).toBe('deterministic');
    let seen: FamilyBriefing | null = null;
    const ok = await renderWithRewrite(b, async (structured) => { seen = structured; structured.sections.length = 0; return 'Morning, Smiths. Three activities today.'; });
    expect(ok.used).toBe('rewrite');
    expect(seen).not.toBeNull();
    expect(b.sections.length).toBeGreaterThan(0); // the rewriter's copy, not the briefing
    expect((await renderWithRewrite(b, async () => { throw new Error('provider down'); })).text).toBe(det);
    expect(numbersIn('three on December 18')).toEqual(new Set([3, 18]));
  });
});
