// components/guardian/call-history.tsx — the Guardian's communication log at
// /guardian/history. It is read-only: a search box, five filter chips, a row
// per call or text that expands to its details, and a link to the call's
// recording. Nothing here writes, so there is no server action and no role to
// refuse; the page that mounts it (app/(app)/guardian/history/page.tsx) reads
// the family's rows and refuses guests.
//
// The real CallHistory, rendered with tests/helpers/module-harness.tsx.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, change, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { CallHistory } = await import('@/components/guardian/call-history');

type Comm = Parameters<typeof CallHistory>[0]['communications'][number];

function comm(over: Partial<Comm> & Pick<Comm, 'id'>): Comm {
  return {
    comm_type: 'call_inbound',
    direction: 'inbound',
    from_number: null,
    to_number: null,
    from_name: null,
    body: null,
    summary: null,
    sentiment: null,
    trust_level_at_time: null,
    routing_mode_used: null,
    ai_decision_reason: null,
    scam_detected: false,
    scam_type: null,
    scam_confidence: null,
    call_duration_secs: null,
    call_recording_url: null,
    status: 'completed',
    // Noon UTC: the same calendar day in UTC, Los Angeles and Tokyo.
    started_at: '2026-12-18T12:00:00.000Z',
    ended_at: null,
    ...over,
  };
}

// Two days, five kinds. Every row's name is unique so a filter's effect is
// read off the screen by name.
const LOG: Comm[] = [
  comm({ id: 'c1', from_name: 'Grandma Rose', summary: 'Asked about Sunday lunch', trust_level_at_time: 'close_family', routing_mode_used: 'immediate_ring', call_duration_secs: 125, call_recording_url: 'https://media.example.test/rec/c1.mp3', started_at: '2026-12-18T12:00:00.000Z' }),
  comm({ id: 'c2', comm_type: 'sms_inbound', from_name: 'Dentist Office', body: 'Reminder: cleaning on Tuesday', started_at: '2026-12-18T11:00:00.000Z' }),
  comm({ id: 'c3', from_name: null, from_number: '+15551234567', summary: 'Claimed to be the IRS', scam_detected: true, scam_type: 'irs_scam', scam_confidence: 92, ai_decision_reason: 'Caller demanded gift cards', status: 'blocked', started_at: '2026-12-17T12:00:00.000Z' }),
  comm({ id: 'c4', comm_type: 'call_outbound', from_name: 'Plumber Joe', summary: 'Booked a visit', status: 'completed', started_at: '2026-12-17T10:00:00.000Z' }),
  comm({ id: 'c5', comm_type: 'whatsapp_inbound', from_name: 'Cousin Mia', body: 'Photos from the trip', status: 'blocked', started_at: '2026-12-17T09:00:00.000Z' }),
];

function screen(communications: Comm[] = LOG) {
  return render(h.hooks, createElement(CallHistory, { communications }));
}

/** The row toggle for a contact: the full-width button holding its name. */
function rowFor(tree: ReturnType<typeof screen>, name: string): Node {
  const rows = allByName(tree, new RegExp(name), 'button').filter((node) => String(node.props.className).includes('w-full'));
  expect(rows).toHaveLength(1);
  return rows[0];
}

function rowNames(tree: ReturnType<typeof screen>): string[] {
  const names = ['Grandma Rose', 'Dentist Office', '(555) 123-4567', 'Plumber Joe', 'Cousin Mia'];
  return names.filter((name) => nodes(tree).some((node) => node.type === 'button' && String(node.props.className).includes('w-full') && text(node).includes(name)));
}

function searchBox(tree: ReturnType<typeof screen>): Node {
  const inputs = nodes(tree).filter((node) => node.type === 'input');
  expect(inputs).toHaveLength(1);
  const box = inputs[0];
  expect(box.props.placeholder).toBe('Search history…');
  return box;
}

function chip(tree: ReturnType<typeof screen>, label: string): Node {
  const found = byName(tree, label, 'button');
  expect(String(found.props.className)).toContain('rounded-xl');
  return found;
}

const active = (node: Node) => String(node.props.className).split(/\s+/).includes('border-brand');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.timeZone = 'UTC';
});

