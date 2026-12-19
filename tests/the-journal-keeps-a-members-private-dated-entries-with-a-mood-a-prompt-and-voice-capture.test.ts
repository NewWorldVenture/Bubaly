// components/modules/journal-module.tsx — a member's private journal: today's
// reflection prompt (and a personalised one from /api/ai/journal), a list of
// their dated entries, and a composer with a mood, a title, a body and
// hands-free voice capture.
//
// The real JournalModule, rendered with tests/helpers/module-harness.tsx. What
// is real: the component, its PromptCard and EntryModal, the speech hook
// (lib/hooks/use-speech-recognition.ts, over a fake browser SpeechRecognition),
// the real ErrorState, the family clock and the in-memory database. What is
// mocked: the module boundaries only — the realtime-query hook (the screen),
// the Supabase client, app context, toast, the locale provider, `fetch`,
// `window.confirm`, and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { promptOfTheDay } from '@/lib/journal/prompts';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const reg = vi.hoisted(() => ({ info: [] as string[] }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => {
  const base = (await import('./helpers/module-harness')).toastModule(h);
  // The neutral `toast(message, 'info')` is kept apart from success and error.
  return { useToast: () => ({ ...base.useToast(), toast: (message: string) => { reg.info.push(message); } }) };
});
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
// The REAL ErrorState (its retry button is the control under test); the rest are stubs.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await import('@/components/ui/states-client')).ErrorState,
}));

const { JournalModule } = await import('@/components/modules/journal-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const NOON = new Date('2026-10-12T12:00:00Z');
let db: ReturnType<typeof createInMemorySupabase>;
let asked: string[];
let confirmAnswer: boolean;

/** The browser's SpeechRecognition, as the real hook drives it. */
class FakeRecognition {
  static made: FakeRecognition[] = [];
  lang = ''; continuous = false; interimResults = true;
  started = 0; stopped = 0;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() { FakeRecognition.made.push(this); }
  start() { this.started++; }
  stop() { this.stopped++; }
  abort() {}
  /** The engine finalises a phrase. */
  hear(phrase: string) { this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: phrase }, isFinal: true }] }); }
}

const ENTRY_OLD = {
  id: 'entry-old', family_id: FAMILY, member_id: 'member-1', created_by: 'user-1', entry_date: '2026-10-03',
  created_at: '2026-10-03T08:00:00Z', title: 'Rainy Saturday', body: 'We stayed in and baked bread.', mood: 'okay', prompt: 'How did you take care of yourself today?',
};
const ENTRY_NEW = {
  id: 'entry-new', family_id: FAMILY, member_id: 'member-1', created_by: 'user-1', entry_date: '2026-10-09',
  created_at: '2026-10-09T08:00:00Z', title: null, body: 'First swim meet of the season.', mood: 'great', prompt: null,
};
/** Another member's entry in the same household: never on this member's screen. */
const ENTRY_OTHER = {
  id: 'entry-other', family_id: FAMILY, member_id: 'member-2', created_by: 'user-2', entry_date: '2026-10-10',
  created_at: '2026-10-10T08:00:00Z', title: 'Not yours', body: 'Somebody else wrote this.', mood: 'low', prompt: null,
};

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
/**
 * Render the page. The harness keeps a component's hook slots by its place in
 * the tree; React drops them when the component unmounts. The composer is
 * mounted only while it is open, so once it is gone its slots go too and the
 * next one opened starts from its own props, as it does in the browser.
 */
