import { describe, expect, it } from 'vitest';
import {
  LINK_NOT_USABLE, MAX_OUTSIDE_GUESTS_PER_EVENT, RSVP_BASE_URL,
  addOutsideGuest, approveOutsideInvite, foldIcsLine, hashToken, icsForEvent, mintRsvpToken,
  readInviteByToken, rsvpByToken,
} from '@/lib/family-os/kin/outside';
import { InMemoryKinStore } from '@/lib/family-os/kin/store';
import type { SharedEvent } from '@/lib/family-os/kin/types';

const HOST = 'fam-host';
const OTHER = 'fam-other';
const NOW = new Date('2027-03-01T12:00:00Z');
const START = '2027-03-10T18:00:00Z';
const END = '2027-03-10T21:00:00Z';

function sharedEvent(overrides: Partial<SharedEvent> = {}): SharedEvent {
  const slot = { startsAt: START, endsAt: END, label: 'Wednesday, March 10, 1:00 PM to 4:00 PM' };
  return {
    id: 'evt-1',
    hostFamilyId: HOST,
    hostName: 'The Example family',
    title: 'Birthday party',
    audience: 'everyone',
    durationMin: 180,
    candidateSlots: [slot],
    chosenSlot: slot,
    state: 'invited',
    guests: [],
    outsideGuests: [],
    extras: { potluck: [{ id: 'p1', label: 'Salad', taken: false, claimedByFamilyId: null }], gifts: [], carpool: { offers: [], requests: [] } },
    note: '',
    answerBy: '2027-03-05T00:00:00Z',
    rsvpBy: '2027-03-08T00:00:00Z',
    createdByMemberId: 'parent-a',
    createdAt: '2027-02-20T00:00:00Z',
    remindersSent: [],
    ...overrides,
  };
}

async function setup(overrides: Partial<SharedEvent> = {}) {
  const store = new InMemoryKinStore();
  await store.insertSharedEvent(sharedEvent(overrides));
  return store;
}

let seq = 0;
function addInput(extra: Partial<Parameters<typeof addOutsideGuest>[1]> = {}) {
  seq += 1;
  return {
    hostFamilyId: HOST,
    eventId: 'evt-1',
    name: 'Guest One',
    channel: 'email' as const,
    address: `guest${seq}@example.com`,
    hostName: 'the Example family',
    tz: 'America/New_York',
    now: NOW,
    id: `og-${seq}`,
    ...extra,
  };
}

async function addAndApprove(store: InMemoryKinStore, extra: Partial<Parameters<typeof addOutsideGuest>[1]> = {}) {
  const added = await addOutsideGuest(store, addInput(extra));
  if (!added.ok) throw new Error(added.reason);
  const approved = await approveOutsideInvite(store, {
    hostFamilyId: HOST, eventId: 'evt-1', guestId: added.guest.id,
    approvedByMemberId: 'parent-a', managerIds: ['parent-a'], mode: 'demo', now: NOW,
  });
  if (!approved.ok) throw new Error(approved.reason);
  return added;
}

describe('RSVP tokens', () => {
  it('are 32 random bytes in base64url with a SHA-256 hex hash', () => {
    const a = mintRsvpToken();
    const b = mintRsvpToken();
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(a.token, 'base64url')).toHaveLength(32);
    expect(a.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.tokenHash).toBe(hashToken(a.token));
    expect(a.token).not.toBe(b.token);
  });
});

