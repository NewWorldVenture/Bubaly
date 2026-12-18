// components/vacations/trip-confirmation-import.tsx — the "Import a travel
// confirmation" panel on a trip's AI assistant page. A parent or adult pastes a
// confirmation, lets the panel suggest the labelled fields, corrects them,
// previews what would be saved, ticks that they checked it, and saves one
// reservation with its itinerary entry; the receipt then replaces the form.
//
// The REAL TripConfirmationImport, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the network (`fetch`, answered by a small
// stand-in for /api/vacations/confirmation-import that echoes what it was sent),
// app context, the locale provider (real en-US catalogue) and the Button
// primitive (a plain <button>).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { ConfirmationFields, ConfirmationPreview, ConfirmationSource } from '@/lib/vacations/confirmation-import';
import { byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);

const { TripConfirmationImport } = await import('@/components/vacations/trip-confirmation-import');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const uuid = (suffix: string) => '00000000-0000-4000-8000-' + suffix.padStart(12, '0');
const FAMILY = uuid('1'), USER = uuid('2'), MEMBER = uuid('3'), TRIP = uuid('4'), RESERVATION = uuid('6'), ITINERARY = uuid('7');
const ZONE = 'America/New_York';
const SAVED_AT = '2026-09-06T07:30:00Z';
const URL = '/api/vacations/confirmation-import';
// CRLF on purpose: the source must reach the server byte for byte.
const SOURCE = [
  'Name: Fixture dinner', 'Kind: dining', 'Location: Fixture pier',
  'Reserved at: 2026-09-20T18:30:00-04:00', 'Party size: 4', 'Confirmation code: TEST-42',
].join('\r\n');
const SUGGESTED: ConfirmationFields = {
  name: 'Fixture dinner', kind: 'dining', location: 'Fixture pier', reservedAt: '2026-09-20T18:30:00-04:00',
  partySize: 4, confirmationCode: 'TEST-42', booked: false,
};

type Sent = {
  action: 'preview' | 'apply'; familyId: string; memberId: string; vacationId: string;
  source: ConfirmationSource; fields: ConfirmationFields; expected?: ConfirmationPreview; requestId?: string;
};
type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const reply = (body: unknown, status = 200): Reply => ({ ok: status >= 200 && status < 300, status, json: async () => body });

/** What the route answers for a preview: the trip, the source as sent, and the trip-local itinerary slot. */
function previewOf(sent: Sent): ConfirmationPreview {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(sent.fields.reservedAt));
  const part = (name: string) => parts.find((entry) => entry.type === name)?.value ?? '';
  const hour = Number(part('hour'));
  return {
    version: 1, familyId: sent.familyId, vacationId: sent.vacationId, memberId: sent.memberId,
    trip: { id: sent.vacationId, title: 'Fixture trip', startDate: '2026-09-19', endDate: '2026-09-22', timezone: ZONE, status: 'planning', updatedAt: '2026-09-06T07:00:00Z' },
    source: { ...sent.source, sha256: 'a'.repeat(64) },
    fields: sent.fields,
    itinerary: { date: `${part('year')}-${part('month')}-${part('day')}`, startTime: `${part('hour')}:${part('minute')}:${part('second')}`, dayPart: hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening' },
  };
}
const previewed = (sent: Sent) => reply({ preview: previewOf(sent), applied: false, requestId: null, appliedAt: null, reservationId: null, itineraryItemId: null });
const saved = (sent: Sent) => reply({ preview: sent.expected, applied: true, requestId: sent.requestId, appliedAt: SAVED_AT, reservationId: RESERVATION, itineraryItemId: ITINERARY });
const route = (sent: Sent) => (sent.action === 'preview' ? previewed(sent) : saved(sent));