function screen(): ReactNode {
  const tree = render(h.hooks, createElement(JournalModule));
  if (!dialogs(tree).length) {
    for (const path of [...h.hooks.byPath.keys()]) if (path.includes('>EntryModal')) h.hooks.byPath.delete(path);
  }
  return tree;
}
const dialog = (tree: ReactNode): Node => {
  const open = dialogs(tree);
  expect(open).toHaveLength(1);
  return open[0];
};
const bodyField = (tree: ReactNode): Node => {
  const areas = nodes(dialog(tree)).filter((node) => node.type === 'textarea');
  expect(areas).toHaveLength(1);
  return areas[0];
};
const titleField = (tree: ReactNode): Node => {
  const label = nodes(dialog(tree)).find((node) => node.type === 'label' && text(node).includes(t('journal.titleOptional')));
  expect(label).toBeDefined();
  const inputs = nodes(label!).filter((node) => node.type === 'input');
  expect(inputs).toHaveLength(1);
  expect(inputs[0].props.name).toBe('title');
  return inputs[0];
};
const submitButton = (tree: ReactNode): Node => {
  const buttons = nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
};
const moodButton = (tree: ReactNode, label: string): Node => {
  const group = nodes(dialog(tree)).find((node) => node.props.role === 'group');
  expect(group).toBeDefined();
  const found = nodes(group!).filter((node) => node.type === 'button' && text(node).endsWith(label));
  expect(found).toHaveLength(1);
  return found[0];
};
const chosen = (node: Node) => String(node.props.className).includes('border-brand bg-brand/10');
/** Seed the database and let the screen read it with the module's own fetcher. */
async function withEntries(...rows: Record<string, unknown>[]) {
  db.seed('journal_entries', rows.map((row) => ({ ...row })));
  h.readErrors.journal_entries = 'not read yet';
  await click(byName(screen(), t('states.tryAgain'), 'button'));
  h.refreshes = [];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOON);
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  reg.info = [];
  h.timeZone = 'UTC';
  h.app.members = [{ id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null }];
  h.app.selfMember = { ...h.app.members[0], family_id: FAMILY };
  asked = []; confirmAnswer = true;
  FakeRecognition.made = [];
  vi.stubGlobal('confirm', (question: string) => { asked.push(question); return confirmAnswer; });
  vi.stubGlobal('window', {
    SpeechRecognition: FakeRecognition,
    setInterval: () => 0, clearInterval: () => {}, addEventListener: () => {}, removeEventListener: () => {},
  });
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' });
});
afterEach(async () => { await settle(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the journal page', () => {
  it('CONTROL-EEDD6A475D13 a failed read shows the error with a Try again button that re-reads the member\'s own entries', async () => {
    db.seed('journal_entries', [{ ...ENTRY_OLD }, { ...ENTRY_NEW }, { ...ENTRY_OTHER }]);
    h.readErrors.journal_entries = 'The journal could not be loaded.';
    const failed = screen();
    expect(text(failed)).toContain('The journal could not be loaded.');
    expect(text(failed)).not.toContain(t('journal.journal'));
    const retry = byName(failed, t('states.tryAgain'), 'button');

    await click(retry);
    expect(h.refreshes).toEqual(['journal_entries']);
    const tree = screen();
    expect(text(tree)).not.toContain('The journal could not be loaded.');
    expect(text(tree)).toContain('Rainy Saturday');
    expect(text(tree)).toContain('First swim meet of the season.');
    // Scoped to the signed-in member, newest day first.
    expect(text(tree)).not.toContain('Somebody else wrote this.');
    expect(at(text(tree), 'First swim meet of the season.')).toBeLessThan(at(text(tree), 'Rainy Saturday'));
  });

  it('lists each entry with its title or date, its mood, its prompt and its body', async () => {
    await withEntries(ENTRY_OLD, ENTRY_NEW);
    const tree = screen();
    const shown = text(tree);
    expect(shown).toContain('Rainy Saturday');
    expect(shown).toContain('We stayed in and baked bread.');
    expect(shown).toContain('How did you take care of yourself today?');
    // The untitled entry is headed by its own calendar day, in every zone.
    expect(shown).toContain('Fri, Oct 9');
    expect(shown).toContain('Sat, Oct 3');
    expect(shown).not.toMatch(/Oct (8|10|2|4)\b/);
    const moods = nodes(tree).filter((node) => node.type === 'span' && typeof node.props.title === 'string').map((node) => node.props.title);
    expect(moods).toEqual([t('journalModule.mood.great'), t('journalModule.mood.okay')]);
  });

  it('CONTROL-6E8DC2BC303D the New Entry button in the header opens a blank composer with no prompt', async () => {
    await withEntries(ENTRY_OLD);
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    const header = nodes(tree).find((node) => node.type === 'header')!;
    const open = byName(header, t('journal.newEntry'), 'button');
    expect(allByName(tree, t('journal.newEntry'), 'button')).toEqual([open]);

    await click(open);
    const composer = screen();
    expect(dialog(composer).props['aria-label']).toBe(t('dialogTitle.newEntry'));
    expect(bodyField(composer).props.value).toBe('');
    expect(titleField(composer).props.defaultValue).toBe('');
    expect(text(dialog(composer))).not.toContain(promptOfTheDay(NOON));

    change(bodyField(composer), 'Free write, no prompt.');
    await submit(form(screen()));
    expect(db.table('journal_entries').find((row) => row.body === 'Free write, no prompt.')).toMatchObject({ prompt: null, mood: null, title: null });
  });

  it('CONTROL-5238359AA215 an empty journal offers Write your first entry, which opens the composer', async () => {
    const tree = screen();
    expect(text(tree)).toContain(t('journal.yourJournalIsEmpty'));
    expect(text(tree)).toContain(t('journalModule.reflectionBuildsSelfAwarenessStart'));
    const first = byName(tree, t('journal.writeYourFirstEntry'), 'button');

    await click(first);
    const composer = screen();
    expect(dialog(composer).props['aria-label']).toBe(t('dialogTitle.newEntry'));
    change(bodyField(composer), 'Day one.');
    await submit(form(screen()));

    const after = screen();
    expect(dialogs(after)).toHaveLength(0);
    expect(text(after)).toContain('Day one.');
    expect(text(after)).not.toContain(t('journal.yourJournalIsEmpty'));
    expect(allByName(after, t('journal.writeYourFirstEntry'))).toHaveLength(0);
  });
});

describe('today\'s reflection', () => {
  it('CONTROL-1083F8EADA11 the prompt card shows the prompt of the day under its heading', () => {
    const tree = screen();
    expect(text(tree)).toContain(t('journal.todayAposSReflection'));
    expect(text(tree)).toContain(promptOfTheDay(NOON));
    expect(promptOfTheDay(NOON)).not.toBe(promptOfTheDay(new Date('2026-10-13T12:00:00Z')));
  });

  it('a family west of Greenwich keeps its own evening\'s prompt past Greenwich\'s midnight', () => {
    const OCT_13 = promptOfTheDay(new Date('2026-10-13T12:00:00Z'));
    // 18:00 on 12 October in Los Angeles; Greenwich is already on the 13th.
    vi.setSystemTime(new Date('2026-10-13T01:00:00Z'));
    h.timeZone = 'America/Los_Angeles';
    expect(text(screen())).toContain(promptOfTheDay(NOON));
    expect(text(screen())).not.toContain(OCT_13);
  });

  it('a family east of Greenwich gets its new day\'s prompt from its own midnight', () => {
    const OCT_13 = promptOfTheDay(new Date('2026-10-13T12:00:00Z'));
    // 05:00 on 13 October in Tokyo; Greenwich is still on the 12th.
    vi.setSystemTime(new Date('2026-10-12T20:00:00Z'));
    h.timeZone = 'Asia/Tokyo';
    expect(text(screen())).toContain(OCT_13);
    expect(text(screen())).not.toContain(promptOfTheDay(NOON));
  });

  it('CONTROL-8E6C3B750F29 Write about this opens the composer quoting the prompt and saves the prompt with the entry', async () => {
    const prompt = promptOfTheDay(NOON);
    await click(byName(screen(), t('journal.writeAboutThis'), 'button'));
    const composer = screen();
    expect(dialog(composer).props['aria-label']).toBe(t('dialogTitle.newEntry'));
    expect(text(dialog(composer))).toContain(prompt);

    change(bodyField(composer), 'Answering the prompt.');
    await submit(form(screen()));
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ body: 'Answering the prompt.', prompt })]);
    // On screen: the saved entry carries the prompt it answered.
    const after = screen();
    const card = nodes(after).find((node) => node.type === 'div' && String(node.props.className).startsWith('group '))!;
    expect(text(card)).toContain(prompt);
    expect(text(card)).toContain('Answering the prompt.');
  });

  it('CONTROL-6348D20FC4BA Personalize asks the journal AI route, waits disabled, then shows the personal prompt and writes about it', async () => {
    let during: Node | null = null;
    const calls: [string, RequestInit | undefined][] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      during = byName(screen(), t('journal.personalize'), 'button');
      return new Response(JSON.stringify({ prompt: 'What did the swim meet teach you?', source: 'ai' }), { status: 200 });
    });
    const before = byName(screen(), t('journal.personalize'), 'button');
    expect(before.props.disabled).toBe(false);

    await click(before);
    expect(calls).toEqual([['/api/ai/journal', { method: 'POST' }]]);
    expect(during!.props.disabled).toBe(true);
    expect(during!.props['data-loading']).toBe(true);

    const tree = screen();
    expect(byName(tree, t('journal.personalize'), 'button').props.disabled).toBe(false);
    expect(text(tree)).toContain('What did the swim meet teach you?');
    expect(text(tree)).not.toContain(promptOfTheDay(NOON));
    expect(reg.info).toEqual([]);
    expect(h.toasts.error).toEqual([]);

    // The personal prompt is the one Write about this now carries.
    await click(byName(tree, t('journal.writeAboutThis'), 'button'));
    expect(text(dialog(screen()))).toContain('What did the swim meet teach you?');
  });

  it('Personalize says so when the route could only answer the prompt of the day', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ prompt: 'What are you grateful for?', source: 'evergreen' }), { status: 200 }));
    await click(byName(screen(), t('journal.personalize'), 'button'));
    expect(reg.info).toEqual([t('journalModule.personalizingIsUnavailableRightNow')]);
    expect(text(screen())).toContain('What are you grateful for?');
  });

  it('Personalize shows the route\'s refusal, keeps the prompt and comes back enabled', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: t('journal.tooManyJournalRequestsPlease') }), { status: 429 }));
    await click(byName(screen(), t('journal.personalize'), 'button'));
    expect(h.toasts.error).toEqual([t('journal.tooManyJournalRequestsPlease')]);
    const tree = screen();
    expect(text(tree)).toContain(promptOfTheDay(NOON));
    expect(byName(tree, t('journal.personalize'), 'button').props.disabled).toBe(false);
  });

  it('Personalize reports a reply with no prompt as a failure', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({}), { status: 200 }));
    await click(byName(screen(), t('journal.personalize'), 'button'));
    expect(h.toasts.error).toEqual([t('journalModule.couldNotGetAPrompt')]);
    expect(text(screen())).toContain(promptOfTheDay(NOON));
  });
});

