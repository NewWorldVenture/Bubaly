// components/app/command-bar.tsx — the ⌘K command bar every signed-in page
// carries (components/app/app-shell.tsx mounts it). Its controls: the scrim
// that closes it, the dialog that takes ↑/↓/Enter, the command input, the mic
// that fills the input by voice, and one button per ranked result (a page, a
// household record, "see all results", a capture, or "Ask Bubaly").
//
// The REAL CommandBar, rendered with tests/helpers/module-harness.tsx, with the
// real ranking (lib/command-bar/route), the real capture writer
// (lib/capture/save) against an in-memory database, and the real
// submitAIRequest client. Only boundaries are replaced: the record-search
// server action, the router, the network (fetch), the browser window and
// document, the toast host, the locale provider, and the mic (speech
// recognition).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

// The browser the bar touches: the window's keydown listeners (⌘K), the
// document's body and focus, and the toasts the host would show.
const env = vi.hoisted(() => {
  const keydown = new Set<(event: unknown) => void>();
  const windowStub = {
    addEventListener: (type: string, listener: (event: unknown) => void) => { if (type === 'keydown') keydown.add(listener); },
    removeEventListener: (type: string, listener: (event: unknown) => void) => { if (type === 'keydown') keydown.delete(listener); },
  };
  const documentStub = {
    activeElement: null as unknown,
    body: { style: {} as Record<string, string> },
    addEventListener() {},
    removeEventListener() {},
  };
  vi.stubGlobal('window', windowStub);
  vi.stubGlobal('document', documentStub);
  return {
    keydown,
    documentStub,
    router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
    pathname: '/dashboard/meals',
    search: vi.fn(),
    toasts: [] as { tone: string; message: string; action?: { label: string; onClick: () => void } }[],
  };
});

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('react-dom', async (original) => ({ ...await original<object>(), createPortal: (node: unknown) => node }));
vi.mock('next/navigation', () => ({ useRouter: () => env.router, usePathname: () => env.pathname }));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/dashboard/search/actions', () => ({ searchRecordsAction: env.search }));
vi.mock('@/components/ui/toast', () => {
  type Action = { label: string; onClick: () => void };
  const push = (tone: string) => (message: string, action?: Action) => { env.toasts.push({ tone, message, action }); };
  const api = {
    success: push('success'),
    error: push('error'),
    toast: (message: string, tone = 'info', action?: Action) => { env.toasts.push({ tone, message, action }); },
  };
  return { useToast: () => api };
});
// The mic is speech recognition: a plain button carrying the props the bar hands it.
vi.mock('@/components/voice/mic-button', async () => {
  const { createElement: el } = await import('react');
  return {
    MicButton: (props: { disabled?: boolean; size?: string; onTranscript: (s: string) => void; onError?: (m: string | null) => void }) =>
      el('button', { type: 'button', 'aria-label': 'Speak a command', 'data-mic': true, disabled: Boolean(props.disabled), onTranscript: props.onTranscript, onError: props.onError, 'data-size': props.size }),
  };
});

const { CommandBar } = await import('@/components/app/command-bar');

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const FAMILY_ID = '0f0f0f0f-0000-4000-8000-000000000001';
const LIST_ID = '1a1a1a1a-0000-4000-8000-000000000001';
const fetchMock = vi.fn();
let db: ReturnType<typeof createInMemorySupabase>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  env.keydown.clear();
  env.toasts.length = 0;
  env.router.push.mockReset();
  env.pathname = '/dashboard/meals';
  env.search.mockReset().mockResolvedValue({ ok: true, records: [], partial: [], withheld: [] });
  env.documentStub.body.style = {};
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  db.seed('grocery_lists', [{ id: LIST_ID, family_id: FAMILY_ID, name: 'Shopping List', is_archived: false, archived_at: null }]);
  h.db = db;
  h.timeZone = 'UTC';
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
// The harness runs effects but not their cleanups, so a record lookup a case
// scheduled is let fire here rather than inside the next case.
afterEach(async () => { await wait(260); vi.restoreAllMocks(); });

