// components/admin/send-campaign-button.tsx — the Send button on a draft or
// failed card of /admin/marketing/email. It is one control. A press reads who
// the campaign would reach now (GET /api/admin/marketing/email/send?id=), asks
// the admin with that number, sends it (POST, { id }), says how many got it and
// asks the router to re-read the page, so the card stops being a draft.
//
// What is real: the button, the email page it is mounted in (so "the screen"
// is the card the admin is looking at), both route handlers, the send itself
// (lib/marketing/send.ts) and the customer view, over the in-memory database.
// Stand-ins, at module boundaries only: the router (its refresh() is what
// re-reads the page), the browser's confirm dialog, the toast, who is signed
// in, and the email provider's HTTP endpoint.
import { createElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, withFaults, type InMemorySupabase } from './helpers/in-memory-supabase';
import { click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const mocks = vi.hoisted(() => ({
  refresh: vi.fn<() => void>(),
  confirm: vi.fn<(message: string) => boolean>(),
  who: 'admin' as 'admin' | 'member' | 'nobody',
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh, push: () => {} }) }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// The page's own "Save draft" submit reads its form's status through
// react-dom, which has no form here; it is not the control under test.
vi.mock('@/components/ui/submit-button', async () => {
  const react = await import('react');
  return { SubmitButton: ({ children }: { children?: ReactNode }) => react.createElement('button', { type: 'submit' }, children) };
});
vi.mock('@/app/(app)/admin/marketing/actions', () => ({ createEmailDraft: async () => {} }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => h.db, createServer: async () => h.db }));
vi.mock('@/lib/supabase/auth', () => ({
  getUser: async () => (mocks.who === 'nobody' ? null : { id: 'admin-1', email: 'root@example.com' }),
  isSuperAdmin: async () => mocks.who === 'admin',
}));
vi.mock('@/lib/auth/super-admin-assurance', () => ({
  superAdminAssurance: async () => ({ ok: true }),
  decideSuperAdminAssurance: () => ({ ok: true }),
  SUPER_ADMIN_STEP_UP_PATH: '/auth/step-up?next=%2Fadmin',
}));
vi.mock('@/lib/i18n/server', () => ({
  getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params),
}));

const { SendCampaignButton } = await import('@/components/admin/send-campaign-button');
const { default: EmailPage } = await import('@/app/(app)/admin/marketing/email/page');
const { GET, POST } = await import('@/app/api/admin/marketing/email/send/route');

type Message = { to: string; subject: string };
type Asked = { method: string; url: string; headers?: unknown; body?: unknown };

const SEND_URL = '/api/admin/marketing/email/send';
const accepted = () => Response.json({ data: [] });
const refused = () => Response.json({ message: 'Daily sending quota exceeded' }, { status: 422 });

let db: InMemorySupabase;
/** Every request the browser made to the app, in order. */
let asked: Asked[] = [];
/** Every batch that reached the email provider, in order. */
let batches: Message[][] = [];
/** What the email provider answers for a batch. */
let provider: (batch: Message[]) => Response | Promise<Response> = accepted;
/** What the app answers the browser: the real route handler, unless a case stands in the way. */
let app: (method: string, route: () => Promise<Response>) => Promise<Response> = (_method, route) => route();

const mail = (k: number) => `parent${String(k).padStart(4, '0')}@example.com`;
const mailed = (batch: Message[]) => batch.map((message) => message.to).sort();