describe('an entry in the list', () => {
  it('CONTROL-75D0039250A7 the Edit button opens that entry in the composer and saves the change to it alone', async () => {
    await withEntries(ENTRY_OLD, ENTRY_NEW);
    const edits = allByName(screen(), t('a11y.edit'), 'button');
    expect(edits).toHaveLength(2);

    // The second card is the older entry; the two buttons open different entries.
    await click(edits[1]);
    const composer = screen();
    expect(dialog(composer).props['aria-label']).toBe(t('dialogTitle.editEntry'));
    expect(titleField(composer).props.defaultValue).toBe('Rainy Saturday');
    expect(bodyField(composer).props.value).toBe('We stayed in and baked bread.');
    expect(text(dialog(composer))).toContain('How did you take care of yourself today?');
    expect(chosen(moodButton(composer, t('journalModule.mood.okay')))).toBe(true);
    expect(chosen(moodButton(composer, t('journalModule.mood.great')))).toBe(false);

    change(bodyField(composer), 'We stayed in, baked bread and played cards.');
    await submit(form(screen()), { title: 'Rainy Saturday, revisited' });

    expect(h.toasts.success).toEqual([t('journalModule.entrySaved')]);
    expect(db.table('journal_entries')).toHaveLength(2);
    expect(db.table('journal_entries').find((row) => row.id === 'entry-old')).toMatchObject({
      title: 'Rainy Saturday, revisited', body: 'We stayed in, baked bread and played cards.', mood: 'okay',
      prompt: 'How did you take care of yourself today?', entry_date: '2026-10-03',
    });
    expect(db.table('journal_entries').find((row) => row.id === 'entry-new')).toMatchObject({ ...ENTRY_NEW });
    const after = screen();
    expect(dialogs(after)).toHaveLength(0);
    expect(text(after)).toContain('Rainy Saturday, revisited');
    expect(text(after)).toContain('We stayed in, baked bread and played cards.');
    expect(text(after)).toContain('First swim meet of the season.');

    // The first card's button opens the other entry.
    await click(allByName(after, t('a11y.edit'), 'button')[0]);
    expect(bodyField(screen()).props.value).toBe('First swim meet of the season.');
  });

  it('an edit the database filtered away is reported and the composer stays open', async () => {
    await withEntries(ENTRY_OLD);
    await click(byName(screen(), t('a11y.edit'), 'button'));
    db.replace('journal_entries', []);
    change(bodyField(screen()), 'Rewritten.');
    await submit(form(screen()));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toEqual([]);
    const tree = screen();
    expect(bodyField(tree).props.value).toBe('Rewritten.');
    expect(submitButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-FFE949726AEE the Delete button asks first, then removes that entry from the database and the screen', async () => {
    await withEntries(ENTRY_OLD, ENTRY_NEW);
    const deletes = allByName(screen(), t('a11y.delete'), 'button');
    expect(deletes).toHaveLength(2);

    confirmAnswer = false;
    await click(deletes[1]);
    expect(asked).toEqual([t('journalModule.deleteThisEntry')]);
    expect(db.table('journal_entries')).toHaveLength(2);
    expect(h.toasts.success).toEqual([]);
    expect(text(screen())).toContain('Rainy Saturday');

    confirmAnswer = true;
    await click(allByName(screen(), t('a11y.delete'), 'button')[1]);
    expect(asked).toHaveLength(2);
    expect(db.table('journal_entries').map((row) => row.id)).toEqual(['entry-new']);
    expect(h.toasts.success).toEqual([t('journalModule.entryDeleted')]);
    const after = screen();
    expect(text(after)).not.toContain('Rainy Saturday');
    expect(text(after)).toContain('First swim meet of the season.');
    expect(allByName(after, t('a11y.delete'), 'button')).toHaveLength(1);
  });

  it('a delete the database refused or filtered away is reported, not announced as deleted', async () => {
    await withEntries(ENTRY_OLD);
    h.fault = (table, calls) => (table === 'journal_entries' && calls.includes('delete') ? { message: 'connection reset', code: '08006' } : null);
    await click(byName(screen(), t('a11y.delete'), 'button'));
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('journal_entries')).toHaveLength(1);
    expect(text(screen())).toContain('Rainy Saturday');

    // Filtered by row security: no error, no row.
    h.fault = null; h.toasts.error = [];
    db.replace('journal_entries', []);
    await click(byName(screen(), t('a11y.delete'), 'button'));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toEqual([]);
  });
});