describe('addOutsideGuest', () => {
  it('stores the guest as a draft with only the token hash, and returns the link and invite text', async () => {
    const store = await setup();
    const result = await addOutsideGuest(store, addInput({ name: '  Guest One  ', address: ' Guest.One@Example.COM ' }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.link).toBe(`${RSVP_BASE_URL}/${result.token}`);
    expect(result.link.startsWith('https://bubaly.com/rsvp/')).toBe(true);

    const saved = (await store.getSharedEvent(HOST, 'evt-1'))!.outsideGuests[0];
    expect(saved.name).toBe('Guest One');
    expect(saved.address).toBe('guest.one@example.com');
    expect(saved.delivery).toBe('draft');
    expect(saved.tokenHash).toBe(hashToken(result.token));
    expect(JSON.stringify(await store.listSharedEvents(HOST))).not.toContain(result.token);

    expect(result.draft).toContain('Hi Guest One');
    expect(result.draft).toContain('The Example family would love');
    expect(result.draft).toContain('Birthday party');
    expect(result.draft).toContain('Wednesday, March 10, 1:00 PM to 4:00 PM'); // America/New_York (EST)
    expect(result.draft).toContain(result.link);
    expect(result.draft).toContain('without making an account');
    expect(result.draft).not.toContain('guest.one@example.com');
    expect(result.draft).not.toContain(HOST);
  });

  it('writes the time in the time zone it is given', async () => {
    const store = await setup();
    const result = await addOutsideGuest(store, addInput({ tz: 'Europe/London' }));
    expect(result.ok && result.draft).toContain('6:00 PM to 9:00 PM');
  });

  it('expires the token a day after the event ends, or 30 days from now if sooner', async () => {
    const store = await setup();
    const soon = await addOutsideGuest(store, addInput());
    expect(soon.ok && soon.guest.tokenExpiresAt).toBe('2027-03-11T21:00:00.000Z');

    const far = '2027-09-01T18:00:00Z';
    const store2 = await setup({ chosenSlot: { startsAt: far, endsAt: '2027-09-01T20:00:00Z', label: 'later' } });
    const capped = await addOutsideGuest(store2, addInput());
    expect(capped.ok && capped.guest.tokenExpiresAt).toBe('2027-03-31T12:00:00.000Z');
  });

  it('validates the name, email, phone and time zone', async () => {
    const store = await setup();
    expect((await addOutsideGuest(store, addInput({ name: '   ' }))).ok).toBe(false);
    expect((await addOutsideGuest(store, addInput({ name: 'x'.repeat(81) }))).ok).toBe(false);
    expect((await addOutsideGuest(store, addInput({ name: 'Bad\u0007Name' }))).ok).toBe(false);
    expect((await addOutsideGuest(store, addInput({ address: 'not-an-email' }))).ok).toBe(false);
    expect((await addOutsideGuest(store, addInput({ address: 'a@b' }))).ok).toBe(false);
    expect((await addOutsideGuest(store, addInput({ address: 'a..b@example.com' }))).ok).toBe(false);
    expect((await addOutsideGuest(store, addInput({ channel: 'sms', address: '5551234567' }))).ok).toBe(false);
    expect((await addOutsideGuest(store, addInput({ channel: 'sms', address: '+1234567' }))).ok).toBe(false);
    expect((await addOutsideGuest(store, addInput({ channel: 'sms', address: '+1234567890123456' }))).ok).toBe(false);
    expect((await addOutsideGuest(store, addInput({ tz: 'Not/AZone' }))).ok).toBe(false);
    const sms = await addOutsideGuest(store, addInput({ channel: 'sms', address: '+1 (555) 010-0199' }));
    expect(sms.ok && sms.guest.address).toBe('+15550100199');
    expect((await store.getSharedEvent(HOST, 'evt-1'))!.outsideGuests).toHaveLength(1);
  });

  it('refuses a cancelled event or one without a chosen time', async () => {
    const cancelled = await setup({ state: 'cancelled' });
    expect((await addOutsideGuest(cancelled, addInput())).ok).toBe(false);
    const unlocked = await setup({ chosenSlot: null, state: 'polling' });
    const result = await addOutsideGuest(unlocked, addInput());
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(/time/i);
  });

  it('refuses another family’s event', async () => {
    const store = await setup();
    const result = await addOutsideGuest(store, addInput({ hostFamilyId: OTHER }));
    expect(result.ok).toBe(false);
  });

  it('refuses the same address twice on one event', async () => {
    const store = await setup();
    expect((await addOutsideGuest(store, addInput({ address: 'same@example.com' }))).ok).toBe(true);
    const again = await addOutsideGuest(store, addInput({ address: 'SAME@example.com ' }));
    expect(again.ok).toBe(false);
    expect(!again.ok && again.reason).toMatch(/already invited/);
  });

  it(`caps an event at ${MAX_OUTSIDE_GUESTS_PER_EVENT} outside guests`, async () => {
    const store = await setup();
    for (let i = 0; i < MAX_OUTSIDE_GUESTS_PER_EVENT; i += 1) {
      expect((await addOutsideGuest(store, addInput())).ok).toBe(true);
    }
    const over = await addOutsideGuest(store, addInput());
    expect(over.ok).toBe(false);
    expect((await store.getSharedEvent(HOST, 'evt-1'))!.outsideGuests).toHaveLength(MAX_OUTSIDE_GUESTS_PER_EVENT);
  });
});

describe('approveOutsideInvite', () => {
  it('only lets a manager approve', async () => {
    const store = await setup();
    const added = await addOutsideGuest(store, addInput());
    if (!added.ok) throw new Error(added.reason);
    const result = await approveOutsideInvite(store, {
      hostFamilyId: HOST, eventId: 'evt-1', guestId: added.guest.id,
      approvedByMemberId: 'kid-1', managerIds: ['parent-a'], mode: 'live', now: NOW,
    });
    expect(result.ok).toBe(false);
    expect((await store.getSharedEvent(HOST, 'evt-1'))!.outsideGuests[0].delivery).toBe('draft');
  });

  it('in demo mode records it and says plainly that nothing went out', async () => {
    const store = await setup();
    const added = await addOutsideGuest(store, addInput());
    if (!added.ok) throw new Error(added.reason);
    const result = await approveOutsideInvite(store, {
      hostFamilyId: HOST, eventId: 'evt-1', guestId: added.guest.id,
      approvedByMemberId: 'parent-a', managerIds: ['parent-a'], mode: 'demo', now: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.guest.delivery).toBe('demo_recorded');
    expect(result.message).toMatch(/no email or text went out/i);
    expect(result.message).not.toMatch(/\bsent\b/i);
  });

  it('in live mode queues it without claiming it was sent', async () => {
    const store = await setup();
    const added = await addOutsideGuest(store, addInput({ channel: 'sms', address: '+15550100100' }));
    if (!added.ok) throw new Error(added.reason);
    const result = await approveOutsideInvite(store, {
      hostFamilyId: HOST, eventId: 'evt-1', guestId: added.guest.id,
      approvedByMemberId: 'parent-a', managerIds: ['parent-a'], mode: 'live', now: NOW,
    });
    expect(result.ok && result.guest.delivery).toBe('approved');
    expect(result.ok && result.message).toMatch(/queued/);
    expect(result.ok && result.message).toMatch(/has not gone out yet/);
    expect((await store.getSharedEvent(HOST, 'evt-1'))!.outsideGuests[0].delivery).toBe('approved');
  });
});

describe('readInviteByToken', () => {
  it('shows only the minimum an outside guest needs', async () => {
    const store = await setup();
    const added = await addAndApprove(store, { name: 'Guest One' });
    await addAndApprove(store, { name: 'Guest Two', address: 'two@example.com' });
    const view = await readInviteByToken(store, added.token, NOW, () => 'The Example family');
    expect(view).toEqual({
      ok: true,
      title: 'Birthday party',
      hostLabel: 'The Example family',
      slot: { startsAt: START, endsAt: END, label: 'Wednesday, March 10, 1:00 PM to 4:00 PM' },
      guestName: 'Guest One',
      answered: false,
    });
    const text = JSON.stringify(view);
    for (const leak of ['Guest Two', 'two@example.com', 'example.com', HOST, 'Salad', 'evt-1', 'og-']) {
      expect(text).not.toContain(leak);
    }
  });

  it('names the host by the event\'s host name, or neutrally when it has none', async () => {
    const store = await setup();
    const added = await addAndApprove(store);
    const view = await readInviteByToken(store, added.token, NOW);
    expect(view.ok && view.hostLabel).toBe('The Example family');
    const unnamed = await readInviteByToken(store, added.token, NOW, () => null);
    expect(unnamed.ok && unnamed.hostLabel).toBe('Your host');
  });

  it('gives unknown, malformed, expired, unapproved and cancelled links the same answer', async () => {
    const store = await setup();
    const live = await addAndApprove(store);
    const draftOnly = await addOutsideGuest(store, addInput());
    if (!draftOnly.ok) throw new Error(draftOnly.reason);

    const unknown = await readInviteByToken(store, mintRsvpToken().token, NOW);
    const malformed = await readInviteByToken(store, 'abc', NOW);
    const expired = await readInviteByToken(store, live.token, new Date('2027-03-11T21:00:00Z'));
    const unapproved = await readInviteByToken(store, draftOnly.token, NOW);

    const event = (await store.getSharedEvent(HOST, 'evt-1'))!;
    await store.saveSharedEvent({ ...event, state: 'cancelled' });
    const cancelled = await readInviteByToken(store, live.token, NOW);

    for (const result of [unknown, malformed, expired, unapproved, cancelled]) {
      expect(result).toEqual({ ok: false, reason: LINK_NOT_USABLE });
    }
  });

  it('cannot be opened with the stored hash in place of the token', async () => {
    const store = await setup();
    const added = await addAndApprove(store);
    const result = await readInviteByToken(store, added.guest.tokenHash, NOW);
    expect(result.ok).toBe(false);
  });
});

describe('rsvpByToken', () => {
  it('records the answer on that guest only and marks it answered', async () => {
    const store = await setup();
    const one = await addAndApprove(store, { name: 'Guest One' });
    await addAndApprove(store, { name: 'Guest Two' });
    const before = (await store.getSharedEvent(HOST, 'evt-1'))!;

    const result = await rsvpByToken(store, { token: one.token, answer: 'yes', adults: 2, kids: 1, note: '  Arriving late  ', now: NOW });
    expect(result.ok).toBe(true);
    expect(result.ok && result.message).toMatch(/saved/);

    const after = (await store.getSharedEvent(HOST, 'evt-1'))!;
    expect(after.outsideGuests[0].rsvp).toEqual({ answer: 'yes', adults: 2, kids: 1, names: [], note: 'Arriving late' });
    expect(after.outsideGuests[1]).toEqual(before.outsideGuests[1]);
    expect(after.guests).toEqual(before.guests);
    expect(after.extras).toEqual(before.extras);
    expect(after.state).toBe(before.state);

    const view = await readInviteByToken(store, one.token, NOW);
    expect(view.ok && view.answered).toBe(true);
  });

  it('replaces an earlier answer and says it was updated', async () => {
    const store = await setup();
    const added = await addAndApprove(store);
    await rsvpByToken(store, { token: added.token, answer: 'yes', adults: 1, kids: 0, now: NOW });
    const again = await rsvpByToken(store, { token: added.token, answer: 'no', adults: 3, kids: 2, note: 'Sorry', now: NOW });
    expect(again.ok && again.message).toMatch(/updated/);
    const guest = (await store.getSharedEvent(HOST, 'evt-1'))!.outsideGuests[0];
    expect(guest.rsvp).toEqual({ answer: 'no', adults: 0, kids: 0, names: [], note: 'Sorry' });
  });

  it('validates counts and the note', async () => {
    const store = await setup();
    const added = await addAndApprove(store);
    const base = { token: added.token, now: NOW };
    expect((await rsvpByToken(store, { ...base, answer: 'yes', adults: 0, kids: 0 })).ok).toBe(false);
    expect((await rsvpByToken(store, { ...base, answer: 'yes', adults: 21, kids: 0 })).ok).toBe(false);
    expect((await rsvpByToken(store, { ...base, answer: 'yes', adults: -1, kids: 2 })).ok).toBe(false);
    expect((await rsvpByToken(store, { ...base, answer: 'yes', adults: 1.5, kids: 0 })).ok).toBe(false);
    expect((await rsvpByToken(store, { ...base, answer: 'yes', adults: 1, kids: 0, note: 'x'.repeat(501) })).ok).toBe(false);
    expect((await rsvpByToken(store, { ...base, answer: 'banana' as 'yes', adults: 1, kids: 0 })).ok).toBe(false);
    expect((await store.getSharedEvent(HOST, 'evt-1'))!.outsideGuests[0].rsvp).toBeNull();

    const ok = await rsvpByToken(store, { ...base, answer: 'maybe', adults: 1, kids: 0, note: 'Line one\nline\u0000two\u202e ' });
    expect(ok.ok).toBe(true);
    expect((await store.getSharedEvent(HOST, 'evt-1'))!.outsideGuests[0].rsvp?.note).toBe('Line one linetwo');
  });

  it('refuses after the link expires or the event is cancelled, revealing nothing', async () => {
    const store = await setup();
    const added = await addAndApprove(store);
    const late = await rsvpByToken(store, { token: added.token, answer: 'yes', adults: 1, kids: 0, now: new Date('2027-03-12T00:00:00Z') });
    expect(late).toEqual({ ok: false, reason: LINK_NOT_USABLE });

    const event = (await store.getSharedEvent(HOST, 'evt-1'))!;
    await store.saveSharedEvent({ ...event, state: 'cancelled' });
    const cancelled = await rsvpByToken(store, { token: added.token, answer: 'yes', adults: 1, kids: 0, now: NOW });
    expect(cancelled).toEqual({ ok: false, reason: LINK_NOT_USABLE });

    const unknown = await rsvpByToken(store, { token: mintRsvpToken().token, answer: 'yes', adults: 1, kids: 0, now: NOW });
    expect(unknown).toEqual({ ok: false, reason: LINK_NOT_USABLE });
    expect((await store.getSharedEvent(HOST, 'evt-1'))!.outsideGuests[0].rsvp).toBeNull();
  });
});

describe('icsForEvent', () => {
  const base = { uid: 'evt-1@bubaly.com', title: 'Birthday party', startsAt: START, endsAt: END, now: NOW };

  it('builds a VCALENDAR with CRLF endings and UTC times', () => {
    const ics = icsForEvent({ ...base, description: 'Bring a towel' });
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    const lines = ics.split('\r\n');
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('VERSION:2.0');
    expect(lines).toContain('PRODID:-//Bubaly//Linked families//EN');
    expect(lines).toContain('BEGIN:VEVENT');
    expect(lines).toContain('UID:evt-1@bubaly.com');
    expect(lines).toContain('DTSTAMP:20270301T120000Z');
    expect(lines).toContain('DTSTART:20270310T180000Z');
    expect(lines).toContain('DTEND:20270310T210000Z');
    expect(lines).toContain('SUMMARY:Birthday party');
    expect(lines).toContain('DESCRIPTION:Bring a towel');
    expect(lines.at(-2)).toBe('END:VCALENDAR');
  });

  it('escapes commas, semicolons, backslashes and newlines', () => {
    const ics = icsForEvent({ ...base, title: 'Cake, games; fun', description: 'Line one\r\nLine two\\end' });
    expect(ics).toContain('SUMMARY:Cake\\, games\\; fun');
    expect(ics).toContain('DESCRIPTION:Line one\\nLine two\\\\end');
  });

  it('leaves out an empty description', () => {
    expect(icsForEvent(base)).not.toContain('DESCRIPTION');
  });

  it('folds lines at 75 octets without splitting a character', () => {
    const ics = icsForEvent({ ...base, description: 'é'.repeat(100) + 'a'.repeat(100) });
    for (const line of ics.split('\r\n')) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    }
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain(`DESCRIPTION:${'é'.repeat(100)}${'a'.repeat(100)}`);
    expect(ics).not.toContain('\uFFFD');
  });

  it('does not fold short lines', () => {
    expect(foldIcsLine('SUMMARY:short')).toBe('SUMMARY:short');
    const exactly75 = 'X'.repeat(75);
    expect(foldIcsLine(exactly75)).toBe(exactly75);
    expect(foldIcsLine('X'.repeat(76))).toBe(`${'X'.repeat(75)}\r\n X`);
  });

  it('refuses an invalid or backwards time', () => {
    expect(() => icsForEvent({ ...base, startsAt: 'nope' })).toThrow();
    expect(() => icsForEvent({ ...base, endsAt: START })).toThrow();
  });
});