describe('the Guardian call history', () => {
  it('groups the log under one heading per family day, newest first, with each row\'s time and duration', () => {
    const tree = screen();
    const headings = nodes(tree).filter((node) => node.type === 'p' && String(node.props.className).includes('uppercase tracking-wide')).map(text);
    expect(headings).toEqual(['Friday, December 18', 'Thursday, December 17']);
    expect(rowNames(tree)).toEqual(['Grandma Rose', 'Dentist Office', '(555) 123-4567', 'Plumber Joe', 'Cousin Mia']);
    const grandma = rowFor(tree, 'Grandma Rose');
    expect(text(grandma)).toContain('12:00 PM');
    expect(text(grandma)).toContain('2m 5s');
    expect(text(rowFor(tree, '4567'))).toContain('SCAM 92%');
  });

  it('CONTROL-4458DACB6925 the search box narrows the log to rows whose name, number, summary or text match what is typed', () => {
    let tree = screen();
    const box = searchBox(tree);
    expect(box.props.value).toBe('');

    change(box, 'TUESDAY');
    tree = screen();
    expect(searchBox(tree).props.value).toBe('TUESDAY');
    // Matched by the text body, case-insensitively.
    expect(rowNames(tree)).toEqual(['Dentist Office']);

    change(searchBox(tree), '555123');
    tree = screen();
    // Matched by the raw number, though the row shows it formatted.
    expect(rowNames(tree)).toEqual(['(555) 123-4567']);

    change(searchBox(tree), 'no such caller');
    tree = screen();
    expect(rowNames(tree)).toEqual([]);
    expect(has(tree, 'No communications match your filter.')).toBe(true);
    expect(has(tree, 'No calls or messages yet.')).toBe(false);

    change(searchBox(tree), '');
    tree = screen();
    expect(rowNames(tree)).toHaveLength(5);
  });

  it('says there are no calls yet, not that a filter hides them, when the log is empty', () => {
    const tree = screen([]);
    expect(has(tree, 'No calls or messages yet.')).toBe(true);
    expect(has(tree, 'No communications match your filter.')).toBe(false);
  });

  it('CONTROL-2E296EB2ABEC the filter chips show only calls, only texts, only scams, only blocked, or everything again', async () => {
    let tree = screen();
    const labels = nodes(tree).filter((node) => node.type === 'button' && !String(node.props.className).includes('w-full')).map(text);
    expect(labels).toEqual(['all', 'calls', 'sms', 'scams', 'blocked']);
    expect(active(chip(tree, 'all'))).toBe(true);

    await click(chip(tree, 'calls'));
    tree = screen();
    expect(rowNames(tree)).toEqual(['Grandma Rose', '(555) 123-4567', 'Plumber Joe']);
    expect(active(chip(tree, 'calls'))).toBe(true);
    expect(active(chip(tree, 'all'))).toBe(false);

    await click(chip(tree, 'sms'));
    tree = screen();
    expect(rowNames(tree)).toEqual(['Dentist Office']);

    await click(chip(tree, 'scams'));
    tree = screen();
    expect(rowNames(tree)).toEqual(['(555) 123-4567']);

    await click(chip(tree, 'blocked'));
    tree = screen();
    expect(rowNames(tree)).toEqual(['(555) 123-4567', 'Cousin Mia']);
    // The day with nothing left in it loses its heading too.
    expect(has(tree, 'Friday, December 18')).toBe(false);

    // A filter and a search together: blocked rows that mention the trip.
    change(searchBox(tree), 'trip');
    tree = screen();
    expect(rowNames(tree)).toEqual(['Cousin Mia']);
    change(searchBox(tree), '');

    await click(chip(screen(), 'all'));
    tree = screen();
    expect(rowNames(tree)).toHaveLength(5);
    expect(active(chip(tree, 'all'))).toBe(true);
  });

  it('CONTROL-EE566C07099A a row opens its details on a tap, closes on a second tap, and opening another row closes the first', async () => {
    let tree = screen();
    expect(has(tree, 'AI Reasoning')).toBe(false);

    const scam = rowFor(tree, '4567');
    expect(scam.type).toBe('button');
    await click(scam);
    tree = screen();
    expect(has(tree, 'Caller demanded gift cards')).toBe(true);
    expect(has(tree, 'IRS / Government Scam (92% confidence)')).toBe(true);
    expect(has(tree, 'Claimed to be the IRS')).toBe(true);

    await click(rowFor(tree, 'Grandma Rose'));
    tree = screen();
    expect(has(tree, 'Caller demanded gift cards')).toBe(false);
    expect(has(tree, '★★★★ Close Family')).toBe(true);
    expect(has(tree, 'Inbound Call')).toBe(true);

    await click(rowFor(tree, 'Grandma Rose'));
    tree = screen();
    expect(has(tree, '★★★★ Close Family')).toBe(false);

    // A text with no summary shows its message under the Message label.
    await click(rowFor(tree, 'Dentist Office'));
    tree = screen();
    expect(has(tree, 'Message')).toBe(true);
    expect(text(tree).match(/Reminder: cleaning on Tuesday/g)).toHaveLength(2);
  });

  it('CONTROL-A52A0BC3D13A the Play Recording link opens the call\'s recording in a new tab, safely', async () => {
    let tree = screen();
    expect(allByName(tree, /Play Recording/, 'a')).toHaveLength(0);
    await click(rowFor(tree, 'Grandma Rose'));
    tree = screen();
    const link = byName(tree, /Play Recording/, 'a');
    expect(link.props.href).toBe('https://media.example.test/rec/c1.mp3');
    expect(link.props.target).toBe('_blank');
    expect(link.props.rel).toBe('noopener noreferrer');

    // A row with no recording offers no link.
    await click(rowFor(tree, 'Plumber Joe'));
    tree = screen();
    expect(allByName(tree, /Play Recording/, 'a')).toHaveLength(0);
  });

  it('files a call under the FAMILY\'s day, the same day its printed time belongs to, whatever zone the device is in', () => {
    // 12:00 UTC on 18 December is 02:00 on 19 December at UTC+14. Every device
    // zone the suite runs in (UTC, Los Angeles, Tokyo) still calls it the 18th.
    h.timeZone = 'Pacific/Kiritimati';
    const tree = screen([comm({ id: 'k1', from_name: 'Night Owl', summary: 'Late call', started_at: '2026-12-18T12:00:00.000Z' })]);
    const headings = nodes(tree).filter((node) => node.type === 'p' && String(node.props.className).includes('uppercase tracking-wide')).map(text);
    expect(text(rowFor(tree, 'Night Owl'))).toContain('02:00 AM');
    expect(headings).toEqual(['Saturday, December 19']);
  });

  it('draws no Play Recording link for a recording address that is not a web link', async () => {
    let tree = screen([comm({ id: 'u1', from_name: 'Odd Caller', summary: 'Strange recording', call_recording_url: 'javascript:alert(1)' })]);
    await click(rowFor(tree, 'Odd Caller'));
    tree = screen([comm({ id: 'u1', from_name: 'Odd Caller', summary: 'Strange recording', call_recording_url: 'javascript:alert(1)' })]);
    // The row is open (its details show) but no dead, href-less link is drawn.
    expect(has(tree, 'Strange recording')).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);
    expect(has(tree, 'Play Recording')).toBe(false);
  });
});