function families(count: number) {
  const ks = Array.from({ length: count }, (_, i) => i + 1);
  db.seed('families', ks.map((k) => ({ id: `fam-${k}`, name: `Family ${k}`, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', closed_at: null })));
  db.seed('family_members', ks.map((k) => ({ id: `mem-${k}`, family_id: `fam-${k}`, user_id: `user-${k}`, role: 'parent', is_active: true })));
  db.seed('profiles', ks.map((k) => ({ id: `user-${k}`, email: mail(k) })));
}
function campaign(id: string, subject: string, extra: Record<string, unknown> = {}) {
  db.seed('marketing_email_campaigns', [{
    id, name: subject, subject, preview_text: null, from_name: null, body_html: '<p>News</p>', segment_id: null,
    status: 'draft', recipients: 0, opens: 0, clicks: 0, metadata: {}, deleted_at: null, sent_at: null,
    created_at: '2026-06-01T12:00:00.000Z', ...extra,
  }]);
}
function stored(id: string) {
  const rows = db.table('marketing_email_campaigns').filter((row) => row.id === id);
  expect(rows).toHaveLength(1);
  return rows[0];
}

// ── the screen ───────────────────────────────────────────────────────────────
// The page as the server last rendered it. The admin sees a newer one only
// when the button asked the router to refresh, which is what Next does.
let page: ReactElement;
let read = 0;
async function open(): Promise<ReactNode> {
  resetHookSlots(h.hooks);
  page = await EmailPage();
  read = mocks.refresh.mock.calls.length;
  return render(h.hooks, page);
}
async function screen(): Promise<ReactNode> {
  if (mocks.refresh.mock.calls.length > read) {
    page = await EmailPage();
    read = mocks.refresh.mock.calls.length;
  }
  return render(h.hooks, page);
}
function card(tree: ReactNode, subject: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className).includes('glass-card') && text(node).includes(subject));
  expect(cards).toHaveLength(1);
  return cards[0];
}
function status(tree: ReactNode, subject: string): string {
  const badges = nodes(card(tree, subject)).filter((node) => node.type === 'span' && String(node.props.className).includes('rounded-full'));
  expect(badges).toHaveLength(1);
  return text(badges[0]);
}
const buttonsOn = (tree: ReactNode, subject: string) => nodes(card(tree, subject)).filter((node) => node.type === 'button');
function sendButton(tree: ReactNode, subject: string): Node {
  const buttons = buttonsOn(tree, subject);
  expect(buttons).toHaveLength(1);
  return buttons[0];
}
/** Whether the browser would refuse a press: the attribute is `busy || disabled`, so an idle button carries none. */
const isDisabled = (button: Node) => Boolean(button.props.disabled);

/** Wait for something a press started and has not finished. */
async function until(what: string, reached: () => boolean): Promise<void> {
  let turns = 0;
  do {
    await settle();
    turns += 1;
  } while (!reached() && turns < 500);
  if (!reached()) throw new Error(`never happened: ${what}`);
}

beforeEach(() => {
  db = createInMemorySupabase({ maxRows: 1000 });
  h.db = db;
  h.toasts = { success: [], error: [] };
  for (const table of ['subscriptions', 'marketing_suppressions', 'marketing_segments', 'marketing_audit_logs']) db.seed(table, []);
  asked = [];
  batches = [];
  provider = accepted;
  app = (_method, route) => route();
  mocks.who = 'admin';
  mocks.refresh.mockReset();
  mocks.confirm.mockReset().mockReturnValue(true);
  vi.stubEnv('RESEND_API_KEY', 're_fixture');
  vi.stubEnv('INTERNAL_SECRET', 'send-campaign-button-fixture');
  vi.stubGlobal('window', { confirm: mocks.confirm });
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url === 'https://api.resend.com/emails/batch') {
      const batch = JSON.parse(String(init.body)) as Message[];
      batches.push(batch);
      return provider(batch);
    }
    const method = init.method ?? 'GET';
    asked.push({ method, url, ...(init.headers ? { headers: init.headers } : {}), ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const target = new URL(url, 'https://www.bubaly.com');
    return app(method, async () => (method === 'POST'
      ? POST(new NextRequest(target, { method, body: String(init.body), headers: init.headers }))
      : GET(new NextRequest(target))));
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('where the Send button is', () => {
  it('is offered once on a draft card and once on a failed card, named Send and enabled, outside the new-draft form, and not on a sent card', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    campaign('cmp-spring', 'Spring offer', { status: 'failed', created_at: '2026-05-01T12:00:00.000Z' });
    campaign('cmp-winter', 'Winter recap', { status: 'sent', recipients: 3, created_at: '2026-04-01T12:00:00.000Z' });
    const tree = await open();

    const onDraft = sendButton(tree, 'Autumn news');
    expect(text(onDraft).trim()).toBe('Send');
    expect(isDisabled(onDraft)).toBe(false);
    const onFailed = sendButton(tree, 'Spring offer');
    expect(text(onFailed).trim()).toBe('Send');
    expect(isDisabled(onFailed)).toBe(false);
    expect(onFailed).not.toBe(onDraft);

    expect(status(tree, 'Winter recap')).toBe('sent');
    expect(buttonsOn(tree, 'Winter recap')).toEqual([]);
    expect(text(card(tree, 'Winter recap'))).toContain('3 sent');

    // The button carries no `type`, so inside a form it would submit it. It is
    // not inside the page's one form.
    const forms = nodes(tree).filter((node) => node.type === 'form');
    expect(forms).toHaveLength(1);
    expect(nodes(forms[0])).not.toContain(onDraft);
    expect(nodes(forms[0])).not.toContain(onFailed);
    expect(nodes(tree).filter((node) => node.type === 'button' && text(node).trim() === 'Send')).toHaveLength(2);
  });

  it('is not offered while no email provider is configured, and the page says so', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    const tree = await open();
    expect(status(tree, 'Autumn news')).toBe('draft');
    expect(buttonsOn(tree, 'Autumn news')).toEqual([]);
    expect(text(tree)).toContain('No email provider configured.');
  });

  it('is disabled when the card passes disabled, and enabled when it does not', () => {
    resetHookSlots(h.hooks);
    const held = nodes(render(h.hooks, createElement(SendCampaignButton, { id: 'cmp-autumn', disabled: true }))).filter((node) => node.type === 'button');
    expect(held).toHaveLength(1);
    expect(text(held[0]).trim()).toBe('Send');
    expect(isDisabled(held[0])).toBe(true);

    resetHookSlots(h.hooks);
    const free = nodes(render(h.hooks, createElement(SendCampaignButton, { id: 'cmp-autumn' }))).filter((node) => node.type === 'button');
    expect(free).toHaveLength(1);
    expect(isDisabled(free[0])).toBe(false);
  });
});

describe('pressing Send', () => {
  it('CONTROL-BA0CF6BDB68D the Send button counts who the campaign reaches, asks with that number, sends it to them, says so and the card then reads sent', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    campaign('cmp-spring', 'Spring offer', { created_at: '2026-05-01T12:00:00.000Z' });
    // What had happened by the time the question was put.
    let askedBefore = -1;
    let mailedBefore = -1;
    mocks.confirm.mockImplementation(() => {
      askedBefore = asked.length;
      mailedBefore = batches.length;
      return true;
    });
    const tree = await open();
    expect(status(tree, 'Spring offer')).toBe('draft');

    await click(sendButton(tree, 'Spring offer'));

    // The card's own campaign, not the other draft: counted, then sent.
    expect(asked).toEqual([
      { method: 'GET', url: `${SEND_URL}?id=cmp-spring` },
      { method: 'POST', url: SEND_URL, headers: { 'Content-Type': 'application/json' }, body: { id: 'cmp-spring' } },
    ]);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm).toHaveBeenCalledWith('Send this campaign to 3 recipients? This cannot be undone.');
    expect(askedBefore, 'the question came after the count and before the send').toBe(1);
    expect(mailedBefore, 'mail went out before the admin answered').toBe(0);

    expect(batches).toHaveLength(1);
    expect(mailed(batches[0])).toEqual([mail(1), mail(2), mail(3)]);
    expect(batches[0].map((message) => message.subject)).toEqual(['Spring offer', 'Spring offer', 'Spring offer']);
    expect(h.toasts).toEqual({ success: ['Sent to 3 recipients.'], error: [] });
    expect(stored('cmp-spring')).toMatchObject({ status: 'sent', recipients: 3 });
    expect(stored('cmp-autumn')).toMatchObject({ status: 'draft', recipients: 0 });

    // The screen: the page is re-read once, and the card it shows is sent.
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    const after = await screen();
    expect(status(after, 'Spring offer')).toBe('sent');
    expect(text(card(after, 'Spring offer'))).toContain('3 sent');
    expect(buttonsOn(after, 'Spring offer')).toEqual([]);
    expect(status(after, 'Autumn news')).toBe('draft');
    expect(isDisabled(sendButton(after, 'Autumn news'))).toBe(false);
  });

  it('the Send button asks about one recipient in the singular and says it was sent to 1 recipient', async () => {
    families(1);
    campaign('cmp-autumn', 'Autumn news');
    await click(sendButton(await open(), 'Autumn news'));
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm).toHaveBeenCalledWith('Send this campaign to 1 recipient? This cannot be undone.');
    expect(batches).toHaveLength(1);
    expect(mailed(batches[0])).toEqual([mail(1)]);
    expect(h.toasts).toEqual({ success: ['Sent to 1 recipient.'], error: [] });
    const after = await screen();
    expect(status(after, 'Autumn news')).toBe('sent');
    expect(text(card(after, 'Autumn news'))).toContain('1 sent');
  });

  it('the Send button sends nothing when the admin answers no, and the card stays a draft with Send still offered', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    mocks.confirm.mockReturnValue(false);
    await click(sendButton(await open(), 'Autumn news'));
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm).toHaveBeenCalledWith('Send this campaign to 3 recipients? This cannot be undone.');
    expect(asked).toEqual([{ method: 'GET', url: `${SEND_URL}?id=cmp-autumn` }]);
    expect(batches).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(stored('cmp-autumn')).toMatchObject({ status: 'draft', recipients: 0 });
    expect(mocks.refresh).not.toHaveBeenCalled();
    const after = await screen();
    expect(status(after, 'Autumn news')).toBe('draft');
    const again = sendButton(after, 'Autumn news');
    expect(isDisabled(again)).toBe(false);
    expect(text(again).trim()).toBe('Send');
  });

  it('the Send button is disabled and reads Sending… while the send is in flight, a second press sends nothing more, and it is gone once the card reads sent', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    campaign('cmp-spring', 'Spring offer', { created_at: '2026-05-01T12:00:00.000Z' });
    let release: (answer: Response) => void = () => { throw new Error('the batch never reached the provider'); };
    provider = () => new Promise<Response>((resolve) => { release = resolve; });

    const sending = click(sendButton(await open(), 'Autumn news'));
    await until('the batch reached the provider', () => batches.length === 1);

    const during = await screen();
    const busy = sendButton(during, 'Autumn news');
    expect(isDisabled(busy)).toBe(true);
    expect(text(busy).trim()).toBe('Sending…');
    // Each card's button keeps its own state.
    const other = sendButton(during, 'Spring offer');
    expect(isDisabled(other)).toBe(false);
    expect(text(other).trim()).toBe('Send');
    expect(h.toasts).toEqual({ success: [], error: [] });

    // A second press of the button as it now stands.
    await click(busy);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(asked.map((request) => request.method)).toEqual(['GET', 'POST']);
    expect(batches).toHaveLength(1);

    release(accepted());
    await sending;
    expect(h.toasts).toEqual({ success: ['Sent to 3 recipients.'], error: [] });
    expect(batches).toHaveLength(1);
    const after = await screen();
    expect(status(after, 'Autumn news')).toBe('sent');
    expect(buttonsOn(after, 'Autumn news')).toEqual([]);
    expect(isDisabled(sendButton(after, 'Spring offer'))).toBe(false);
  });
});

