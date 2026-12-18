// lib/snap/plan.ts — turn the words read off a photo into a short plan
// (pure, deterministic, unit-tested; no model call and no I/O).
//
// The vision model only READS the photo. Everything after that is decided
// here, by rules a parent could read: which kind of thing it is, who it is
// for, and which of Bubaly's own tools to call with which arguments. Because
// the text came from a photo of something anyone could have written, nothing
// in it can choose a tool, a recipient or an amount that the rules below did
// not already allow: it only fills in titles, dates and list items.

import { extractAmount, extractDates } from '@/lib/paperwork/triage';
import { SNAP_CATALOG, isSnapKind, type ParentReason, type SnapKind } from '@/lib/snap/catalog';

export type SnapMember = { id: string; name: string };

/** One thing Bubaly will do (gate 'auto') or ask a parent to OK (gate 'parent'). */
export type SnapStep = {
  tool: string;
  args: Record<string, unknown>;
  gate: 'auto' | 'parent';
  why?: ParentReason;
  /** One line a family member reads: "Add Book fair to Thu, Mar 5". */
  label: string;
};

export type SnapPlan = {
  kind: SnapKind;
  title: string;
  steps: SnapStep[];
  /** Set when there was nothing safe to do, e.g. a flyer with no date on it. */
  note?: string;
};

export type PlanInput = {
  text: string;
  /** The kind the vision model suggested, if any. Only a hint. */
  hint?: string | null;
  /** The family's today as YYYY-MM-DD, in the family's time zone. */
  today: string;
  members?: SnapMember[];
  /**
   * How an amount is written for the reader: the route passes the reader's
   * locale formatter (formatPaperworkAmount). Without one, the number and its
   * currency code, which no reader misreads.
   */
  money?: (amount: number) => string;
};

const MAX_EVENTS = 15;
const MAX_TODOS = 12;
const MAX_ITEMS = 40;
const MAX_TITLE = 120;

// ── Text helpers ─────────────────────────────────────────────────────────────

function lines(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 0);
}

function clip(s: string, n = MAX_TITLE): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

const LIST_MARK = /^(?:[-*•·▪◦□☐✓✔]|\[\s?[xX]?\s?\]|\d{1,2}[.)])\s*/;

function stripListMark(line: string): string {
  return line.replace(LIST_MARK, '').trim();
}

const PHONE_RX = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const EMAIL_RX = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/;
const URL_RX = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+\.(?:com|net|org|biz|us|io|co)\b/i;

/** Minutes after midnight for "7pm", "7:30 PM", "noon"; null when there is none. */
export function parseTime(text: string): number | null {
  if (/\bnoon\b/i.test(text)) return 12 * 60;
  const m = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)(?![a-z])/i);
  if (m) {
    let h = Number.parseInt(m[1], 10);
    const min = m[2] ? Number.parseInt(m[2], 10) : 0;
    if (h < 1 || h > 12 || min > 59) return null;
    const pm = m[3].toLowerCase().startsWith('p');
    if (h === 12) h = 0;
    return (pm ? h + 12 : h) * 60 + min;
  }
  const t24 = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (t24) return Number.parseInt(t24[1], 10) * 60 + Number.parseInt(t24[2], 10);
  return null;
}

function hhmm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** A local, zone-less start: "2027-03-05T18:30:00". Services read it in the family's zone. */
function localStart(day: string, minutes: number): string {
  return `${day}T${hhmm(minutes)}:00`;
}

function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map((p) => Number.parseInt(p, 10));
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

