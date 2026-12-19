// components/auto/accident-client.tsx — the Auto "accident help" screen
// (app/(app)/dashboard/auto/accident/page.tsx). It offers a 911 call link and,
// when the family has an active policy with a claims line, a call link to that
// line; then an AI assistant: pick a vehicle, tick "someone may be injured",
// describe what happened, and ask for step-by-step help from
// POST /api/ai/auto/accident.
//
// The REAL AccidentClient, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the network (fetch), the locale provider and
// the UI primitives (plain host elements). Card, the Home Field and
// vehicleLabel are real.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tables } from '@/lib/database.types';
import { byName, change, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);

const { AccidentClient } = await import('@/components/auto/accident-client');

type Vehicle = Tables<'vehicles'>;
const vehicle = (row: Partial<Vehicle> & { id: string }) => ({ nickname: null, year: null, make: null, model: null, ...row }) as unknown as Vehicle;
const CIVIC = vehicle({ id: 'veh-civic', year: 2019, make: 'Honda', model: 'Civic' });
const BUS = vehicle({ id: 'veh-bus', nickname: 'The Bus', year: 2008, make: 'Toyota', model: 'Sienna' });

const HELP = 'Get step-by-step help';
const SITUATION = 'Side-swiped on the 101 merge, mirror broken, other driver left.';

let fetchMock: ReturnType<typeof vi.fn>;

function screen(props: { vehicles?: Vehicle[]; claimsPhone?: string | null } = {}) {
  return render(h.hooks, createElement(AccidentClient, { vehicles: props.vehicles ?? [CIVIC, BUS], claimsPhone: props.claimsPhone ?? null }));
}