describe('pressing Send while the recipients are still being counted', () => {
  /** Hold every count the browser asks for until the case lets them go. */
  function holdTheCount(): () => void {
    const held: (() => void)[] = [];
    app = (method, route) => (method === 'GET'
      ? new Promise<Response>((resolve) => { held.push(() => resolve(route())); })
      : route());
    return () => {
      expect(held.length).toBeGreaterThan(0);
      for (const letGo of held.splice(0)) letGo();
    };
  }

  it('the Send button is disabled and busy, still reading Send, until the count is back and the admin has answered', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    campaign('cmp-spring', 'Spring offer', { created_at: '2026-05-01T12:00:00.000Z' });
    const release = holdTheCount();
    mocks.confirm.mockReturnValue(false);

    const idle = sendButton(await open(), 'Autumn news');
    expect(isDisabled(idle)).toBe(false);

    const pressed = click(idle);
    await until('the count was asked for', () => asked.length === 1);
    const during = await screen();
    const counting = sendButton(during, 'Autumn news');
    expect(isDisabled(counting)).toBe(true);
    expect(counting.props['aria-busy']).toBe(true);
    // Nothing is being sent yet: the admin has not been asked.
    expect(text(counting).trim()).toBe('Send');
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(isDisabled(sendButton(during, 'Spring offer'))).toBe(false);

    release();
    await pressed;
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    // Answered no: the button is free again.
    const after = sendButton(await screen(), 'Autumn news');
    expect(isDisabled(after)).toBe(false);
    expect(after.props['aria-busy']).toBe(false);
    expect(text(after).trim()).toBe('Send');
    expect(batches).toEqual([]);
  });

  it('the Send button pressed twice before the count is back counts once, asks once and sends once', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    const release = holdTheCount();

    const button = sendButton(await open(), 'Autumn news');
    const first = click(button);
    await until('the count was asked for', () => asked.length === 1);
    // A double click lands on the same button; a slower second press lands on
    // the button as it stands by then.
    const second = click(button);
    const third = click(sendButton(await screen(), 'Autumn news'));
    await settle();
    expect(asked, 'a second press started a second count').toEqual([{ method: 'GET', url: `${SEND_URL}?id=cmp-autumn` }]);

    release();
    await Promise.all([first, second, third]);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(asked.map((request) => request.method)).toEqual(['GET', 'POST']);
    expect(batches).toHaveLength(1);
    expect(mailed(batches[0])).toEqual([mail(1), mail(2), mail(3)]);
    // One send, one answer: no "Could not send campaign." for a second send
    // the server refused while the first was going out.
    expect(h.toasts).toEqual({ success: ['Sent to 3 recipients.'], error: [] });
    const after = await screen();
    expect(status(after, 'Autumn news')).toBe('sent');
    expect(text(card(after, 'Autumn news'))).toContain('3 sent');
  });
});