const element = createElement(CommandBar);
const screen = () => render(h.hooks, element);

/** ⌘K, the way the window listener receives it. */
function pressCmdK() {
  const preventDefault = vi.fn();
  for (const listener of [...env.keydown]) listener({ key: 'k', metaKey: true, ctrlKey: false, preventDefault });
  return preventDefault;
}

function openBar(): ReactNode {
  screen();
  expect(pressCmdK()).toHaveBeenCalled();
  return screen();
}

const dialogOf = (tree: ReactNode) => {
  const found = nodes(tree).filter((n) => n.props.role === 'dialog');
  expect(found).toHaveLength(1);
  return found[0];
};
const inputOf = (tree: ReactNode) => {
  const found = nodes(tree).filter((n) => n.type === 'input');
  expect(found).toHaveLength(1);
  expect(found[0].props['aria-label']).toBe('Command input');
  return found[0];
};
const micOf = (tree: ReactNode) => {
  const found = nodes(tree).filter((n) => n.props['data-mic'] === true);
  expect(found).toHaveLength(1);
  return found[0];
};
const resultButtons = (tree: ReactNode): Node[] => nodes(tree).filter((n) => n.type === 'button' && n.props['data-mic'] !== true);
/** A row's own label: the truncating span, without a record's kind and date. */
const labelOf = (button: Node) => text(nodes(button).find((n) => n.type === 'span' && String(n.props.className).includes('truncate')));
const resultNamed = (tree: ReactNode, label: string) => {
  const found = resultButtons(tree).filter((b) => labelOf(b) === label);
  expect(found).toHaveLength(1);
  return found[0];
};
const activeIndex = (tree: ReactNode) => resultButtons(tree).findIndex((b) => String(b.props.className).includes('bg-elevated'));

function type(value: string): ReactNode {
  const tree = screen();
  (inputOf(tree).props.onChange as (e: unknown) => void)({ target: { value } });
  return screen();
}

/** A click, and everything it started (the handler is fire-and-forget). */
async function press(node: Node): Promise<void> {
  (node.props.onClick as () => unknown)();
  for (let i = 0; i < 10; i++) await settle();
}


/** A 202 from POST /api/ai/requests. */
const accepted = (data: Record<string, unknown>) => ({ ok: true, status: 202, headers: new Headers(), json: async () => data });
const WARRANTY = { kind: 'warranty' as const, id: 'w-1', title: 'Furnace warranty', href: '/dashboard/home/warranties', occurredAt: '2027-03-01', score: 40 };

