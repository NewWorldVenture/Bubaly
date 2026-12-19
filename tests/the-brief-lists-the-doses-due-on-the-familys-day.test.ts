import { describe, expect, it } from 'vitest';
import { formatTimeOfDay, medicationsDueOn, weekdayOf, type MedicationScheduleRow } from '@/lib/briefing/sources';

/**
 * The Daily Brief's medication lines come from these pure mappers
 * (`app/api/ai/briefing/route.ts`). The module's header says a test pins
 * them; none did. A dose listed on the wrong day, after its course ended, or
 * for a stopped medication is a wrong instruction about someone's medicine,
 * so each rule is held here.
 */

function row(over: Partial<MedicationScheduleRow> & { med?: Partial<NonNullable<MedicationScheduleRow['medications']>> | null } = {}): MedicationScheduleRow {
  const { med, ...rest } = over;
  return {
    time_of_day: '08:00',
    days_of_week: null,
    ends_on: null,
    medications: med === null ? null : { name: 'Amoxicillin', member_id: 'kid-1', is_active: true, ...med },
    ...rest,
  };
}

// 2026-12-19 is a Saturday; 2026-12-20 a Sunday.
const SATURDAY = { today: '2026-12-19', todayDow: 6 } as const;

describe('weekdayOf reads the day the key names', () => {
  it('gives 0 for Sunday through 6 for Saturday, matching days_of_week', () => {
    expect(weekdayOf('2026-12-19')).toBe(6);
    expect(weekdayOf('2026-12-20')).toBe(0);
    expect(weekdayOf('2026-12-21')).toBe(1);
  });

  it('reads the key itself, not a clock, across a year end and a leap day', () => {
    // The key is already the family's day (the route resolves it in the
    // family's zone); the weekday is the key's own, whatever zone the server runs in.
    expect(weekdayOf('2027-01-01')).toBe(5);
    expect(weekdayOf('2028-02-29')).toBe(2);
  });
});

describe('formatTimeOfDay reads a schedule time the way a person says it', () => {
  it('morning, noon, afternoon and midnight', () => {
    expect(formatTimeOfDay('08:30')).toBe('8:30 AM');
    expect(formatTimeOfDay('12:00')).toBe('12:00 PM');
    expect(formatTimeOfDay('13:05')).toBe('1:05 PM');
    expect(formatTimeOfDay('00:15')).toBe('12:15 AM');
  });

  it('a Postgres time with seconds keeps hours and minutes', () => {
    expect(formatTimeOfDay('21:45:00')).toBe('9:45 PM');
  });

  it('an hour with no minutes reads as on the hour', () => {
    expect(formatTimeOfDay('9')).toBe('9:00 AM');
  });

  it('no time, or one that is not a time, stays empty rather than "NaN"', () => {
    expect(formatTimeOfDay(null)).toBeNull();
    expect(formatTimeOfDay('')).toBeNull();
    expect(formatTimeOfDay('soon')).toBeNull();
  });
});

describe("medicationsDueOn lists only the doses due on the family's day", () => {
  it('a schedule with no weekdays set is due every day', () => {
    expect(medicationsDueOn([row()], SATURDAY)).toHaveLength(1);
    expect(medicationsDueOn([row()], { today: '2026-12-20', todayDow: 0 })).toHaveLength(1);
  });

  it('a schedule that names weekdays is due only on those', () => {
    const weekdays = row({ days_of_week: [1, 2, 3, 4, 5] });
    expect(medicationsDueOn([weekdays], SATURDAY)).toEqual([]);
    expect(medicationsDueOn([weekdays], { today: '2026-12-21', todayDow: 1 })).toHaveLength(1);
  });

  it('an empty weekday list is due on no day', () => {
    expect(medicationsDueOn([row({ days_of_week: [] })], SATURDAY)).toEqual([]);
  });

  it('a course that ended before today is not listed', () => {
    expect(medicationsDueOn([row({ ends_on: '2026-12-18' })], SATURDAY)).toEqual([]);
  });

  it('a course that ends today still has its last dose today', () => {
    expect(medicationsDueOn([row({ ends_on: '2026-12-19' })], SATURDAY)).toHaveLength(1);
    expect(medicationsDueOn([row({ ends_on: '2027-01-05' })], SATURDAY)).toHaveLength(1);
  });

  it('a stopped medication is not listed even while its schedule is', () => {
    expect(medicationsDueOn([row({ med: { is_active: false } })], SATURDAY)).toEqual([]);
  });

  it('names the medication, the member and the time', () => {
    const names: Record<string, string> = { 'kid-1': 'Maya' };
    const due = medicationsDueOn([row({ time_of_day: '19:30' })], { ...SATURDAY, memberName: (id) => names[id] });
    expect(due).toEqual([{ name: 'Amoxicillin', member: 'Maya', timeOfDay: '7:30 PM' }]);
  });

  it('a medication for no one in particular, or a member it cannot name, has no member', () => {
    const due = medicationsDueOn(
      [row({ med: { member_id: null } }), row({ med: { member_id: 'gone' } })],
      { ...SATURDAY, memberName: () => undefined },
    );
    expect(due.map((d) => d.member)).toEqual([null, null]);
    expect(medicationsDueOn([row()], SATURDAY)[0].member).toBeNull();
  });

  it('keeps the order the schedules were read in and drops only what is not due', () => {
    const rows = [
      row({ med: { name: 'Morning vitamin' }, time_of_day: '07:00' }),
      row({ med: { name: 'Weekday inhaler' }, days_of_week: [1, 2, 3, 4, 5] }),
      row({ med: { name: 'Evening drops' }, time_of_day: '20:00' }),
    ];
    expect(medicationsDueOn(rows, SATURDAY).map((d) => d.name)).toEqual(['Morning vitamin', 'Evening drops']);
  });

  it('no schedules read gives no doses', () => {
    expect(medicationsDueOn([], SATURDAY)).toEqual([]);
    expect(medicationsDueOn(null as unknown as MedicationScheduleRow[], SATURDAY)).toEqual([]);
  });

  it("weekdayOf and medicationsDueOn together list a Sunday-only dose on the family's Sunday", () => {
    const sundayOnly = row({ days_of_week: [0] });
    for (const today of ['2026-12-19', '2026-12-20', '2026-12-21']) {
      const due = medicationsDueOn([sundayOnly], { today, todayDow: weekdayOf(today) });
      expect(due.length, today).toBe(today === '2026-12-20' ? 1 : 0);
    }
  });
});