describe('an audience the send does not simply reach in one go', () => {
  it('the Send button asks about the first 1,000 of 1,001, says 1 more remains, and a second Send reaches the last one', async () => {
    families(1001);
    campaign('cmp-autumn', 'Autumn news');
    await click(sendButton(await open(), 'Autumn news'));
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm).toHaveBeenLastCalledWith('Send this campaign to the first 1000 of 1001 recipients? Send it again afterwards to reach the rest. This cannot be undone.');
    expect(batches.flat()).toHaveLength(1000);
    expect(h.toasts).toEqual({ success: ['Sent to 1000 recipients. 1 more remain: send it again to reach them.'], error: [] });

    const between = await screen();
    expect(status(between, 'Autumn news')).toBe('draft');
    expect(text(card(between, 'Autumn news'))).toContain('1000 of 1001 sent; Send reaches the rest');

    await click(sendButton(between, 'Autumn news'));
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
    expect(mocks.confirm).toHaveBeenLastCalledWith('Send this campaign to 1 recipient? This cannot be undone.');
    expect(h.toasts.success).toEqual(['Sent to 1000 recipients. 1 more remain: send it again to reach them.', 'Sent to 1 recipient.']);
    expect(h.toasts.error).toEqual([]);
    const everyone = batches.flat().map((message) => message.to);
    expect(everyone).toHaveLength(1001);
    expect(new Set(everyone).size, 'someone was mailed twice').toBe(1001);
    const after = await screen();
    expect(status(after, 'Autumn news')).toBe('sent');
    expect(text(card(after, 'Autumn news'))).toContain('1001 sent');
    expect(buttonsOn(after, 'Autumn news')).toEqual([]);
  }, 120_000);

  it('the Send button asks to mark a capped campaign sent when everyone it still had to reach has left, mails no one, and the card then reads sent', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news', {
      recipients: 2,
      metadata: { delivery: { attempt: 'att-1', delivered: [mail(1), mail(2)], pending: null, outcome: 'capped', held: 1 } },
    });
    // The one address the capped send held back has unsubscribed since.
    db.seed('marketing_suppressions', [{ email: mail(3), reason: 'unsubscribe' }]);
    const tree = await open();
    expect(text(card(tree, 'Autumn news'))).toContain('2 sent; everyone it held back has since left, so Send marks it sent');

    await click(sendButton(tree, 'Autumn news'));
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm).toHaveBeenCalledWith('Everyone this campaign still had to reach has since left its audience, so no one is left to send it to. Mark it sent?');
    expect(asked.map((request) => request.method)).toEqual(['GET', 'POST']);
    expect(batches).toEqual([]);
    expect(h.toasts).toEqual({ success: ['No one was left to reach. The campaign is marked sent.'], error: [] });
    const after = await screen();
    expect(status(after, 'Autumn news')).toBe('sent');
    expect(text(card(after, 'Autumn news'))).toContain('2 sent');
    expect(buttonsOn(after, 'Autumn news')).toEqual([]);
  });

  it('the Send button leaves a capped campaign as it is when the admin declines to mark it sent', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news', {
      recipients: 2,
      metadata: { delivery: { attempt: 'att-1', delivered: [mail(1), mail(2)], pending: null, outcome: 'capped', held: 1 } },
    });
    db.seed('marketing_suppressions', [{ email: mail(3), reason: 'unsubscribe' }]);
    mocks.confirm.mockReturnValue(false);
    await click(sendButton(await open(), 'Autumn news'));
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(asked.map((request) => request.method)).toEqual(['GET']);
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(stored('cmp-autumn')).toMatchObject({ status: 'draft', recipients: 2 });
    expect(isDisabled(sendButton(await screen(), 'Autumn news'))).toBe(false);
  });

  it('the Send button says there are no eligible recipients, asks nothing and sends nothing when the audience is empty', async () => {
    families(2);
    db.seed('marketing_suppressions', [{ email: mail(1), reason: 'unsubscribe' }, { email: mail(2), reason: 'bounce' }]);
    campaign('cmp-autumn', 'Autumn news');
    await click(sendButton(await open(), 'Autumn news'));
    // No question: there is nothing to agree to. It used to ask "No eligible
    // recipients were found. Send anyway?" and then send nothing either way.
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(asked).toEqual([{ method: 'GET', url: `${SEND_URL}?id=cmp-autumn` }]);
    expect(batches).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: ['No eligible recipients.'] });
    expect(stored('cmp-autumn')).toMatchObject({ status: 'draft', recipients: 0 });
    const again = sendButton(await screen(), 'Autumn news');
    expect(isDisabled(again)).toBe(false);
    expect(text(again).trim()).toBe('Send');
  });
});