// The plan's words are English (the step labels and titles around them), so the
// day is written the same way, from the date's own parts: no clock, no zone.
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function prettyDay(day: string): string {
  const [y, m, d] = day.split('-').map((p) => Number.parseInt(p, 10));
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WEEKDAYS[weekday]}, ${MONTHS[m - 1]} ${d}`;
}

type Money = (amount: number) => string;
const plainMoney: Money = (n) => `${n.toFixed(2).replace(/\.00$/, '')} USD`;

/** The first family member named in the text, by first name, whole word. */
export function findMember(text: string, members: SnapMember[] = []): SnapMember | null {
  let best: { member: SnapMember; at: number } | null = null;
  for (const member of members) {
    const first = member.name.trim().split(/\s+/)[0];
    if (!first || first.length < 2) continue;
    const rx = new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const hit = rx.exec(text);
    if (hit && (!best || hit.index < best.at)) best = { member, at: hit.index };
  }
  return best?.member ?? null;
}

function assigneeArgs(member: SnapMember | null): Record<string, unknown> {
  return member ? { assignee_id: member.id } : {};
}

// ── Classification ───────────────────────────────────────────────────────────

const RX = {
  prescription: /\bRx\b|refills?\s*(?:remaining|left|:|\d)|take \d+ (?:tablets?|capsules?|pills?|tabs?)|by mouth|\bdispensed\b|pharmacy|\bqty\b/i,
  appointment: /(?:your|next|upcoming) (?:appointment|visit)|\bappt\b|has an appointment|appointment (?:date|time|reminder|card)|please arrive|to (?:reschedule|cancel),? (?:please )?call|\d{2} hours'? notice/i,
  permission: /permission slip|field trip|consent form|parent.guardian (?:signature|consent)|sign and return/i,
  receipt: /\breceipt\b|subtotal|thank you for (?:shopping|your (?:order|purchase|payment))|change due|order confirmation|payment (?:received|confirmed)|paid in full|total charged|\b(?:visa|mastercard|amex|debit)\b.*\d{4}/i,
  bill: /invoice|amount due|balance due|payment due|due date|pay (?:online|by)|late fee|tuition|account (?:number|no\.?)|statement date/i,
  sports: /\b(?:vs\.?|versus)\b|\bgames?\b|\bpractices?\b|tournament|scrimmage|\bseason\b|\bleague\b|kick.?off|tip.?off/i,
  schoolEvent: /join us|you'?re invited|save the date|rsvp|open house|book fair|fundraiser|carnival|concert|performance|picture day|early dismissal|school|classroom|teacher|principal|\bpta\b|spirit (?:day|week)|conference/i,
  productSize: /\b\d+(?:\.\d+)?\s?(?:fl\.?\s?oz|oz|ml|l|lbs?|g|kg|ct|count|pk|pack|rolls?|sheets?|tablets|capsules)\b/i,
  productLabel: /net\s?wt|ingredients|\bupc\b|nutrition facts|reorder|refill pack|\bsku\b/i,
  shoppingHeader: /grocer|shopping|store|market|costco|target|walmart|trader joe|whole foods|kroger|aldi/i,
  todoHeader: /to.?do|chores?|tasks?|this week|weekend|honey.?do|whiteboard|don'?t forget/i,
  medical: /\bdr\.?\s|\bdds\b|\bmd\b|dental|dentist|orthodont|clinic|pediatric|medical|health|therapy|therapist|optometr|\beye\b|vision|hospital|physician|dermatolog|cardiolog|urgent care|lab work|blood work/i,
};

const GROCERY_WORDS = /\b(?:milk|eggs?|bread|butter|cheese|yogurt|apples?|bananas?|berries|grapes|lettuce|spinach|tomato(?:es)?|onions?|potato(?:es)?|carrots?|chicken|beef|pork|fish|salmon|rice|pasta|cereal|oat|flour|sugar|coffee|tea|juice|water|soda|chips|crackers|cookies|snacks?|soap|shampoo|toothpaste|detergent|paper towels?|toilet paper|tissues|diapers|wipes|avocados?|lemons?|limes?|peppers?|garlic|beans|tortillas?|sauce|oil|salt|ice cream|frozen|veg(?:gies|etables)?|fruit)\b/i;

/** Lines that read like a list: short, no prices, mostly no dates. */
function looksLikeList(ls: string[]): boolean {
  if (ls.length < 2) return false;
  const short = ls.filter((l) => l.length <= 40).length;
  return short / ls.length >= 0.75;
}

export function classifySnap(text: string, hint?: string | null, today = '2000-01-01'): SnapKind {
  if (isSnapKind(hint) && hint !== 'other') return hint;
  const ls = lines(text);
  const dates = extractDates(text, today);

  if (RX.prescription.test(text) && /\b\d+\s?mg\b|\bmcg\b|tablets?|capsules?|\bml\b/i.test(text)) return 'prescription';
  if (RX.permission.test(text)) return 'permission_slip';
  if (RX.appointment.test(text) && dates.length > 0) return 'appointment_card';
  if (RX.receipt.test(text)) return 'receipt';
  if (RX.bill.test(text) && extractAmount(text) !== null) return 'bill';
  if (dates.length >= 3 && RX.sports.test(text)) return 'sports_schedule';

  const hasContact = PHONE_RX.test(text) || EMAIL_RX.test(text);
  if (hasContact && dates.length === 0 && ls.length <= 10 && extractAmount(text) === null) return 'business_card';

  if (RX.schoolEvent.test(text) && dates.length > 0) return 'school_event';
  if (dates.length >= 2 && RX.sports.test(text)) return 'sports_schedule';

  if (dates.length === 0 && ls.length <= 8 && (RX.productLabel.test(text) || (RX.productSize.test(text) && !looksLikeList(ls.slice(1))))) {
    return 'product_reorder';
  }

  if (looksLikeList(ls)) {
    const head = ls[0] ?? '';
    if (RX.todoHeader.test(head)) return 'todo_list';
    if (RX.shoppingHeader.test(head)) return 'shopping_list';
    const body = ls.slice(1);
    const grocery = ls.filter((l) => GROCERY_WORDS.test(l)).length;
    if (grocery >= Math.max(2, Math.ceil(ls.length / 2))) return 'shopping_list';
    if (body.length >= 1) return 'todo_list';
  }

  if (dates.length > 0 && (RX.schoolEvent.test(text) || /\bevent\b|party|celebration/i.test(text))) return 'school_event';
  if (RX.bill.test(text)) return 'bill';
  return 'other';
}

// ── Titles ───────────────────────────────────────────────────────────────────

const DATE_BITS = /\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s*|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b|\b\d{1,2}(?::\d{2})?\s*(?:a\.?\s?m\.?|p\.?\s?m\.?)(?![a-z])|\bnoon\b|\b(?:[01]?\d|2[0-3]):[0-5]\d\b/gi;

function withoutDates(s: string): string {
  return s.replace(DATE_BITS, ' ').replace(/\s*[-–—@,|]\s*$/g, '').replace(/^\s*[-–—@,|:]\s*/g, '').replace(/\s+/g, ' ').trim();
}

/** The first line that reads like a heading: has letters, is not a date or a phone number. */
function headline(ls: string[], fallback: string): string {
  for (const l of ls) {
    const t = withoutDates(l);
    if (t.length >= 3 && /[a-z]/i.test(t) && !PHONE_RX.test(l) && !EMAIL_RX.test(l)) return clip(t, 90);
  }
  return fallback;
}

/** The line that best names an event: one with an event word, else the headline. */
function eventTitle(ls: string[], fallback: string): string {
  const named = ls.find((l) => /book fair|concert|open house|picture day|carnival|fundraiser|dismissal|conference|performance|field trip|party|night|day\b|festival|meeting|show/i.test(l));
  return clip(withoutDates(named ?? '') || headline(ls, fallback), 90);
}

// ── Planning ─────────────────────────────────────────────────────────────────

function dateNear(ls: string[], rx: RegExp, today: string): string | null {
  for (const l of ls) {
    if (!rx.test(l)) continue;
    const d = extractDates(l, today)[0];
    if (d) return d;
  }
  return null;
}

function totalAmount(ls: string[], text: string): number | null {
  for (const l of [...ls].reverse()) {
    if (/\b(?:grand )?total\b|amount (?:due|paid)|balance due/i.test(l) && !/sub.?total/i.test(l)) {
      const a = extractAmount(l) ?? (() => {
        const m = l.match(/(\d{1,5}(?:,\d{3})*\.\d{2})\b/);
        return m ? Number.parseFloat(m[1].replace(/,/g, '')) : null;
      })();
      if (a !== null) return a;
    }
  }
  return extractAmount(text);
}

function eventStep(title: string, day: string, minutes: number | null, category: string, member: SnapMember | null, gate: 'auto' | 'parent', why?: ParentReason, location?: string | null): SnapStep {
  const args: Record<string, unknown> = {
    title: clip(title),
    starts_at: minutes === null ? day : localStart(day, minutes),
    category,
    ...(minutes === null ? { all_day: true } : {}),
    ...(location ? { location: clip(location, 120) } : {}),
    ...assigneeArgs(member),
  };
  const when = minutes === null ? prettyDay(day) : `${prettyDay(day)} at ${formatClock(minutes)}`;
  return { tool: 'calendar.createEvent', args, gate, ...(why ? { why } : {}), label: `Add ${clip(title, 60)} to the calendar for ${when}` };
}

function formatClock(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

function payStep(money: Money, what: string, amount: number, due: string | null, member: SnapMember | null): SnapStep {
  return {
    tool: 'tasks.createTodo',
    args: { title: clip(`Pay ${money(amount)} for ${what}`), ...(due ? { due_date: due } : {}), priority: 'high', notes: 'From a photo. Bubaly does not pay anything itself.' },
    gate: 'parent',
    why: 'money',
    label: `Pay ${money(amount)} for ${clip(what, 60)}${due ? ` by ${prettyDay(due)}` : ''}`,
  };
}

function location(ls: string[]): string | null {
  const l = ls.find((x) => /^(?:where|location|place)\s*:/i.test(x) || /\b(?:gym|cafeteria|auditorium|library|field|park|room \d+|center|centre)\b/i.test(x));
  return l ? withoutDates(l.replace(/^(?:where|location|place)\s*:\s*/i, '')) || null : null;
}

export function planSnap(input: PlanInput): SnapPlan {
  const text = input.text ?? '';
  const today = input.today;
  const members = input.members ?? [];
  const ls = lines(text);
  const kind = classifySnap(text, input.hint, today);
  const member = findMember(text, members);
  const label = SNAP_CATALOG[kind].label;
  const steps: SnapStep[] = [];
  const amount = extractAmount(text);
  const money = input.money ?? plainMoney;

  switch (kind) {
    case 'school_event': {
      const title = eventTitle(ls, label);
      const day = extractDates(text, today)[0];
      if (!day) return { kind, title, steps, note: 'No date on it, so I kept it in Paperwork.' };
      steps.push(eventStep(title, day, parseTime(text), 'school', member, 'auto', undefined, location(ls)));
      const eve = addDays(day, -1);
      if (eve >= today) {
        steps.push({
          tool: 'reminders.create',
          args: { title: clip(`Tomorrow: ${title}`), remind_at: localStart(eve, 19 * 60), kind: 'school', ...assigneeArgs(member) },
          gate: 'auto',
          label: `Remind the family the evening before`,
        });
      }
      if (amount !== null && amount > 0) steps.push(payStep(money, title, amount, day, member));
      return { kind, title, steps };
    }

    case 'permission_slip': {
      const title = eventTitle(ls, 'Permission slip');
      const dates = extractDates(text, today);
      const returnBy = dateNear(ls, /return|due|by|deadline/i, today) ?? null;
      const tripDay = dates.find((d) => d !== returnBy) ?? null;
      if (tripDay) steps.push(eventStep(title, tripDay, parseTime(text), 'school', member, 'auto', undefined, location(ls)));
      const who = member ? `${member.name.split(/\s+/)[0]}'s ` : '';
      steps.push({
        tool: 'tasks.createTodo',
        args: {
          title: clip(`Sign and return ${who}${/slip|form/i.test(title) ? title : `${title} slip`}`),
          ...(returnBy ?? dates[0] ? { due_date: returnBy ?? dates[0] } : {}),
          priority: 'high',
          notes: 'From a photo. Only a parent can sign it.',
        },
        gate: 'parent',
        why: 'signature',
        label: `Sign and send back the slip${returnBy ? ` by ${prettyDay(returnBy)}` : ''}`,
      });
      if (amount !== null && amount > 0) steps.push(payStep(money, title, amount, returnBy ?? tripDay, member));
      return { kind, title, steps };
    }

    case 'bill': {
      const payee = headline(ls, 'Bill');
      const due = dateNear(ls, /due|pay by|payment date/i, today) ?? extractDates(text, today)[0] ?? null;
      const total = totalAmount(ls, text);
      const title = clip(`${payee} bill`, 90);
      if (due) {
        const before = addDays(due, -3);
        const remindDay = before > today ? before : (due > today ? today : due);
        steps.push({
          tool: 'reminders.create',
          args: {
            title: clip(`${payee} bill${total !== null ? ` ${money(total)}` : ''} due ${prettyDay(due)}`),
            remind_at: localStart(remindDay, 9 * 60),
            kind: 'bill',
            priority: 'high',
          },
          gate: 'auto',
          label: `Remind you on ${prettyDay(remindDay)}, before it is due`,
        });
      }
      if (total !== null && total > 0) steps.push(payStep(money, payee, total, due, null));
      if (steps.length === 0) return { kind, title, steps, note: 'I could not find an amount or a due date, so I kept it in Paperwork.' };
      return { kind, title, steps };
    }

    case 'receipt': {
      const merchant = headline(ls, 'Purchase');
      const total = totalAmount(ls, text);
      const pastDates = extractDates(text, addDays(today, -366)).filter((d) => d <= today);
      const day = pastDates[pastDates.length - 1] ?? today;
      if (total === null || total <= 0) return { kind, title: merchant, steps, note: 'I could not read a total, so I kept it in Paperwork.' };
      steps.push({
        tool: 'finances.createTransaction',
        args: { name: clip(merchant, 80), amount: total, type: 'expense', merchant: clip(merchant, 80), date: day, notes: 'Logged from a photo of the receipt.', ...(member ? { member_id: member.id } : {}) },
        gate: 'auto',
        label: `Log ${money(total)} at ${clip(merchant, 40)} as an expense`,
      });
      return { kind, title: merchant, steps };
    }

    case 'prescription': {
      const medLine = ls.find((l) => /\b\d+(?:\.\d+)?\s?(?:mg|mcg|ml)\b/i.test(l)) ?? ls.find((l) => /tablet|capsule/i.test(l)) ?? 'medicine';
      const med = clip(withoutDates(medLine), 60);
      const refillBy = dateNear(ls, /refill|discard|expires?|use by|before/i, today);
      const day = refillBy ? (addDays(refillBy, -3) > today ? addDays(refillBy, -3) : today) : addDays(today, 23);
      steps.push({
        tool: 'reminders.create',
        args: { title: clip(`Refill ${med}`), remind_at: localStart(day, 9 * 60), kind: 'medication', ...assigneeArgs(member) },
        gate: 'parent',
        why: 'health',
        label: `Remind ${member ? member.name.split(/\s+/)[0] : 'the family'} to refill ${med} on ${prettyDay(day)}`,
      });
      return { kind, title: `Refill ${med}`, steps };
    }

    case 'appointment_card': {
      const provider = headline(ls, 'Appointment');
      const day = dateNear(ls, /appointment|appt|date|on\b/i, today) ?? extractDates(text, today)[0];
      const title = clip(/appointment|appt/i.test(provider) ? provider : `${provider} appointment`, 90);
      if (!day) return { kind, title, steps, note: 'No date on it, so I kept it in Paperwork.' };
      const medical = RX.medical.test(text);
      steps.push(eventStep(title, day, parseTime(text), 'appointment', member, medical ? 'parent' : 'auto', medical ? 'health' : undefined));
      return { kind, title, steps };
    }

    case 'sports_schedule': {
      const team = headline(ls, 'Team');
      const seen = new Set<string>();
      for (const l of ls) {
        if (steps.length >= MAX_EVENTS) break;
        const day = extractDates(l, today)[0];
        if (!day) continue;
        const rest = withoutDates(l);
        const what = /practice/i.test(l) ? 'practice' : /tournament/i.test(l) ? 'tournament' : 'game';
        const title = clip(rest && rest.toLowerCase() !== team.toLowerCase() && /[a-z]/i.test(rest) ? `${team}: ${rest}` : `${team} ${what}`, 100);
        const key = `${day}|${title}`;
        if (seen.has(key)) continue;
        seen.add(key);
        steps.push(eventStep(title, day, parseTime(l), 'sports', member, 'auto'));
      }
      if (steps.length === 0) return { kind, title: team, steps, note: 'I could not read any dates, so I kept it in Paperwork.' };
      const fee = ls.find((l) => /fee|dues|cost|registration/i.test(l));
      const feeAmount = fee ? extractAmount(fee) : null;
      if (feeAmount !== null && feeAmount > 0) steps.push(payStep(money, `${team} fees`, feeAmount, null, member));
      return { kind, title: `${team} schedule`, steps };
    }

    case 'business_card': {
      const phone = text.match(PHONE_RX)?.[0] ?? null;
      const email = text.match(EMAIL_RX)?.[0] ?? null;
      const site = ls.map((l) => (EMAIL_RX.test(l) ? '' : l.match(URL_RX)?.[0] ?? '')).find(Boolean) ?? null;
      const name = headline(ls.filter((l) => !URL_RX.test(l) || EMAIL_RX.test(l)), 'New contact');
      const trade = tradeOf(text);
      const company = ls.find((l) => l !== name && /\b(?:llc|inc|co\.|company|services|group|plumbing|electric|heating|cooling|roofing|landscaping|cleaning|tutoring)\b/i.test(l)) ?? null;
      if (trade) {
        steps.push({
          tool: 'home.saveContractor',
          args: { name: clip(name, 80), trade, ...(company ? { company: clip(company, 80) } : {}), ...(phone ? { phone } : {}), ...(email ? { email } : {}), ...(site ? { website: site } : {}), notes: 'Saved from a photo of their card.' },
          gate: 'auto',
          label: `Save ${clip(name, 40)} as your ${trade}`,
        });
      } else {
        steps.push({
          tool: 'notes.create',
          args: { title: clip(`Contact: ${name}`, 90), body: ls.slice(0, 10).join('\n') },
          gate: 'auto',
          label: `Save ${clip(name, 40)} to the family's notes`,
        });
      }
      return { kind, title: name, steps };
    }

    case 'shopping_list': {
      const body = RX.shoppingHeader.test(ls[0] ?? '') && !GROCERY_WORDS.test(ls[0] ?? '') ? ls.slice(1) : ls;
      const items = body
        .map(stripListMark)
        .filter((l) => l.length >= 2 && l.length <= 60 && /[a-z]/i.test(l))
        .slice(0, MAX_ITEMS)
        .map(splitQuantity);
      if (items.length === 0) return { kind, title: 'Shopping list', steps, note: 'I could not read any items, so I kept it in Paperwork.' };
      steps.push({ tool: 'groceries.addItems', args: { items }, gate: 'auto', label: `Add ${items.length} item${items.length === 1 ? '' : 's'} to the shopping list` });
      return { kind, title: 'Shopping list', steps };
    }

    case 'todo_list': {
      const header = RX.todoHeader.test(ls[0] ?? '') ? ls[0] : null;
      const body = header ? ls.slice(1) : ls;
      for (const raw of body) {
        if (steps.length >= MAX_TODOS) break;
        const line = stripListMark(raw);
        if (line.length < 2 || !/[a-z]/i.test(line)) continue;
        // "Sam: dishes" / "Sam - dishes" names who it is for.
        const named = line.match(/^([A-Za-z][\w'-]{1,20})\s*[:\-–]\s*(.+)$/);
        const owner = named ? findMember(named[1], members) : findMember(line, members);
        const task = clip(named && owner ? named[2] : line, 100);
        const due = extractDates(line, today)[0] ?? null;
        steps.push({
          tool: 'tasks.createTodo',
          args: { title: withoutDates(task) || task, ...(due ? { due_date: due } : {}), ...assigneeArgs(owner) },
          gate: 'auto',
          label: owner ? `${owner.name.split(/\s+/)[0]}: ${task}` : task,
        });
      }
      const title = header ? clip(header, 60) : 'To-do list';
      if (steps.length === 0) return { kind, title, steps, note: 'I could not read any lines, so I kept it in Paperwork.' };
      return { kind, title, steps };
    }

    case 'product_reorder': {
      const words = ls.filter((l) => /[a-z]{3,}/i.test(l) && !RX.productLabel.test(l) && !/^\d/.test(l)).slice(0, 2);
      const size = text.match(RX.productSize)?.[0] ?? null;
      const name = clip(words.join(' ') || 'Item from photo', 60);
      steps.push({
        tool: 'groceries.addItems',
        args: { items: [{ name, ...(size ? { quantity: size } : {}) }] },
        gate: 'auto',
        label: `Put ${name} on the shopping list`,
      });
      return { kind, title: name, steps };
    }

    default:
      return { kind: 'other', title: headline(ls, 'Photo'), steps, note: 'I kept it in Paperwork with the words read out. Tell me what to do with it.' };
  }
}

function splitQuantity(line: string): { name: string; quantity?: string } {
  const m = line.match(/^(\d+(?:\.\d+)?\s?(?:x|lbs?|lb|oz|kg|g|dozen|doz|bags?|boxes?|cans?|bottles?|packs?|gal(?:lon)?s?)?)\s+(.+)$/i)
    ?? line.match(/^(.+?)\s+[x×]\s?(\d+)$/i);
  if (!m) return { name: clip(line, 60) };
  const [qty, name] = /^\d/.test(m[1]) ? [m[1].replace(/\s?x$/i, ''), m[2]] : [m[2], m[1]];
  return { name: clip(name, 60), quantity: qty.trim() };
}

const TRADES: [string, RegExp][] = [
  ['plumber', /plumb/i], ['electrician', /electric/i], ['HVAC', /hvac|heating|cooling|air condition/i],
  ['roofer', /roof/i], ['landscaper', /landscap|lawn|yard|tree service/i], ['cleaner', /clean|maid/i],
  ['handyman', /handyman|handy man|repairs?/i], ['painter', /paint/i], ['pest control', /pest|extermin/i],
  ['pool service', /\bpool\b/i], ['locksmith', /locksmith/i], ['contractor', /contractor|remodel|construction/i],
  ['tutor', /tutor/i], ['babysitter', /babysit|nanny|childcare/i], ['dog walker', /dog walk|pet sit/i], ['mechanic', /mechanic|auto repair/i],
];

function tradeOf(text: string): string | null {
  for (const [trade, rx] of TRADES) if (rx.test(text)) return trade;
  return null;
}