let sent: Sent[];
let requests: { url: unknown; init: RequestInit }[];
let server: (body: Sent) => Reply | Promise<Reply>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.timeZone = 'UTC';
  h.app.familyId = FAMILY;
  h.app.userId = USER;
  h.app.selfMember = { id: MEMBER, display_name: 'Ada', role: 'parent', is_active: true };
  sent = []; requests = [];
  server = route;
  vi.stubGlobal('fetch', async (url: unknown, init: RequestInit) => {
    requests.push({ url, init });
    const body = JSON.parse(String(init.body)) as Sent;
    sent.push(body);
    return server(body);
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(TripConfirmationImport, { vacationId: TRIP }));

/** A control and the <label for> that names it, found by the words the user reads. */
function labelled(tree: ReactNode, label: string): { label: Node; control: Node } {
  const found = nodes(tree).find((node) => node.type === 'label' && typeof node.props.htmlFor === 'string' && text(node) === label);
  if (!found) throw new Error(`no label reads ${label}`);
  const control = nodes(tree).find((node) => node.props.id === found.props.htmlFor);
  if (!control) throw new Error(`label ${label} points at no control`);
  return { label: found, control };
}
/** A checkbox and the <label> wrapped around it. */
function ticked(tree: ReactNode, label: string): { label: Node; control: Node } {
  const found = nodes(tree).find((node) => node.type === 'label' && text(node) === label);
  if (!found) throw new Error(`no label reads ${label}`);
  const control = nodes(found.props.children as ReactNode).find((node) => node.type === 'input');
  if (!control) throw new Error(`label ${label} wraps no control`);
  return { label: found, control };
}
function tick(control: Node, checked: boolean): void {
  (control.props.onChange as (event: unknown) => void)({ target: { checked } });
}
const region = (tree: ReactNode, name: string) => nodes(tree).find((node) => node.type === 'section' && node.props['aria-label'] === name);
function reviewOf(tree: ReactNode): Node {
  const found = region(tree, t('tripImport.reviewConfirmationImport'));
  if (!found) throw new Error('no review is on screen');
  return found;
}
function receiptOf(tree: ReactNode): Node {
  const found = region(tree, t('tripImport.confirmationImportReceipt'));
  if (!found) throw new Error('no receipt is on screen');
  return found;
}
/** The value a <dt>/<dd> pair shows for a term. */
function term(tree: ReactNode, name: string): string {
  const dt = nodes(tree).find((node) => node.type === 'dt' && text(node) === name);
  if (!dt) throw new Error(`no term ${name}`);
  const pair = nodes(tree).find((node) => node.type === 'div' && nodes(node.props.children as ReactNode)[0] === dt);
  if (!pair) throw new Error(`term ${name} has no row`);
  const dd = nodes(pair.props.children as ReactNode).find((node) => node.type === 'dd');
  return text(dd);
}
/** The <details> a <summary> opens, and the summary itself. */
function disclosure(tree: ReactNode, summaryText: string): { details: Node; summary: Node } {
  const details = nodes(tree).find((node) => {
    if (node.type !== 'details') return false;
    const first = nodes(node.props.children as ReactNode)[0];
    return first?.type === 'summary' && text(first) === summaryText;
  });
  if (!details) throw new Error(`no disclosure titled ${summaryText}`);
  return { details, summary: nodes(details.props.children as ReactNode)[0] };
}
const alertText = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map((node) => text(node));
const fieldset = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'fieldset') as Node;
const value = (tree: ReactNode, label: string) => labelled(tree, t(label)).control.props.value;
const saveButton = (tree: ReactNode) => nodes(reviewOf(tree).props.children as ReactNode).filter((node) => node.type === 'button')[0];

/** Paste the fixture confirmation and let the panel fill the fields from it. */
async function pasted(): Promise<ReactNode> {
  change(labelled(screen(), t('tripImport.originalConfirmationText')).control, SOURCE);
  await click(byName(screen(), t('tripImport.suggestFieldsFromThisText'), 'button'));
  return screen();
}
async function previewedScreen(): Promise<ReactNode> {
  await pasted();
  await submit(form(screen()));
  return screen();
}
async function acknowledgedScreen(): Promise<ReactNode> {
  const tree = await previewedScreen();
  tick(ticked(tree, t('tripImport.iCheckedTheSourceTimeZone')).control, true);
  return screen();
}
/** A reply the test releases by hand, to look at the screen while the request is in flight. */
function held() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  server = async (body) => { await gate; return route(body); };
  return release;
}

/**
 * Type a non-default value into one of the six reviewed fields, found by its
 * label, and follow it to the request and to the review the user reads.
 */
async function typedFieldReachesTheReview(spec: {
  label: string; name: keyof ConfirmationFields; typed: string; sentAs: unknown; reviewTerm: string; reviewShows: string;
}) {
  const before = await pasted();
  const { label, control } = labelled(before, t(spec.label));
  expect(control.type).toBe('input');
  expect(control.props.name).toBe(spec.name);
  expect(label.props.htmlFor).toBe(`confirmation-${TRIP}-${spec.name}`);
  expect(control.props.value).not.toBe(spec.typed);

  change(control, spec.typed);
  expect(value(screen(), spec.label)).toBe(spec.typed);

  await submit(form(screen()));
  expect(sent).toHaveLength(1);
  expect(sent[0].action).toBe('preview');
  expect(sent[0].fields).toEqual({ ...SUGGESTED, [spec.name]: spec.sentAs });
  expect(term(reviewOf(screen()), t(spec.reviewTerm))).toBe(spec.reviewShows);
  return control;
}