describe('a count that cannot be read', () => {
  it('the Send button shows the route\'s sentence, asks nothing and sends nothing when the campaign read fails', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    const tree = await open();
    let faulted = 0;
    h.db = withFaults(db, (table) => {
      if (table !== 'marketing_email_campaigns') return null;
      faulted += 1;
      return { message: 'marketing_email_campaigns unavailable' };
    });
    await click(sendButton(tree, 'Autumn news'));
    expect(faulted).toBe(1);
    expect(h.toasts).toEqual({ success: [], error: ['Could not load campaign recipients.'] });
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(asked.map((request) => request.method)).toEqual(['GET']);
    expect(batches).toEqual([]);
    const again = sendButton(await screen(), 'Autumn news');
    expect(isDisabled(again)).toBe(false);
    expect(text(again).trim()).toBe('Send');
  });

  it('the Send button says the recipients could not be loaded when the count never reaches the server', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    app = async () => { throw new TypeError('Failed to fetch'); };
    await click(sendButton(await open(), 'Autumn news'));
    expect(h.toasts).toEqual({ success: [], error: ['Could not load campaign recipients.'] });
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(asked.map((request) => request.method)).toEqual(['GET']);
    expect(batches).toEqual([]);
    expect(isDisabled(sendButton(await screen(), 'Autumn news'))).toBe(false);
  });

  it('the Send button says the campaign was not found when another admin deleted it meanwhile, and asks nothing', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    const tree = await open();
    stored('cmp-autumn').deleted_at = '2026-06-02T08:00:00.000Z';
    await click(sendButton(tree, 'Autumn news'));
    expect(h.toasts).toEqual({ success: [], error: ['Not found'] });
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(asked.map((request) => request.method)).toEqual(['GET']);
    expect(batches).toEqual([]);
  });

  it('the Send button shows the refusal to someone who is not a site admin, asks nothing and sends nothing, and the route refuses the send itself too', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    const tree = await open();
    mocks.who = 'member';
    await click(sendButton(tree, 'Autumn news'));
    expect(h.toasts).toEqual({ success: [], error: ['Forbidden'] });
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(asked.map((request) => request.method)).toEqual(['GET']);

    // The count is not the gate: the send answers the same to a request made
    // without the button.
    const direct = await POST(new NextRequest(new URL(SEND_URL, 'https://www.bubaly.com'), {
      method: 'POST', body: JSON.stringify({ id: 'cmp-autumn' }), headers: { 'Content-Type': 'application/json' },
    }));
    expect(direct.status).toBe(403);
    expect(await direct.json()).toEqual({ error: 'Forbidden' });
    expect(batches).toEqual([]);
    expect(stored('cmp-autumn')).toMatchObject({ status: 'draft', recipients: 0 });
  });

  it('the Send button asks someone whose session has ended to sign in, and sends nothing', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    const tree = await open();
    mocks.who = 'nobody';
    await click(sendButton(tree, 'Autumn news'));
    expect(h.toasts).toEqual({ success: [], error: ['Please sign in to continue.'] });
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(asked.map((request) => request.method)).toEqual(['GET']);
    expect(batches).toEqual([]);
  });
});