describe('the command bar', () => {
  it('CONTROL-10E0D346A43D the scrim behind the bar closes it with one click', () => {
    // Closed on mount: nothing on screen until ⌘K.
    expect(screen()).toBeNull();
    const tree = openBar();
    dialogOf(tree);
    expect(env.documentStub.body.style.overflow).toBe('hidden');

    const scrims = nodes(tree).filter((n) => n.type === 'div' && String(n.props.className).includes('overlay-scrim'));
    expect(scrims).toHaveLength(1);
    // Decoration for assistive technology: the dialog's Escape is the keyboard way out.
    expect(scrims[0].props['aria-hidden']).toBe(true);
    (scrims[0].props.onClick as () => void)();
    expect(screen()).toBeNull();
  });

  it('CONTROL-07ECE0524409 the dialog is a named modal whose arrow keys move the highlight and Enter runs the highlighted result', () => {
    openBar();
    let tree = type('pets');
    const dialog = dialogOf(tree);
    expect(dialog.props['aria-modal']).toBe('true');
    expect(dialog.props['aria-label']).toBe('Command bar');
    expect(resultButtons(tree).map(labelOf)).toEqual(['Pets', 'See all results for “pets”', 'Ask Bubaly: “pets”']);
    expect(activeIndex(tree)).toBe(0);

    const key = (k: string) => {
      const preventDefault = vi.fn();
      (dialogOf(screen()).props.onKeyDown as (e: unknown) => void)({ key: k, preventDefault });
      expect(preventDefault).toHaveBeenCalled();
      return screen();
    };
    tree = key('ArrowDown');
    expect(activeIndex(tree)).toBe(1);
    tree = key('ArrowDown');
    tree = key('ArrowDown');
    // Stops at the last row rather than wrapping off the list.
    expect(activeIndex(tree)).toBe(2);
    tree = key('ArrowUp');
    expect(activeIndex(tree)).toBe(1);

    // Enter runs the highlighted row (the search page), not the first one (Pets).
    key('Enter');
    expect(env.router.push).toHaveBeenCalledTimes(1);
    expect(env.router.push).toHaveBeenCalledWith('/dashboard/search?q=pets');
    expect(screen()).toBeNull();
  });

  it('CONTROL-69D6C60F8A7F the command input takes what is typed, ranks it, and looks up matching household records', async () => {
    let tree = openBar();
    const input = inputOf(tree);
    expect(input.props.placeholder).toBe('Search, add a task, or ask anything…');
    expect(input.props.value).toBe('');
    expect(text(tree)).toContain('Jump to a page, capture a task/note/event, or ask Bubaly.');
    expect(resultButtons(tree)).toHaveLength(0);

    env.search.mockResolvedValue({ ok: true, records: [WARRANTY], partial: [], withheld: [] });
    tree = type('  furnace warranty ');
    expect(inputOf(tree).props.value).toBe('  furnace warranty ');
    // Debounced: nothing asked on the keystroke itself.
    expect(env.search).not.toHaveBeenCalled();
    await wait(300);
    expect(env.search).toHaveBeenCalledTimes(1);
    expect(env.search).toHaveBeenCalledWith('furnace warranty');
    tree = screen();
    const row = resultNamed(tree, 'Furnace warranty');
    expect(text(row)).toContain('Warranty');
    expect(text(row)).toContain('2027-03-01');

    // Opening the record goes to the page that shows it.
    (row.props.onClick as () => void)();
    expect(env.router.push).toHaveBeenCalledWith('/dashboard/home/warranties');
    expect(screen()).toBeNull();
  });

  it('CONTROL-69D6C60F8A7F a failed record lookup says so instead of looking like no matches', async () => {
    openBar();
    env.search.mockResolvedValue({ ok: false, error: 'search is down' });
    type('furnace');
    await wait(300);
    const tree = screen();
    const status = nodes(tree).filter((n) => n.props.role === 'status');
    expect(status).toHaveLength(1);
    expect(text(status[0])).toBe('Couldn’t search your records.');
    // The other routes still work.
    resultNamed(tree, 'Ask Bubaly: “furnace”');
  });

  it('CONTROL-EF1653A3E33A the mic fills the bar with what was said, reports its errors, and is off while a request runs', async () => {
    let tree = openBar();
    const mic = micOf(tree);
    expect(mic.props.disabled).toBe(false);
    expect(mic.props['data-size']).toBe('sm');

    (mic.props.onTranscript as (s: string) => void)('add milk');
    tree = screen();
    expect(inputOf(tree).props.value).toBe('add milk');
    // Speaking does not fire anything: the ranked list waits for a choice.
    expect(resultButtons(tree).map(labelOf)).toEqual(['Added to shopping list: “Milk”', 'See all results for “add milk”', 'Ask Bubaly: “add milk”']);
    expect(db.table('grocery_items')).toHaveLength(0);

    (micOf(tree).props.onError as (m: string | null) => void)('Microphone permission denied');
    (micOf(tree).props.onError as (m: string | null) => void)(null);
    expect(env.toasts).toEqual([{ tone: 'error', message: 'Microphone permission denied', action: undefined }]);

    // While an Ask Bubaly request is in flight the mic is disabled.
    let answer!: (value: unknown) => void;
    fetchMock.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    (resultNamed(tree, 'Ask Bubaly: “add milk”').props.onClick as () => void)();
    tree = screen();
    expect(micOf(tree).props.disabled).toBe(true);
    answer(accepted({ requestId: 'r1', runId: null, planId: null, outcome: 'answer', summary: 'Milk is on the list already.', redirect: null }));
    for (let i = 0; i < 10; i++) await settle();
    expect(screen()).toBeNull();
  });

  it('CONTROL-AA569E839DF0 a result button is a plain button that highlights on hover and jumps to its page on click', () => {
    openBar();
    let tree = type('pets');
    const buttons = resultButtons(tree);
    expect(buttons.every((b) => b.props.type === 'button')).toBe(true);
    const ask = resultNamed(tree, 'Ask Bubaly: “pets”');
    expect(activeIndex(tree)).toBe(0);
    (ask.props.onMouseEnter as () => void)();
    tree = screen();
    expect(activeIndex(tree)).toBe(2);

    (resultNamed(tree, 'Pets').props.onClick as () => void)();
    expect(env.router.push).toHaveBeenCalledWith('/dashboard/pets');
    expect(screen()).toBeNull();
  });

  it('CONTROL-AA569E839DF0 the Ask Bubaly result files the request with the page as context, disables the list while it runs, and lands on the run', async () => {
    let tree = openBar();
    tree = type('plan dinners for the week');
    let answer!: (value: unknown) => void;
    fetchMock.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    (resultNamed(tree, 'Ask Bubaly: “plan dinners for the week”').props.onClick as () => void)();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, { method: string; body: string }];
    expect(url).toBe('/api/ai/requests');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ text: 'plan dinners for the week', context: { module: 'meals' } });

    tree = screen();
    expect(resultButtons(tree).every((b) => b.props.disabled === true)).toBe(true);
    // A second press while busy files nothing.
    await press(resultNamed(tree, 'Ask Bubaly: “plan dinners for the week”'));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    answer(accepted({ requestId: 'r1', runId: 'run-9', planId: 'p1', outcome: 'plan', summary: 'Dinner plan', redirect: '/dashboard/concierge/runs/run-9' }));
    for (let i = 0; i < 10; i++) await settle();
    expect(env.router.push).toHaveBeenCalledWith('/dashboard/concierge/runs/run-9');
    expect(env.toasts.map((x) => x.tone)).toEqual(['success']);
    expect(screen()).toBeNull();
  });

  it('CONTROL-AA569E839DF0 a refused Ask Bubaly request shows the error and keeps the bar open to try again', async () => {
    env.pathname = '/dashboard';
    openBar();
    let tree = type('book the plumber');
    fetchMock.mockResolvedValue({ ok: false, status: 429, headers: new Headers(), json: async () => ({ error: 'Too many requests right now.' }) });
    await press(resultNamed(tree, 'Ask Bubaly: “book the plumber”'));
    // Home has no module: the request goes without a context.
    expect(JSON.parse((fetchMock.mock.calls[0] as [string, { body: string }])[1].body)).toEqual({ text: 'book the plumber' });
    expect(env.toasts).toEqual([{ tone: 'error', message: 'Too many requests right now.', action: undefined }]);
    tree = screen();
    expect(inputOf(tree).props.value).toBe('book the plumber');
    expect(resultNamed(tree, 'Ask Bubaly: “book the plumber”').props.disabled).toBe(false);
  });

  it('CONTROL-AA569E839DF0 a short inline answer is shown as a toast', async () => {
    openBar();
    const tree = type('when is trash day');
    fetchMock.mockResolvedValue(accepted({ requestId: 'r1', runId: null, planId: null, outcome: 'answer', summary: 'Trash goes out on Tuesday.', redirect: null }));
    await press(resultNamed(tree, 'Ask Bubaly: “when is trash day”'));
    expect(env.toasts).toEqual([{ tone: 'info', message: 'Trash goes out on Tuesday.', action: undefined }]);
    expect(env.router.push).not.toHaveBeenCalled();
    expect(screen()).toBeNull();
  });

  it('CONTROL-AA569E839DF0 a capture result saves a real row, says so, and Undo removes it', async () => {
    openBar();
    const tree = type('add milk');
    await press(resultNamed(tree, 'Added to shopping list: “Milk”'));
    const saved = db.table('grocery_items');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ family_id: FAMILY_ID, list_id: LIST_ID, name: 'Milk', created_by: 'user-1' });
    expect(screen()).toBeNull();
    expect(env.toasts).toHaveLength(1);
    expect(env.toasts[0]).toMatchObject({ tone: 'success', message: 'Added to shopping list: “Milk”' });
    expect(env.toasts[0].action?.label).toBe('Undo');

    env.toasts[0].action!.onClick();
    for (let i = 0; i < 10; i++) await settle();
    expect(db.table('grocery_items')).toHaveLength(0);
    expect(env.toasts.at(-1)).toMatchObject({ tone: 'success', message: 'Undone' });
  });

  it('CONTROL-AA569E839DF0 a capture that fails to save says so and keeps the bar open', async () => {
    openBar();
    const tree = type('add milk');
    h.db = {
      from: (table: string) => (table === 'grocery_items'
        ? { insert: () => ({ select: () => ({ abortSignal: async () => ({ data: null, error: { code: 'XX000', message: 'database unavailable', details: null, hint: null } }) }) }) }
        : db.from(table)),
      rpc: db.rpc.bind(db),
    };
    await press(resultNamed(tree, 'Added to shopping list: “Milk”'));
    expect(db.table('grocery_items')).toHaveLength(0);
    expect(env.toasts).toHaveLength(1);
    expect(env.toasts[0].tone).toBe('error');
    expect(env.toasts[0].message.length).toBeGreaterThan(0);
    const after = screen();
    expect(inputOf(after).props.value).toBe('add milk');
    expect(resultNamed(after, 'Added to shopping list: “Milk”').props.disabled).toBe(false);
  });
  it('CONTROL-AA569E839DF0 a record row dates a timestamped record on the family calendar, not in UTC', async () => {
    // 18:00 on 5 March in Los Angeles is 02:00 on 6 March in UTC.
    h.timeZone = 'America/Los_Angeles';
    env.search.mockResolvedValue({
      ok: true, partial: [], withheld: [],
      records: [{ kind: 'event', id: 'e-1', title: 'Furnace service visit', href: '/dashboard/calendar', occurredAt: '2027-03-06T02:00:00.000Z', score: 40 }],
    });
    openBar();
    type('furnace service');
    await wait(300);
    const row = resultNamed(screen(), 'Furnace service visit');
    expect(text(row)).toContain('Event');
    expect(text(row)).toContain('2027-03-05');
    expect(text(row)).not.toContain('2027-03-06');
  });

  it('CONTROL-AA569E839DF0 a long inline answer stays readable in full in the bar instead of being cut off in a toast', async () => {
    openBar();
    let tree = type('how do we winterize the house');
    const summary = `${'Drain the outdoor taps, insulate the exposed pipes and service the furnace. '.repeat(5)}Finally, test the smoke alarms.`;
    expect(summary.length).toBeGreaterThan(160);
    fetchMock.mockResolvedValue(accepted({ requestId: 'r1', runId: null, planId: null, outcome: 'answer', summary, redirect: null }));
    await press(resultNamed(tree, 'Ask Bubaly: “how do we winterize the house”'));
    expect(env.router.push).not.toHaveBeenCalled();
    // No truncated toast: the whole answer is on screen.
    expect(env.toasts.filter((x) => x.message.endsWith('…'))).toEqual([]);
    tree = screen();
    expect(tree).not.toBeNull();
    const answers = nodes(tree).filter((n) => n.props.role === 'status');
    expect(answers).toHaveLength(1);
    expect(text(answers[0])).toBe(summary);

    // A new question clears the old answer.
    tree = type('pets');
    expect(nodes(tree).filter((n) => n.props.role === 'status')).toHaveLength(0);
  });
});