describe('the entry composer', () => {
  it('CONTROL-76AF64B4F4D1 saving a new entry files it under the member on the family\'s day, closes the composer and re-reads the list', async () => {
    // 18:00 on 12 October in Los Angeles; the database's UTC day is the 13th.
    vi.setSystemTime(new Date('2026-10-13T01:00:00Z'));
    h.timeZone = 'America/Los_Angeles';
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    change(bodyField(screen()), 'A good day at the lake.');
    await submit(form(screen()));

    expect(h.toasts.success).toEqual([t('journalModule.entryAdded')]);
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({
      family_id: FAMILY, member_id: 'member-1', created_by: 'user-1', entry_date: '2026-10-12', body: 'A good day at the lake.',
    })]);
    expect(h.refreshes).toEqual(['journal_entries']);
    const after = screen();
    expect(dialogs(after)).toHaveLength(0);
    expect(text(after)).toContain('A good day at the lake.');
    expect(text(after)).toContain('Mon, Oct 12');
  });

  it('CONTROL-8BCE1EC0CE88 the dialog is titled for a new or an edited entry and its own close dismisses it without saving', async () => {
    await withEntries(ENTRY_OLD);
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    const composer = screen();
    expect(dialog(composer).props['aria-label']).toBe('New entry');
    change(bodyField(composer), 'Never saved.');
    (dialog(screen()).props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table('journal_entries')).toHaveLength(1);

    await click(byName(screen(), t('a11y.edit'), 'button'));
    expect(dialog(screen()).props['aria-label']).toBe('Edit entry');
    (dialog(screen()).props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table('journal_entries')[0]).toMatchObject({ body: ENTRY_OLD.body });
    // Reopened, the abandoned draft is gone.
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    expect(bodyField(screen()).props.value).toBe('');
  });

  it('CONTROL-E13F1A719B97 the form refuses an entry with no body and no title, and saves a title on its own', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    change(bodyField(screen()), '   ');
    await submit(form(screen()), { title: '   ' });
    expect(h.toasts.error).toEqual([t('journalModule.writeSomethingFirst')]);
    expect(db.table('journal_entries')).toEqual([]);
    expect(h.calls.filter((call) => call.calls.includes('insert'))).toEqual([]);
    expect(dialogs(screen())).toHaveLength(1);

    await submit(form(screen()), { title: 'Only a title' });
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ title: 'Only a title', body: '' })]);
    expect(dialogs(screen())).toHaveLength(0);
    expect(text(screen())).toContain('Only a title');
  });

  it('a save the database refuses shows the error, keeps the draft and leaves the list alone', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    change(bodyField(screen()), 'Will not save.');
    h.fault = (table, calls) => (table === 'journal_entries' && calls.includes('insert') ? { message: 'new row violates row-level security policy', code: '42501' } : null);
    await submit(form(screen()));
    expect(h.toasts.error).toEqual(["You don't have permission to do that. Ask a family admin if you think this is a mistake."]);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('journal_entries')).toEqual([]);
    const tree = screen();
    expect(bodyField(tree).props.value).toBe('Will not save.');
    expect(submitButton(tree).props.disabled).toBe(false);
    expect(h.refreshes).toEqual([]);
  });

  it('CONTROL-024C7EDE6977 the mood question names the group of five mood buttons', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    const composer = dialog(screen());
    const group = nodes(composer).find((node) => node.props.role === 'group')!;
    const labelled = nodes(composer).find((node) => node.props.id === group.props['aria-labelledby'])!;
    expect(typeof group.props['aria-labelledby']).toBe('string');
    expect(text(labelled)).toBe(t('journal.howAreYouFeeling'));
    const moods = nodes(group).filter((node) => node.type === 'button');
    expect(moods.map((node) => text(node).replace(/^\P{L}+/u, ''))).toEqual(['Great', 'Good', 'Okay', 'Low', 'Stressed']);
    expect(moods.every((node) => node.props.type === 'button')).toBe(true);
  });

  it('CONTROL-E620BD5B4B1D a mood button picks that mood, another replaces it, the same one clears it, and the pick is saved', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    expect(chosen(moodButton(screen(), 'Low'))).toBe(false);

    await click(moodButton(screen(), 'Low'));
    expect(chosen(moodButton(screen(), 'Low'))).toBe(true);
    await click(moodButton(screen(), 'Stressed'));
    expect(chosen(moodButton(screen(), 'Stressed'))).toBe(true);
    expect(chosen(moodButton(screen(), 'Low'))).toBe(false);
    await click(moodButton(screen(), 'Stressed'));
    expect(chosen(moodButton(screen(), 'Stressed'))).toBe(false);

    await click(moodButton(screen(), 'Low'));
    change(bodyField(screen()), 'A hard afternoon.');
    await submit(form(screen()));
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ mood: 'low', body: 'A hard afternoon.' })]);
    // On screen: the saved entry shows its mood.
    const shown = nodes(screen()).filter((node) => node.type === 'span' && node.props.title === 'Low');
    expect(shown).toHaveLength(1);
  });

  it('CONTROL-2C67E90059E1 the Title field is labelled, starts blank and its text becomes the entry\'s heading', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    const field = titleField(screen());
    expect(field.props.defaultValue).toBe('');
    expect(field.props.placeholder).toBe(t('journal.aLineToRememberThisBy'));

    change(bodyField(screen()), 'Body under a heading.');
    await submit(form(screen()), { [String(field.props.name)]: '  The lake house  ' });
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ title: 'The lake house', body: 'Body under a heading.' })]);
    const heading = nodes(screen()).find((node) => node.type === 'p' && text(node) === 'The lake house');
    expect(heading).toBeDefined();
  });

  it('CONTROL-06712DB42177 the Your entry label points at the body field', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    const tree = screen();
    const label = nodes(dialog(tree)).find((node) => node.type === 'label' && text(node) === t('journal.yourEntry'))!;
    expect(typeof label.props.htmlFor).toBe('string');
    expect(bodyField(tree).props.id).toBe(label.props.htmlFor);
  });

  it('CONTROL-483327DBD9DB the body field holds what is typed and saves it trimmed', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    const field = bodyField(screen());
    expect(field.props.placeholder).toBe(t('journal.letItOutWriteFreelyNo'));
    change(field, '  Typed by hand.\nSecond line.  ');
    expect(bodyField(screen()).props.value).toBe('  Typed by hand.\nSecond line.  ');
    await submit(form(screen()));
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ body: 'Typed by hand.\nSecond line.' })]);
    expect(text(screen())).toContain('Typed by hand.\nSecond line.');
  });

  it('CONTROL-991992B5352D the Speak button starts listening and Stop folds what was heard into the entry', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    change(bodyField(screen()), 'Typed first.');
    const speak = byName(dialog(screen()), t('journal.speak'), 'button');
    expect(speak.props.type).toBe('button');
    expect(allByName(dialog(screen()), t('journal.stop'), 'button')).toHaveLength(0);

    await click(speak);
    expect(FakeRecognition.made).toHaveLength(1);
    const recognition = FakeRecognition.made[0];
    expect(recognition.started).toBe(1);
    expect(recognition.continuous).toBe(true);
    const listening = screen();
    const stop = byName(dialog(listening), t('journal.stop'), 'button');
    expect(allByName(dialog(listening), t('journal.speak'), 'button')).toHaveLength(0);

    recognition.hear('then spoken aloud');
    expect(text(dialog(screen()))).toContain('Then spoken aloud');

    await click(byName(dialog(screen()), t('journal.stop'), 'button'));
    expect(stop.props.type).toBe('button');
    expect(recognition.stopped).toBe(1);
    const after = screen();
    expect(bodyField(after).props.value).toBe('Typed first. Then spoken aloud');
    expect(allByName(dialog(after), t('journal.speak'), 'button')).toHaveLength(1);

    await submit(form(after));
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ body: 'Typed first. Then spoken aloud' })]);
  });

  it('saving while still listening saves what was heard, not only what was typed', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    change(bodyField(screen()), 'Typed first.');
    await click(byName(dialog(screen()), t('journal.speak'), 'button'));
    const recognition = FakeRecognition.made[0];
    recognition.hear('and this part was dictated');
    expect(text(dialog(screen()))).toContain('And this part was dictated');

    await submit(form(screen()));
    expect(recognition.stopped).toBe(1);
    expect(h.toasts.success).toEqual([t('journalModule.entryAdded')]);
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ body: 'Typed first. And this part was dictated' })]);
    expect(text(screen())).toContain('Typed first. And this part was dictated');
  });

  it('a refused save while listening keeps the dictated words in the draft, once', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    change(bodyField(screen()), 'Typed first.');
    await click(byName(dialog(screen()), t('journal.speak'), 'button'));
    FakeRecognition.made[0].hear('and this part was dictated');
    h.fault = (table, calls) => (table === 'journal_entries' && calls.includes('insert') ? { message: 'connection reset', code: '08006' } : null);
    await submit(form(screen()));
    expect(db.table('journal_entries')).toEqual([]);
    expect(bodyField(screen()).props.value).toBe('Typed first. And this part was dictated');

    h.fault = null;
    await submit(form(screen()));
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ body: 'Typed first. And this part was dictated' })]);
  });

  it('an entry that was only dictated can be saved without pressing Stop first', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    await click(byName(dialog(screen()), t('journal.speak'), 'button'));
    FakeRecognition.made[0].hear('nothing typed at all');
    await submit(form(screen()));
    expect(h.toasts.error).toEqual([]);
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ body: 'Nothing typed at all' })]);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('when the browser ends the recognition by itself, what was heard is kept in the entry', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    change(bodyField(screen()), 'Typed first.');
    await click(byName(dialog(screen()), t('journal.speak'), 'button'));
    const recognition = FakeRecognition.made[0];
    recognition.hear('heard before the pause');
    // A long silence: the engine stops on its own and the hook reports it.
    recognition.onend!();

    const ended = screen();
    expect(allByName(dialog(ended), t('journal.speak'), 'button')).toHaveLength(1);
    expect(bodyField(ended).props.value).toBe('Typed first. Heard before the pause');

    // Speaking again adds to it, once.
    await click(byName(dialog(screen()), t('journal.speak'), 'button'));
    FakeRecognition.made[1].hear('and after it');
    await click(byName(dialog(screen()), t('journal.stop'), 'button'));
    expect(bodyField(screen()).props.value).toBe('Typed first. Heard before the pause And after it');
    await submit(form(screen()));
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ body: 'Typed first. Heard before the pause And after it' })]);
  });

  it('the Speak button is not offered where the browser has no speech recognition, and a microphone refusal is shown', async () => {
    vi.stubGlobal('window', { setInterval: () => 0, clearInterval: () => {}, addEventListener: () => {}, removeEventListener: () => {} });
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    expect(allByName(dialog(screen()), t('journal.speak'), 'button')).toHaveLength(0);
    (dialog(screen()).props.onClose as () => void)();

    resetHookSlots(h.hooks);
    vi.stubGlobal('window', { SpeechRecognition: FakeRecognition, setInterval: () => 0, clearInterval: () => {}, addEventListener: () => {}, removeEventListener: () => {} });
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    await click(byName(dialog(screen()), t('journal.speak'), 'button'));
    FakeRecognition.made[0].onerror!({ error: 'not-allowed' });
    expect(text(dialog(screen()))).toContain('Microphone access was blocked.');
  });

  it('CONTROL-A06E8A8E18F2 Cancel closes the composer and saves nothing', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    change(bodyField(screen()), 'Thrown away.');
    const cancel = byName(dialog(screen()), t('journal.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table('journal_entries')).toEqual([]);
    expect(h.calls.filter((call) => call.calls.includes('insert'))).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-4D1762E4B356 the form\'s one submit button is disabled while the save is in flight and enabled again after', async () => {
    await click(byName(screen(), t('journal.newEntry'), 'button'));
    change(bodyField(screen()), 'Saved once.');
    const idle = submitButton(screen());
    expect(idle.props.disabled).toBe(false);

    let during: Node | null = null;
    h.fault = (table, calls) => {
      if (table === 'journal_entries' && calls.includes('insert')) during = submitButton(screen());
      return table === 'journal_entries' && calls.includes('insert') ? { message: 'connection reset', code: '08006' } : null;
    };
    await submit(form(screen()));
    expect(during!.props.disabled).toBe(true);
    expect(during!.props['data-loading']).toBe(true);
    expect(submitButton(screen()).props.disabled).toBe(false);
    expect(db.table('journal_entries')).toEqual([]);

    h.fault = null;
    await submit(form(screen()));
    expect(db.table('journal_entries')).toEqual([expect.objectContaining({ body: 'Saved once.' })]);
    expect(dialogs(screen())).toHaveLength(0);
  });
});