describe('a send that does not go through', () => {
  it('the Send button shows the provider\'s refusal, and a second Send then reaches everyone', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    provider = refused;
    await click(sendButton(await open(), 'Autumn news'));
    expect(batches).toHaveLength(1);
    expect(h.toasts).toEqual({ success: [], error: ['The email provider rejected the campaign.'] });
    expect(stored('cmp-autumn')).toMatchObject({ status: 'failed', recipients: 0 });

    // The screen: the refused send changed the campaign, so the page is
    // re-read and the card no longer reads draft.
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    const stopped = await screen();
    expect(status(stopped, 'Autumn news')).toBe('failed');

    const retry = sendButton(stopped, 'Autumn news');
    expect(isDisabled(retry)).toBe(false);
    expect(text(retry).trim()).toBe('Send');

    provider = accepted;
    await click(retry);
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
    expect(mocks.confirm).toHaveBeenLastCalledWith('Send this campaign to 3 recipients? This cannot be undone.');
    expect(batches).toHaveLength(2);
    expect(mailed(batches[1])).toEqual([mail(1), mail(2), mail(3)]);
    expect(h.toasts.success).toEqual(['Sent to 3 recipients.']);
    const after = await screen();
    expect(status(after, 'Autumn news')).toBe('sent');
    expect(text(card(after, 'Autumn news'))).toContain('3 sent');
    expect(buttonsOn(after, 'Autumn news')).toEqual([]);
  });

  it('the Send button says how far a send got when the provider stops it partway, and a second Send reaches only the rest', async () => {
    families(150);
    campaign('cmp-autumn', 'Autumn news');
    // The first hundred are accepted, the next batch is refused.
    provider = () => (batches.length === 1 ? accepted() : refused());
    await click(sendButton(await open(), 'Autumn news'));
    expect(mocks.confirm).toHaveBeenLastCalledWith('Send this campaign to 150 recipients? This cannot be undone.');
    expect(batches.map((batch) => batch.length)).toEqual([100, 50]);
    expect(h.toasts).toEqual({
      success: [],
      error: ['The email provider stopped this campaign after 100 of 150 recipients. Sending it again reaches only the rest.'],
    });
    expect(stored('cmp-autumn')).toMatchObject({ status: 'failed', recipients: 100 });

    // The screen: the card says the send stopped and how many it reached.
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    const stopped = await screen();
    expect(status(stopped, 'Autumn news')).toBe('failed');
    expect(text(card(stopped, 'Autumn news'))).toContain('100 sent before it stopped');

    const retry = sendButton(stopped, 'Autumn news');
    expect(isDisabled(retry)).toBe(false);
    expect(text(retry).trim()).toBe('Send');

    provider = accepted;
    await click(retry);
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
    expect(mocks.confirm).toHaveBeenLastCalledWith('Send this campaign to 50 recipients? This cannot be undone.');
    expect(batches.map((batch) => batch.length)).toEqual([100, 50, 50]);
    // Only the batch the provider refused goes again; no one it accepted is mailed twice.
    expect(mailed(batches[2])).toEqual(mailed(batches[1]));
    expect(new Set([...mailed(batches[0]), ...mailed(batches[2])]).size).toBe(150);
    expect(h.toasts.success).toEqual(['Sent to 50 recipients.']);
    const after = await screen();
    expect(status(after, 'Autumn news')).toBe('sent');
    expect(text(card(after, 'Autumn news'))).toContain('150 sent');
    expect(buttonsOn(after, 'Autumn news')).toEqual([]);
  });

  it('the Send button says Network error when the send never reaches the server, and Send is offered again', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    app = async (method, route) => {
      if (method === 'POST') throw new TypeError('Failed to fetch');
      return route();
    };
    await click(sendButton(await open(), 'Autumn news'));
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(asked.map((request) => request.method)).toEqual(['GET', 'POST']);
    expect(batches).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: ['Network error. Please try again.'] });
    expect(stored('cmp-autumn')).toMatchObject({ status: 'draft', recipients: 0 });
    const again = sendButton(await screen(), 'Autumn news');
    expect(isDisabled(again)).toBe(false);
    expect(text(again).trim()).toBe('Send');
  });

  it('the Send button stops being offered when the provider took the mail and the result could not be recorded', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    const tree = await open();
    // Every write after the reservation fails: the progress, and the stop.
    h.db = withFaults(db, (table, calls) => {
      if (table !== 'marketing_email_campaigns' || calls[0]?.method !== 'update') return null;
      return (calls[0].args[0] as { status?: string }).status === 'sending' ? null : { message: 'marketing_email_campaigns unavailable' };
    });
    await click(sendButton(tree, 'Autumn news'));
    expect(batches).toHaveLength(1);
    expect(mailed(batches[0])).toEqual([mail(1), mail(2), mail(3)]);
    expect(h.toasts).toEqual({
      success: [],
      error: ['The email provider accepted this campaign, but the result could not be recorded. Check the campaign before sending it again.'],
    });
    expect(stored('cmp-autumn')).toMatchObject({ status: 'sending' });

    // The screen: the card is no longer a draft and offers no Send, so the
    // campaign cannot be pressed out a second time from this page.
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    const after = await screen();
    expect(status(after, 'Autumn news')).toBe('sending');
    expect(buttonsOn(after, 'Autumn news')).toEqual([]);
  });

  it('the Send button re-reads the page when the campaign went out and the answer could not be read, so the card reads sent', async () => {
    families(3);
    campaign('cmp-autumn', 'Autumn news');
    // The route runs to the end; what comes back is the platform's own page.
    app = async (method, route) => {
      const answer = await route();
      return method === 'POST'
        ? new Response('<html><body>504 Gateway Timeout</body></html>', { status: 504, headers: { 'Content-Type': 'text/html' } })
        : answer;
    };
    await click(sendButton(await open(), 'Autumn news'));
    expect(batches).toHaveLength(1);
    expect(stored('cmp-autumn')).toMatchObject({ status: 'sent', recipients: 3 });
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);

    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    const after = await screen();
    expect(status(after, 'Autumn news')).toBe('sent');
    expect(text(card(after, 'Autumn news'))).toContain('3 sent');
    expect(buttonsOn(after, 'Autumn news')).toEqual([]);
  });
});