/** The <label> whose own text names it, and the one control inside it. */
function labelled(tree: ReactNode, label: string, type: string): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label' && text(node).includes(label));
  expect(labels).toHaveLength(1);
  const controls = nodes(labels[0]).filter((node) => node.type === type);
  expect(controls).toHaveLength(1);
  return controls[0];
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const sentBody = (call = 0) => JSON.parse(String((fetchMock.mock.calls[call][1] as RequestInit).body)) as Record<string, unknown>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the accident help screen', () => {
  it('CONTROL-A315CE61EA89 the Call 911 link is named and dials 911', () => {
    const tree = screen();
    expect(text(tree)).toContain('If anyone is hurt or in danger, call 911 first.');
    const call = byName(tree, 'Call 911', 'a');
    expect(call.props.href).toBe('tel:911');
    expect(nodes(tree).filter((node) => node.type === 'a' && node.props.href === 'tel:911')).toHaveLength(1);
  });

  it('CONTROL-C995E2971173 the Call insurance claims link dials the policy claims line, and is absent without one', () => {
    const withPolicy = screen({ claimsPhone: '+1-800-555-0199' });
    const claims = byName(withPolicy, 'Call insurance claims', 'a');
    expect(claims.props.href).toBe('tel:+1-800-555-0199');

    resetHookSlots(h.hooks);
    const without = screen({ claimsPhone: null });
    expect(text(without)).not.toContain('Call insurance claims');
    expect(nodes(without).filter((node) => node.type === 'a')).toHaveLength(1);
  });

  it('CONTROL-160502B47C1E the Vehicle select lists each vehicle by its label and sends the picked one', async () => {
    fetchMock.mockResolvedValue(reply(200, { text: 'RIGHT NOW: move to the shoulder.' }));
    let tree = screen();
    const select = labelled(tree, 'Vehicle', 'select');
    expect(select.props.value).toBe('');
    const options = nodes(select).filter((node) => node.type === 'option');
    expect(options.map((o) => [o.props.value, text(o)])).toEqual([['', '—'], ['veh-civic', '2019 Honda Civic'], ['veh-bus', 'The Bus']]);

    change(select, 'veh-bus');
    tree = screen();
    expect(labelled(tree, 'Vehicle', 'select').props.value).toBe('veh-bus');
    change(labelled(tree, 'What happened?', 'textarea'), SITUATION);
    tree = screen();
    await click(byName(tree, HELP, 'button'));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBody()).toMatchObject({ vehicleId: 'veh-bus', vehicleDesc: 'The Bus' });
  });

  it('CONTROL-FFBF38CB830A CONTROL-4D87B58999DE the Someone may be injured checkbox toggles and is sent as injuries', async () => {
    fetchMock.mockResolvedValue(reply(200, { text: 'Call 911 now.' }));
    let tree = screen();
    const box = labelled(tree, 'Someone may be injured', 'input');
    expect(box.props.type).toBe('checkbox');
    expect(box.props.checked).toBe(false);

    (box.props.onChange as (e: unknown) => void)({ target: { checked: true } });
    tree = screen();
    expect(labelled(tree, 'Someone may be injured', 'input').props.checked).toBe(true);

    change(labelled(tree, 'What happened?', 'textarea'), SITUATION);
    tree = screen();
    await click(byName(tree, HELP, 'button'));
    expect(sentBody()).toMatchObject({ injuries: true });
  });

  it('CONTROL-34B76897C094 the What happened textarea holds what was typed and is sent as the situation', async () => {
    fetchMock.mockResolvedValue(reply(200, { text: 'DOCUMENT: photograph the mirror.' }));
    let tree = screen({ claimsPhone: '+1-800-555-0199' });
    const area = labelled(tree, 'What happened?', 'textarea');
    expect(area.props.value).toBe('');
    expect(area.props.placeholder).toContain('Rear-ended at a red light');

    change(area, SITUATION);
    tree = screen({ claimsPhone: '+1-800-555-0199' });
    expect(labelled(tree, 'What happened?', 'textarea').props.value).toBe(SITUATION);
    await click(byName(tree, HELP, 'button'));

    expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/auto/accident');
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST');
    expect(sentBody()).toEqual({ vehicleId: null, vehicleDesc: '', situation: SITUATION, injuries: false, hasInsurance: true });
  });

  it('CONTROL-DF28FE1EBF0E the Get step-by-step help button waits for a description, shows its pending state, then the answer or the error', async () => {
    let tree = screen();
    const button = byName(tree, HELP, 'button');
    expect(button.props.disabled).toBe(true);

    // Whitespace alone is not a description.
    change(labelled(tree, 'What happened?', 'textarea'), '   ');
    tree = screen();
    expect(byName(tree, HELP, 'button').props.disabled).toBe(true);

    change(labelled(tree, 'What happened?', 'textarea'), SITUATION);
    tree = screen();
    expect(byName(tree, HELP, 'button').props.disabled).toBe(false);

    // Pending: the button is busy (disabled, loading) until the reply lands.
    let answer: (value: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { answer = resolve; }));
    const running = click(byName(tree, HELP, 'button'));
    tree = screen();
    expect(byName(tree, HELP, 'button').props.disabled).toBe(true);
    expect(byName(tree, HELP, 'button').props['data-loading']).toBe(true);
    answer(reply(200, { text: 'RIGHT NOW:\n1. Turn on hazards.' }));
    await running;
    tree = screen();
    expect(byName(tree, HELP, 'button').props['data-loading']).toBe(false);
    expect(text(tree)).toContain('1. Turn on hazards.');

    // The server's own error is shown, and the old answer is cleared.
    fetchMock.mockResolvedValueOnce(reply(429, { error: 'Too many accident assistant requests.' }));
    await click(byName(tree, HELP, 'button'));
    tree = screen();
    expect(text(tree)).toContain('Too many accident assistant requests.');
    expect(text(tree)).not.toContain('Turn on hazards.');

    // An error reply without a message falls back to the translated one.
    fetchMock.mockResolvedValueOnce(reply(500, {}));
    await click(byName(tree, HELP, 'button'));
    tree = screen();
    expect(text(tree)).toContain('Request failed.');
    expect(text(tree)).not.toContain('Too many accident assistant requests.');

    // A dropped connection says so.
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(tree, HELP, 'button'));
    tree = screen();
    expect(text(tree)).toContain('Network error.');
    expect(byName(tree, HELP, 'button').props.disabled).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('CONTROL-DF28FE1EBF0E an error reply that is not JSON (a gateway timeout page) says the request failed, not that the network did', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html><body>504 Gateway Timeout</body></html>', { status: 504, headers: { 'content-type': 'text/html' } }));
    let tree = screen();
    change(labelled(tree, 'What happened?', 'textarea'), SITUATION);
    tree = screen();
    await click(byName(tree, HELP, 'button'));
    tree = screen();
    expect(text(tree)).toContain('Request failed.');
    expect(text(tree)).not.toContain('Network error.');
    expect(byName(tree, HELP, 'button').props.disabled).toBe(false);
  });

  it('CONTROL-34B76897C094 the What happened textarea stops at the 1500 characters the assistant reads, instead of the rest being cut silently', () => {
    const area = labelled(screen(), 'What happened?', 'textarea');
    expect(area.props.maxLength).toBe(1500);
  });
});