describe('the trip confirmation import panel', () => {
  it('is shown to an active parent or adult only: a child, or an inactive member, sees nothing', () => {
    expect(has(screen(), t('tripImport.importATravelConfirmation'))).toBe(true);

    h.app.selfMember = { id: MEMBER, display_name: 'Ada', role: 'adult', is_active: true };
    resetHookSlots(h.hooks);
    expect(has(screen(), t('tripImport.importATravelConfirmation'))).toBe(true);

    h.app.selfMember = { id: MEMBER, display_name: 'Kid', role: 'child', is_active: true };
    resetHookSlots(h.hooks);
    expect(screen()).toBeNull();

    h.app.selfMember = { id: MEMBER, display_name: 'Ada', role: 'parent', is_active: false };
    resetHookSlots(h.hooks);
    expect(screen()).toBeNull();
  });

  describe('the import form', () => {
    it('CONTROL-C58293D42B4A the panel is a closed disclosure titled "Import a travel confirmation" that holds the form', () => {
      const { details, summary } = disclosure(screen(), t('tripImport.importATravelConfirmation'));
      expect(text(summary)).toBe('Import a travel confirmation');
      // Closed until the user opens it: nothing forces it open.
      expect(details.props.open).toBeUndefined();
      expect(nodes(details.props.children as ReactNode).some((node) => node.type === 'form')).toBe(true);
      expect(has(details, t('tripImport.pasteAConfirmationCorrectThe'))).toBe(true);
    });

    it('CONTROL-16B48FF983E8 submitting the form asks the route for a preview of exactly what is on screen and shows the review', async () => {
      await pasted();
      await submit(form(screen()));

      expect(requests).toHaveLength(1);
      expect(requests[0].url).toBe(URL);
      expect(requests[0].init).toMatchObject({ method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json' } });
      expect(sent[0]).toEqual({
        action: 'preview', familyId: FAMILY, memberId: MEMBER, vacationId: TRIP,
        source: { title: 'Travel confirmation', text: SOURCE }, fields: SUGGESTED,
      });

      const review = reviewOf(screen());
      expect(text(nodes(review).find((node) => node.type === 'h3'))).toBe(t('tripImport.reviewBeforeSaving'));
      expect(term(review, t('tripImport.trip'))).toBe('Fixture trip');
      expect(term(review, t('tripImport.reservation'))).toBe('Fixture dinner (dining)');
      expect(term(review, t('tripImport.confirmedInputTime'))).toBe('2026-09-20T18:30:00-04:00');
      expect(term(review, t('tripImport.itineraryTime'))).toBe('2026-09-20 18:30:00 (America/New_York)');
      expect(alertText(screen())).toEqual([]);
      // A preview saves nothing, so no receipt.
      expect(region(screen(), t('tripImport.confirmationImportReceipt'))).toBeUndefined();
    });

    it('CONTROL-16B48FF983E8 a preview the route refuses, or answers with something else, is reported and shows no review', async () => {
      await pasted();
      server = () => reply({ error: 'forbidden' }, 403);
      await submit(form(screen()));
      expect(alertText(screen())).toEqual(['Your current membership cannot import confirmations.']);
      expect(region(screen(), t('tripImport.reviewConfirmationImport'))).toBeUndefined();

      // An answer about a different reservation than the one on screen is not shown as a review.
      server = (body) => previewed({ ...body, fields: { ...body.fields, name: 'Someone else\u2019s dinner' } });
      await submit(form(screen()));
      expect(alertText(screen())).toEqual(['A trustworthy preview could not be loaded. Nothing is reported as saved.']);
      expect(region(screen(), t('tripImport.reviewConfirmationImport'))).toBeUndefined();

      // The network failing is the same: nothing is claimed.
      server = () => { throw new Error('offline'); };
      await submit(form(screen()));
      expect(alertText(screen())).toEqual(['A trustworthy preview could not be loaded. Nothing is reported as saved.']);
      expect(sent).toHaveLength(3);
    });

    it('CONTROL-16B48FF983E8 a date without an explicit offset is refused on screen and never reaches the route', async () => {
      const tree = await pasted();
      change(labelled(tree, t('tripImport.dateAndTimeWithUtcOffset')).control, '2026-09-20 18:30');
      await submit(form(screen()));
      expect(sent).toEqual([]);
      expect(alertText(screen())).toEqual(['Use a real timestamp with seconds and an explicit UTC offset.']);
      expect(region(screen(), t('tripImport.reviewConfirmationImport'))).toBeUndefined();
    });

    it('CONTROL-16B48FF983E8 CONTROL-8F085F86AD2C a blank or impossible entry is explained in a plain sentence, never in the validator\u2019s own words, and is not sent', async () => {
      // Nothing pasted yet: both buttons say what to do first.
      await click(byName(screen(), t('tripImport.suggestFieldsFromThisText'), 'button'));
      expect(alertText(screen())).toEqual(['Paste the confirmation text first.']);
      await submit(form(screen()));
      expect(alertText(screen())).toEqual(['Paste the confirmation text first.']);
      change(labelled(screen(), t('tripImport.originalConfirmationText')).control, ' \n  ');
      await click(byName(screen(), t('tripImport.suggestFieldsFromThisText'), 'button'));
      expect(alertText(screen())).toEqual(['Paste the confirmation text first.']);

      const problems: [string, string, string][] = [
        ['tripImport.sourceTitle', '   ', 'Enter a source title.'],
        ['tripImport.reservationName', '   ', 'Enter a reservation name.'],
        ['tripImport.reservationType', ' ', 'Enter a reservation type.'],
        ['tripImport.partySizeIfKnown', '0', 'Party size must be a whole number from 1 to 1,000.'],
        ['tripImport.partySizeIfKnown', '5000', 'Party size must be a whole number from 1 to 1,000.'],
        ['tripImport.partySizeIfKnown', '4.5', 'Party size must be a whole number from 1 to 1,000.'],
      ];
      const shown: string[][] = [];
      for (const [label, typed] of problems) {
        resetHookSlots(h.hooks);
        change(labelled(await pasted(), t(label)).control, typed);
        await submit(form(screen()));
        shown.push(alertText(screen()));
        expect(region(screen(), t('tripImport.reviewConfirmationImport'))).toBeUndefined();
      }
      expect(shown).toEqual(problems.map(([, , sentence]) => [sentence]));
      expect(shown.flat().join(' ')).not.toMatch(/Too small|Too big|Invalid input|expected/);
      expect(sent).toEqual([]);
    });

    it('CONTROL-16B48FF983E8 a second preview the route refuses withdraws the review already on screen instead of leaving it saveable', async () => {
      const tree = await acknowledgedScreen();
      expect(saveButton(tree).props.disabled).toBe(false);

      server = () => reply({ error: 'conflict' }, 409);
      await submit(form(tree));

      const refused = screen();
      expect(alertText(refused)).toEqual(['The trip changed, needs date/timezone setup, or this source was already imported. Request a fresh preview after reviewing the trip.']);
      expect(region(refused, t('tripImport.reviewConfirmationImport'))).toBeUndefined();
      expect(sent.map((body) => body.action)).toEqual(['preview', 'preview']);

      // The same when the service is down: no stale review, and nothing claims a save is pending.
      server = route;
      await submit(form(refused));
      tick(ticked(reviewOf(screen()), t('tripImport.iCheckedTheSourceTimeZone')).control, true);
      server = () => reply({ error: 'unavailable' }, 503);
      await submit(form(screen()));
      const down = screen();
      expect(alertText(down)).toEqual(['Confirmation import is temporarily unavailable.']);
      expect(region(down, t('tripImport.reviewConfirmationImport'))).toBeUndefined();

      // The next good preview starts clean: unticked, and offering a first save, not a retry.
      server = route;
      await submit(form(down));
      const again = screen();
      expect(ticked(reviewOf(again), t('tripImport.iCheckedTheSourceTimeZone')).control.props.checked).toBe(false);
      expect(text(saveButton(again))).toBe('Save reservation and itinerary entry');
    });

    it('CONTROL-1D7B9212671D CONTROL-33941AC47423 the "Source title" field starts as "Travel confirmation" and the title typed into it is the one previewed', async () => {
      const before = await pasted();
      const { label, control } = labelled(before, t('tripImport.sourceTitle'));
      expect(text(label)).toBe('Source title');
      expect(control.type).toBe('input');
      expect(control.props.name).toBe('sourceTitle');
      expect(control.props.value).toBe('Travel confirmation');
      expect(control.props.maxLength).toBe(160);

      change(control, '  Ferry email from Harbour Lines ');
      expect(value(screen(), 'tripImport.sourceTitle')).toBe('  Ferry email from Harbour Lines ');
      // Retitling keeps the fields already suggested.
      expect(value(screen(), 'tripImport.reservationName')).toBe('Fixture dinner');

      await submit(form(screen()));
      expect(sent[0].source).toEqual({ title: 'Ferry email from Harbour Lines', text: SOURCE });
      expect(reviewOf(screen())).toBeTruthy();
    });

    it('CONTROL-69F369C38B3B CONTROL-D8081AB06BEF the "Original confirmation text" box takes the pasted text, clears fields suggested from older text, and is sent unchanged', async () => {
      const before = await pasted();
      const { label, control } = labelled(before, t('tripImport.originalConfirmationText'));
      expect(text(label)).toBe('Original confirmation text');
      expect(control.type).toBe('textarea');
      expect(control.props.name).toBe('sourceText');
      expect(control.props.value).toBe(SOURCE);
      expect(has(before, t('tripImport.plainTextOnlyUpTo32'))).toBe(true);

      const other = '  Reservation: Harbour ferry\nWhen: 2026-09-21T09:15:00-04:00\n';
      change(control, other);
      const retyped = screen();
      expect(value(retyped, 'tripImport.originalConfirmationText')).toBe(other);
      // Fields and evidence read from the old text do not survive a new paste.
      expect(value(retyped, 'tripImport.reservationName')).toBe('');
      expect(value(retyped, 'tripImport.reservationType')).toBe('reservation');
      expect(value(retyped, 'tripImport.confirmationCodeIfKnown')).toBe('');
      expect(has(retyped, t('tripImport.suggestedFieldEvidence'))).toBe(false);

      await click(byName(retyped, t('tripImport.suggestFieldsFromThisText'), 'button'));
      await submit(form(screen()));
      expect(sent[0].source.text).toBe(other);
      expect(sent[0].fields).toEqual({ name: 'Harbour ferry', kind: 'reservation', location: null, reservedAt: '2026-09-21T09:15:00-04:00', partySize: null, confirmationCode: null, booked: false });
      expect(text(nodes(reviewOf(screen())).find((node) => node.type === 'pre'))).toBe(other);
    });

    it('CONTROL-8F085F86AD2C "Suggest fields from this text" fills the six fields from the labelled lines without calling the route, and never ticks "booked"', async () => {
      change(labelled(screen(), t('tripImport.originalConfirmationText')).control, SOURCE);
      const button = byName(screen(), t('tripImport.suggestFieldsFromThisText'), 'button');
      expect(button.props.type).toBe('button');
      expect(value(screen(), 'tripImport.reservationName')).toBe('');

      await click(button);

      const tree = screen();
      expect(value(tree, 'tripImport.reservationName')).toBe('Fixture dinner');
      expect(value(tree, 'tripImport.reservationType')).toBe('dining');
      expect(value(tree, 'tripImport.locationIfKnown')).toBe('Fixture pier');
      expect(value(tree, 'tripImport.dateAndTimeWithUtcOffset')).toBe('2026-09-20T18:30:00-04:00');
      expect(value(tree, 'tripImport.partySizeIfKnown')).toBe('4');
      expect(value(tree, 'tripImport.confirmationCodeIfKnown')).toBe('TEST-42');
      expect(ticked(tree, t('tripImport.iConfirmThisReservationIsAlready')).control.props.checked).toBe(false);
      expect(sent).toEqual([]);
      expect(alertText(tree)).toEqual([]);
    });

    it('CONTROL-8F085F86AD2C "Suggest fields from this text" leaves a field described twice for the user and says so', async () => {
      change(labelled(screen(), t('tripImport.originalConfirmationText')).control, 'Name: Fixture dinner\nName: Fixture lunch\nGuests: lots\nKind: dining');
      await click(byName(screen(), t('tripImport.suggestFieldsFromThisText'), 'button'));
      const tree = screen();
      expect(has(tree, 'Multiple source lines describe name; enter that field manually.')).toBe(true);
      expect(has(tree, 'The source value for partySize needs manual correction.')).toBe(true);
      expect(value(tree, 'tripImport.reservationName')).toBe('');
      expect(value(tree, 'tripImport.partySizeIfKnown')).toBe('');
      expect(value(tree, 'tripImport.reservationType')).toBe('dining');
    });

    it('CONTROL-683608A62BA9 the "Suggested field evidence" disclosure appears once fields were suggested and quotes the source line each came from', async () => {
      expect(has(screen(), t('tripImport.suggestedFieldEvidence'))).toBe(false);
      const { details, summary } = disclosure(await pasted(), t('tripImport.suggestedFieldEvidence'));
      expect(text(summary)).toBe('Suggested field evidence');
      const lines = nodes(details.props.children as ReactNode).filter((node) => node.type === 'p').map((node) => text(node));
      expect(lines).toEqual([
        'name, line 1: Name: Fixture dinner', 'kind, line 2: Kind: dining', 'location, line 3: Location: Fixture pier',
        'reservedAt, line 4: Reserved at: 2026-09-20T18:30:00-04:00', 'partySize, line 5: Party size: 4',
        'confirmationCode, line 6: Confirmation code: TEST-42',
      ]);
    });

    it('CONTROL-299AFFB601E0 CONTROL-7C35A5DF2926 the required "Reservation name" field sends the typed name, and editing it after a preview withdraws the review', async () => {
      const control = await typedFieldReachesTheReview({
        label: 'tripImport.reservationName', name: 'name', typed: '  Harbour brunch ', sentAs: 'Harbour brunch',
        reviewTerm: 'tripImport.reservation', reviewShows: 'Harbour brunch (dining)',
      });
      expect(control.props.required).toBe(true);
      expect(control.props.maxLength).toBe(200);

      // The review was of the old name: typing again takes it away rather than leave it saveable.
      change(labelled(screen(), t('tripImport.reservationName')).control, 'Harbour lunch');
      expect(region(screen(), t('tripImport.reviewConfirmationImport'))).toBeUndefined();
      expect(value(screen(), 'tripImport.reservationName')).toBe('Harbour lunch');
    });

    it('CONTROL-B521AE360FAA CONTROL-E9559C33651E the required "Reservation type" field starts as "reservation" and sends the typed type', async () => {
      expect(value(screen(), 'tripImport.reservationType')).toBe('reservation');
      const control = await typedFieldReachesTheReview({
        label: 'tripImport.reservationType', name: 'kind', typed: 'ferry', sentAs: 'ferry',
        reviewTerm: 'tripImport.reservation', reviewShows: 'Fixture dinner (ferry)',
      });
      expect(control.props.required).toBe(true);
      expect(control.props.maxLength).toBe(40);
    });

    it('CONTROL-B30AE80556CC CONTROL-AD666F9627F2 the optional "Location, if known" field sends the typed place, and nothing when emptied', async () => {
      const control = await typedFieldReachesTheReview({
        label: 'tripImport.locationIfKnown', name: 'location', typed: 'Dock 9, North Quay', sentAs: 'Dock 9, North Quay',
        reviewTerm: 'tripImport.location', reviewShows: 'Dock 9, North Quay',
      });
      expect(control.props.required).toBeUndefined();

      change(labelled(screen(), t('tripImport.locationIfKnown')).control, '   ');
      await submit(form(screen()));
      expect(sent[1].fields.location).toBeNull();
      expect(term(reviewOf(screen()), t('tripImport.location'))).toBe('Not supplied');
    });

    it('CONTROL-BB327867A7F6 CONTROL-68E186EE76F1 the required "Date and time with UTC offset" field sends the typed instant and the review shows it in the trip\u2019s own time zone', async () => {
      const control = await typedFieldReachesTheReview({
        label: 'tripImport.dateAndTimeWithUtcOffset', name: 'reservedAt', typed: '2026-09-21T23:15:00+09:00', sentAs: '2026-09-21T23:15:00+09:00',
        reviewTerm: 'tripImport.confirmedInputTime', reviewShows: '2026-09-21T23:15:00+09:00',
      });
      expect(control.props.required).toBe(true);
      expect(control.props.placeholder).toBe('2026-09-20T18:30:00-04:00');
      // 23:15 in Tokyo is 10:15 that morning in New York, where the trip is.
      expect(term(reviewOf(screen()), t('tripImport.itineraryTime'))).toBe('2026-09-21 10:15:00 (America/New_York)');
      expect(has(screen(), t('tripImport.includeSecondsAndTheOffsetStated'))).toBe(true);
    });

    it('CONTROL-12F254C7548B CONTROL-762FDC88C8C1 the optional "Party size, if known" number field sends the typed count as a number, and nothing when emptied', async () => {
      const control = await typedFieldReachesTheReview({
        label: 'tripImport.partySizeIfKnown', name: 'partySize', typed: '7', sentAs: 7,
        reviewTerm: 'tripImport.partySize', reviewShows: '7',
      });
      expect(control.props).toMatchObject({ type: 'number', min: 1, max: 1000, step: 1 });

      change(labelled(screen(), t('tripImport.partySizeIfKnown')).control, '');
      await submit(form(screen()));
      expect(sent[1].fields.partySize).toBeNull();
      expect(term(reviewOf(screen()), t('tripImport.partySize'))).toBe('Not supplied');
    });

    it('CONTROL-9464463C8832 CONTROL-1B5A937EA4C3 the optional "Confirmation code, if known" field sends the typed code, and nothing when emptied', async () => {
      const control = await typedFieldReachesTheReview({
        label: 'tripImport.confirmationCodeIfKnown', name: 'confirmationCode', typed: 'ZX-900', sentAs: 'ZX-900',
        reviewTerm: 'tripImport.confirmationCode', reviewShows: 'ZX-900',
      });
      expect(control.props.maxLength).toBe(120);

      change(labelled(screen(), t('tripImport.confirmationCodeIfKnown')).control, '');
      await submit(form(screen()));
      expect(sent[1].fields.confirmationCode).toBeNull();
      expect(term(reviewOf(screen()), t('tripImport.confirmationCode'))).toBe('Not supplied');
    });

    it('CONTROL-CE3EE39D91C8 CONTROL-7A089210FD73 the "already booked" checkbox starts unticked and, once ticked, the reservation is previewed as confirmed by the user', async () => {
      const before = await pasted();
      const { label, control } = ticked(before, t('tripImport.iConfirmThisReservationIsAlready'));
      expect(text(label)).toBe('I confirm this reservation is already booked. This records my confirmation, not a provider verification.');
      expect(control.props.name).toBe('booked');
      expect(control.props.type).toBe('checkbox');
      expect(control.props.checked).toBe(false);

      await submit(form(before));
      expect(sent[0].fields.booked).toBe(false);
      expect(term(reviewOf(screen()), t('tripImport.bookingStatus'))).toBe('Not confirmed');

      tick(ticked(screen(), t('tripImport.iConfirmThisReservationIsAlready')).control, true);
      const after = screen();
      expect(ticked(after, t('tripImport.iConfirmThisReservationIsAlready')).control.props.checked).toBe(true);
      // The review was of an unbooked reservation, so it is withdrawn.
      expect(region(after, t('tripImport.reviewConfirmationImport'))).toBeUndefined();

      await submit(form(after));
      expect(sent[1].fields).toEqual({ ...SUGGESTED, booked: true });
      expect(term(reviewOf(screen()), t('tripImport.bookingStatus'))).toBe('Confirmed by you, not verified with provider');
    });

    it('CONTROL-132C1F879798 "Preview import" is the form\u2019s submit button, and it and every field are locked while the preview is loading', async () => {
      const tree = await pasted();
      const theForm = form(tree);
      const button = byName(theForm, t('tripImport.previewImport'), 'button');
      expect(button.props.type).toBe('submit');
      expect(button.props.disabled).toBe(false);
      expect(nodes(theForm.props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit')).toEqual([button]);
      expect(fieldset(tree).props.disabled).toBe(false);

      const release = held();
      const going = submit(theForm);
      await settle();
      const loading = screen();
      const busy = byName(loading, t('tripImport.previewImport'), 'button');
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);
      // The fieldset disables the title, the text, the six fields and both buttons in one go.
      expect(fieldset(loading).props.disabled).toBe(true);
      expect(nodes(fieldset(loading).props.children as ReactNode).filter((node) => node.type === 'input' || node.type === 'textarea')).toHaveLength(9);
      expect(region(loading, t('tripImport.reviewConfirmationImport'))).toBeUndefined();

      // A second press while it loads does not send a second request.
      await (form(loading).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
      expect(sent).toHaveLength(1);

      release();
      await going;
      const done = screen();
      expect(byName(done, t('tripImport.previewImport'), 'button').props.disabled).toBe(false);
      expect(fieldset(done).props.disabled).toBe(false);
      expect(reviewOf(done)).toBeTruthy();
    });
  });

  describe('the review', () => {
    it('CONTROL-51924F7F2103 the "Original source retained unchanged" disclosure holds the source text and its SHA-256 as the route recorded them', async () => {
      const review = reviewOf(await previewedScreen());
      const { details, summary } = disclosure(review, t('tripImport.originalSourceRetainedUnchanged'));
      expect(text(summary)).toBe('Original source retained unchanged');
      expect(text(nodes(details).find((node) => node.type === 'pre'))).toBe(SOURCE);
      expect(has(details, `SHA-256: ${'a'.repeat(64)}`)).toBe(true);
      expect(has(review, t('tripImport.savesOneReservationAndOne'))).toBe(true);
    });

    it('CONTROL-4465556C7C68 CONTROL-487BF51E4F91 the "I checked the source, time zone, and every field above" checkbox is what unlocks saving', async () => {
      const tree = await previewedScreen();
      const { label, control } = ticked(reviewOf(tree), t('tripImport.iCheckedTheSourceTimeZone'));
      expect(text(label)).toBe('I checked the source, time zone, and every field above.');
      expect(control.props.name).toBe('acknowledged');
      expect(control.props.type).toBe('checkbox');
      expect(control.props.checked).toBe(false);
      expect(control.props.disabled).toBe(false);
      expect(saveButton(tree).props.disabled).toBe(true);

      // Unticked, the save button does nothing even if it is pressed.
      await click(saveButton(tree));
      expect(sent.map((body) => body.action)).toEqual(['preview']);

      tick(control, true);
      const checked = screen();
      expect(ticked(reviewOf(checked), t('tripImport.iCheckedTheSourceTimeZone')).control.props.checked).toBe(true);
      expect(saveButton(checked).props.disabled).toBe(false);

      tick(ticked(reviewOf(checked), t('tripImport.iCheckedTheSourceTimeZone')).control, false);
      const unchecked = screen();
      expect(ticked(reviewOf(unchecked), t('tripImport.iCheckedTheSourceTimeZone')).control.props.checked).toBe(false);
      expect(saveButton(unchecked).props.disabled).toBe(true);
    });

    it('CONTROL-A4B0C60AC072 "Save reservation and itinerary entry" sends the reviewed preview back for saving and the receipt replaces the form', async () => {
      const tree = await acknowledgedScreen();
      const button = byName(reviewOf(tree), 'Save reservation and itinerary entry', 'button');
      expect(button).toBe(saveButton(tree));
      expect(button.props.type).toBe('button');

      await click(button);

      expect(sent).toHaveLength(2);
      const [asked, applied] = sent;
      expect(applied.action).toBe('apply');
      expect(applied.expected).toEqual(previewOf(asked));
      expect(applied.source).toEqual({ title: 'Travel confirmation', text: SOURCE });
      expect(applied.fields).toEqual(SUGGESTED);
      expect(applied.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(requests[1].url).toBe(URL);

      const done = screen();
      const receipt = receiptOf(done);
      expect(text(nodes(receipt).find((node) => node.type === 'h3'))).toBe(t('tripImport.reservationAndItineraryEntrySaved'));
      expect(term(receipt, t('tripImport.reservation'))).toBe('Fixture dinner');
      expect(term(receipt, t('tripImport.tripLocalTime'))).toBe('2026-09-20 18:30:00 (America/New_York)');
      expect(term(receipt, t('tripImport.requestReceipt'))).toBe(applied.requestId);
      expect(term(receipt, t('tripImport.savedAt'))).toBe(SAVED_AT);
      expect(term(receipt, t('tripImport.reservationRecord'))).toBe(RESERVATION);
      expect(term(receipt, t('tripImport.itineraryRecord'))).toBe(ITINERARY);
      // The form and the review are gone: there is nothing left to save twice.
      expect(nodes(done).some((node) => node.type === 'form')).toBe(false);
      expect(region(done, t('tripImport.reviewConfirmationImport'))).toBeUndefined();
    });

    it('CONTROL-A4B0C60AC072 the save button and the acknowledgement are locked while the save is in flight, and a second press sends nothing', async () => {
      const tree = await acknowledgedScreen();
      const release = held();
      const going = click(saveButton(tree));
      await settle();

      const saving = screen();
      expect(saveButton(saving).props.disabled).toBe(true);
      expect(saveButton(saving).props['data-loading']).toBe(true);
      expect(ticked(reviewOf(saving), t('tripImport.iCheckedTheSourceTimeZone')).control.props.disabled).toBe(true);
      expect(byName(reviewOf(saving), t('tripImport.discardReview'), 'button').props.disabled).toBe(true);
      expect(fieldset(saving).props.disabled).toBe(true);

      await click(saveButton(tree));
      // Discarding mid-save is refused too: the review stays until the route answers.
      await click(byName(reviewOf(tree), t('tripImport.discardReview'), 'button'));
      expect(sent.map((body) => body.action)).toEqual(['preview', 'apply']);
      expect(reviewOf(screen())).toBeTruthy();

      release();
      await going;
      expect(receiptOf(screen())).toBeTruthy();
    });

    it('CONTROL-A4B0C60AC072 a save the server cannot confirm keeps the review, renames the button "Retry saving this review", and the retry reuses the same request', async () => {
      const tree = await acknowledgedScreen();
      server = () => reply({ error: 'unavailable' }, 503);
      await click(saveButton(tree));

      const unsure = screen();
      expect(alertText(unsure)).toEqual(['Confirmation import is temporarily unavailable. A save cannot be confirmed; retry this same review to retrieve its receipt.']);
      expect(region(unsure, t('tripImport.confirmationImportReceipt'))).toBeUndefined();
      const retry = byName(reviewOf(unsure), 'Retry saving this review', 'button');
      expect(retry).toBe(saveButton(unsure));
      expect(retry.props.disabled).toBe(false);

      server = route;
      await click(retry);
      expect(sent.map((body) => body.action)).toEqual(['preview', 'apply', 'apply']);
      expect(sent[2].requestId).toBe(sent[1].requestId);
      expect(sent[2].expected).toEqual(sent[1].expected);
      const done = screen();
      expect(term(receiptOf(done), t('tripImport.requestReceipt'))).toBe(sent[1].requestId);
      expect(alertText(done)).toEqual([]);
    });

    it('CONTROL-A4B0C60AC072 a save the route refuses because the trip changed withdraws the review, says why, and shows no receipt', async () => {
      const tree = await acknowledgedScreen();
      server = () => reply({ error: 'conflict' }, 409);
      await click(saveButton(tree));

      const refused = screen();
      expect(alertText(refused)).toEqual(['The trip changed, needs date/timezone setup, or this source was already imported. Request a fresh preview after reviewing the trip.']);
      expect(region(refused, t('tripImport.reviewConfirmationImport'))).toBeUndefined();
      expect(region(refused, t('tripImport.confirmationImportReceipt'))).toBeUndefined();
      // What the user typed is still there to preview again.
      expect(value(refused, 'tripImport.reservationName')).toBe('Fixture dinner');
    });

    it('CONTROL-A4B0C60AC072 a receipt that does not match the review is not shown as saved', async () => {
      const tree = await acknowledgedScreen();
      server = (body) => reply({ preview: body.expected, applied: true, requestId: uuid('99'), appliedAt: SAVED_AT, reservationId: RESERVATION, itineraryItemId: ITINERARY });
      await click(saveButton(tree));

      const unsure = screen();
      expect(alertText(unsure)).toEqual(['The save result could not be confirmed. Retry this same review to retrieve its receipt; do not start a duplicate import.']);
      expect(region(unsure, t('tripImport.confirmationImportReceipt'))).toBeUndefined();
      expect(text(saveButton(unsure))).toBe('Retry saving this review');
    });

    it('CONTROL-E09FBF52DA1F "Discard review" removes the review without saving and keeps what was typed', async () => {
      const tree = await acknowledgedScreen();
      const button = byName(reviewOf(tree), t('tripImport.discardReview'), 'button');
      expect(text(button)).toBe('Discard review');
      expect(button.props.type).toBe('button');
      expect(button.props.disabled).toBe(false);

      await click(button);

      const after = screen();
      expect(region(after, t('tripImport.reviewConfirmationImport'))).toBeUndefined();
      expect(region(after, t('tripImport.confirmationImportReceipt'))).toBeUndefined();
      expect(sent.map((body) => body.action)).toEqual(['preview']);
      expect(value(after, 'tripImport.originalConfirmationText')).toBe(SOURCE);
      expect(value(after, 'tripImport.reservationName')).toBe('Fixture dinner');

      // A fresh preview starts unacknowledged: the old tick does not carry over.
      await submit(form(after));
      const again = screen();
      expect(ticked(reviewOf(again), t('tripImport.iCheckedTheSourceTimeZone')).control.props.checked).toBe(false);
      expect(saveButton(again).props.disabled).toBe(true);
    });
  });

  describe('the receipt', () => {
    async function receiptScreen(): Promise<ReactNode> {
      change(labelled(screen(), t('tripImport.sourceTitle')).control, 'Pier email');
      await click(saveButton(await acknowledgedScreen()));
      return screen();
    }

    it('CONTROL-A4A51372102D the "Retained original source" disclosure is titled with the source title and holds the saved text and its SHA-256', async () => {
      const receipt = receiptOf(await receiptScreen());
      const { details, summary } = disclosure(receipt, 'Retained original source: Pier email');
      expect(text(summary)).toBe(`${t('tripImport.retainedOriginalSource')} Pier email`);
      expect(text(nodes(details).find((node) => node.type === 'pre'))).toBe(SOURCE);
      expect(has(details, `SHA-256: ${'a'.repeat(64)}`)).toBe(true);
      expect(has(receipt, t('tripImport.theseAreHouseholdRecordsOfThe'))).toBe(true);
    });

    it('CONTROL-C1E34550D488 "Start another import" puts the empty form back without calling the route', async () => {
      const tree = await receiptScreen();
      const button = byName(receiptOf(tree), t('tripImport.startAnotherImport'), 'button');
      expect(text(button)).toBe('Start another import');
      expect(button.props.type).toBe('button');
      const before = sent.length;

      await click(button);

      const fresh = screen();
      expect(region(fresh, t('tripImport.confirmationImportReceipt'))).toBeUndefined();
      expect(sent).toHaveLength(before);
      expect(value(fresh, 'tripImport.sourceTitle')).toBe('Travel confirmation');
      expect(value(fresh, 'tripImport.originalConfirmationText')).toBe('');
      expect(value(fresh, 'tripImport.reservationName')).toBe('');
      expect(value(fresh, 'tripImport.reservationType')).toBe('reservation');
      expect(value(fresh, 'tripImport.locationIfKnown')).toBe('');
      expect(value(fresh, 'tripImport.dateAndTimeWithUtcOffset')).toBe('');
      expect(value(fresh, 'tripImport.partySizeIfKnown')).toBe('');
      expect(value(fresh, 'tripImport.confirmationCodeIfKnown')).toBe('');
      expect(ticked(fresh, t('tripImport.iConfirmThisReservationIsAlready')).control.props.checked).toBe(false);
      expect(has(fresh, t('tripImport.suggestedFieldEvidence'))).toBe(false);
      expect(alertText(fresh)).toEqual([]);
    });
  });
});
