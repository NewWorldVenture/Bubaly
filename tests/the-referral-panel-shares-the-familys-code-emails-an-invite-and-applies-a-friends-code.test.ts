// components/referrals/referral-panel.tsx — the panel on /referrals. Everyone
// in the family sees the family's code and link with a copy button each and a
// Share button. A parent or an adult (canManage) also gets the "Email an
// invite" form (while the program is on), the "Have a referral code?" box
// (until the family has been referred) and the list of families invited.
//
// The real ReferralPanel, rendered with tests/helpers/module-harness.tsx. The
// module boundaries are the two server actions and the browser's clipboard and
// share sheet. `useTransition` keeps a real pending flag here (the harness one
// is always false) so the Sending… / Applying… states can be seen.
import { createElement } from 'react';
import { Check, Copy } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  apply: vi.fn(),
  send: vi.fn(),
  /** What an async transition threw: in the browser, the route error boundary. */
  thrown: [] as unknown[],
}));

vi.mock('react', async (original) => {
  const slotted = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks) as Record<string, unknown>;
  const useState = slotted.useState as <T>(initial: T) => [T, (value: T) => void];
  return {
    ...slotted,
    useTransition: () => {
      const [pending, setPending] = useState(false);
      const start = (run: () => unknown) => {
        setPending(true);
        void Promise.resolve()
          .then(run)
          .catch((error: unknown) => { server.thrown.push(error); })
          .finally(() => setPending(false));
      };
      return [pending, start];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/app/(app)/referrals/actions', () => ({
  applyReferralCodeAction: server.apply,
  sendReferralEmailAction: server.send,
}));

const { ReferralPanel } = await import('@/components/referrals/referral-panel');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const CODE = 'LOVELACE-9QX2';
const LINK = 'https://bubaly.test/r/LOVELACE-9QX2';
type PanelProps = Parameters<typeof ReferralPanel>[0];
const base: PanelProps = {
  code: CODE,
  link: LINK,
  rewardLabel: '$15',
  enabled: true,
  alreadyReferred: false,
  canManage: true,
  rows: [
    { id: 'r1', email: 'grace@example.org', status: 'rewarded', rewardCents: 1500, createdAt: '2026-11-03T12:00:00Z' },
    { id: 'r2', email: null, status: 'signed_up', rewardCents: 1500, createdAt: '2026-11-20T12:00:00Z' },
  ],
};

let props: PanelProps = base;
const panel = (over: Partial<PanelProps> = {}) => {
  props = { ...props, ...over };
  return render(h.hooks, createElement(ReferralPanel, props));
};

const clipboard = { writeText: vi.fn() };
const share = vi.fn();

function byTitle(tree: ReturnType<typeof panel>, title: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'button' && node.props.title === title);
  expect(found).toHaveLength(1);
  return found[0];
}
const icon = (node: Node) => nodes(node.props.children as never).find((child) => child.type === Check || child.type === Copy)?.type;
const emailInput = (tree: ReturnType<typeof panel>) => {
  const found = nodes(tree).filter((node) => node.type === 'input' && node.props.id === 'referral-invite-email');
  expect(found).toHaveLength(1);
  return found[0];
};
const codeInput = (tree: ReturnType<typeof panel>) => {
  const found = nodes(tree).filter((node) => node.type === 'input' && node.props.placeholder === 'SMITH-7K4Q');
  expect(found).toHaveLength(1);
  return found[0];
};
const emailForms = (tree: ReturnType<typeof panel>) => nodes(tree).filter((node) => node.type === 'form');
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  props = base;
  server.apply.mockReset();
  server.send.mockReset();
  server.thrown = [];
  clipboard.writeText.mockReset().mockResolvedValue(undefined);
  share.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the referral panel', () => {
  it('shows a manager the code, link, the families invited with their status and earned reward', () => {
    const tree = panel();
    const shown = text(tree);
    expect(shown).toContain(CODE);
    expect(shown).toContain(LINK);
    expect(shown).toContain('grace@example.org');
    expect(shown).toContain('Rewarded');
    expect(shown).toContain('$15.00');
    expect(shown).toContain('Invited family');
    expect(shown).toContain('Signed up');
  });

  it('CONTROL-819CDC78D3B8 the Copy code button copies the family code and shows a check for a moment', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const button = byTitle(panel(), 'Copy code');
    expect(button.props.title).toBe(t('referral.copyCode'));
    expect(icon(button)).toBe(Copy);
    await (button.props.onClick as () => Promise<void>)();
    expect(clipboard.writeText).toHaveBeenCalledWith(CODE);
    const copied = panel();
    expect(icon(byTitle(copied, 'Copy code'))).toBe(Check);
    // Only the code button flips, not the link one.
    expect(icon(byTitle(copied, 'Copy link'))).toBe(Copy);
    vi.advanceTimersByTime(1500);
    expect(icon(byTitle(panel(), 'Copy code'))).toBe(Copy);
  });

  it('CONTROL-819CDC78D3B8 a copy the browser refuses says it could not copy and shows no check', async () => {
    clipboard.writeText.mockRejectedValueOnce(new Error('NotAllowedError'));
    await click(byTitle(panel(), 'Copy code'));
    expect(h.toasts.error).toEqual(['Could not copy']);
    expect(icon(byTitle(panel(), 'Copy code'))).toBe(Copy);
  });

  it('CONTROL-CAD049CCAE36 the Copy link button copies the referral link and shows a check on that button', async () => {
    const button = byTitle(panel(), 'Copy link');
    expect(icon(button)).toBe(Copy);
    await click(button);
    expect(clipboard.writeText).toHaveBeenCalledWith(LINK);
    expect(clipboard.writeText).not.toHaveBeenCalledWith(CODE);
    const tree = panel();
    expect(icon(byTitle(tree, 'Copy link'))).toBe(Check);
    expect(icon(byTitle(tree, 'Copy code'))).toBe(Copy);
  });

  it('CONTROL-F7C763D0680B the Share button opens the share sheet with the code, reward and link', async () => {
    vi.stubGlobal('navigator', { clipboard, share });
    const button = byName(panel(), 'Share', 'button');
    await click(button);
    expect(share).toHaveBeenCalledWith({
      title: 'Join my family on Bubaly',
      text: `Use my code ${CODE} and get $15!`,
      url: LINK,
    });
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-F7C763D0680B the Share button copies the link where the browser has no share sheet', async () => {
    await click(byName(panel(), 'Share', 'button'));
    expect(clipboard.writeText).toHaveBeenCalledWith(LINK);
    expect(icon(byTitle(panel(), 'Copy link'))).toBe(Check);
  });

  it('CONTROL-70161B65B8D4 CONTROL-59606C627649 CONTROL-0B9EE5CFD147 the email form sends the typed address through its labelled field and clears it', async () => {
    server.send.mockResolvedValueOnce({ ok: true, email: 'friend.hopper@example.org' });
    let tree = panel();
    const labels = nodes(tree).filter((node) => node.type === 'label' && node.props.htmlFor === 'referral-invite-email');
    expect(labels).toHaveLength(1);
    expect(text(labels[0])).toBe('A friend’s email');
    const field = emailInput(tree);
    expect(field.props.type).toBe('email');
    expect(field.props.value).toBe('');

    change(field, '  Friend.Hopper@Example.org ');
    tree = panel();
    expect(emailInput(tree).props.value).toBe('  Friend.Hopper@Example.org ');
    const theForm = form(tree);
    expect(theForm.props['data-testid']).toBe('referral-email-form');
    await submit(theForm);
    expect(server.send).toHaveBeenCalledTimes(1);
    expect(server.send).toHaveBeenCalledWith('Friend.Hopper@Example.org');
    expect(h.toasts.success).toEqual(['Invite sent to friend.hopper@example.org']);
    expect(emailInput(panel()).props.value).toBe('');
  });

  it('CONTROL-803F37727ADB the Send invite submit button is off while the field is blank and shows Sending… while it sends', async () => {
    let tree = panel();
    const button = byName(tree, 'Send invite', 'button');
    expect(button.props.type).toBe('submit');
    expect(nodes(form(tree)).includes(button)).toBe(true);
    expect(button.props.disabled).toBe(true);

    change(emailInput(tree), '   ');
    expect(byName(panel(), 'Send invite', 'button').props.disabled).toBe(true);

    change(emailInput(panel()), 'kid@example.org');
    tree = panel();
    expect(byName(tree, 'Send invite', 'button').props.disabled).toBe(false);

    const reply = deferred<{ ok: true; email: string }>();
    server.send.mockReturnValueOnce(reply.promise);
    await submit(form(tree));
    const sending = byName(panel(), 'Sending…', 'button');
    expect(sending.props.disabled).toBe(true);
    reply.resolve({ ok: true, email: 'kid@example.org' });
    await settle();
    await settle();
    const after = byName(panel(), 'Send invite', 'button');
    expect(after.props.type).toBe('submit');
    expect(after.props.disabled).toBe(true);
  });

  it('CONTROL-803F37727ADB a refused invite shows the server reason and keeps the address for another try', async () => {
    server.send.mockResolvedValueOnce({ ok: false, reason: 'Daily email limit reached.' });
    change(emailInput(panel()), 'again@example.org');
    await submit(form(panel()));
    expect(server.send).toHaveBeenCalledWith('again@example.org');
    expect(h.toasts.error).toEqual(['Daily email limit reached.']);
    expect(h.toasts.success).toEqual([]);
    const tree = panel();
    expect(emailInput(tree).props.value).toBe('again@example.org');
    expect(byName(tree, 'Send invite', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-803F37727ADB an invite that never reaches the server says so, keeps the address and frees the button', async () => {
    server.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    change(emailInput(panel()), 'offline@example.org');
    await submit(form(panel()));
    await settle();
    expect(server.send).toHaveBeenCalledWith('offline@example.org');
    // Not thrown to the route error boundary, which would replace the page.
    expect(server.thrown).toEqual([]);
    expect(h.toasts.error).toEqual([t('referralActions.couldNotSendEmail')]);
    expect(h.toasts.success).toEqual([]);
    const tree = panel();
    expect(emailInput(tree).props.value).toBe('offline@example.org');
    const button = byName(tree, 'Send invite', 'button');
    expect(button.props.disabled).toBe(false);
  });

  it('CONTROL-70161B65B8D4 the email form is not offered while the program is paused, or to a member who cannot manage', () => {
    const paused = panel({ enabled: false });
    expect(text(paused)).toContain('The referral program is currently paused.');
    expect(emailForms(paused)).toHaveLength(0);
    resetHookSlots(h.hooks);
    const member = panel({ enabled: true, canManage: false });
    expect(emailForms(member)).toHaveLength(0);
    expect(nodes(member).filter((node) => node.type === 'input')).toHaveLength(0);
    // The member still gets the code, link and share controls.
    expect(byTitle(member, 'Copy code').props.onClick).toBeTypeOf('function');
    expect(byName(member, 'Share', 'button').props.onClick).toBeTypeOf('function');
    expect(text(member)).not.toContain('grace@example.org');
  });

  it('CONTROL-B82E686109A5 the code box upper-cases what is typed', () => {
    const tree = panel();
    expect(text(tree)).toContain('Have a referral code?');
    expect(codeInput(tree).props.value).toBe('');
    change(codeInput(tree), 'smith-7k4q');
    expect(codeInput(panel()).props.value).toBe('SMITH-7K4Q');
  });

  it('CONTROL-33B4C67E1C01 the Apply button applies the trimmed code, shows Applying… meanwhile, then confirms and clears', async () => {
    let tree = panel();
    expect(byName(tree, 'Apply', 'button').props.disabled).toBe(true);
    change(codeInput(tree), '  hopper-2b8z ');
    tree = panel();
    const apply = byName(tree, 'Apply', 'button');
    expect(apply.props.disabled).toBe(false);

    const reply = deferred<{ ok: true }>();
    server.apply.mockReturnValueOnce(reply.promise);
    await click(apply);
    expect(server.apply).toHaveBeenCalledWith('HOPPER-2B8Z');
    expect(byName(panel(), 'Applying…', 'button').props.disabled).toBe(true);
    reply.resolve({ ok: true });
    await settle();
    await settle();
    expect(h.toasts.success).toEqual(['Referral code applied! 🎉']);
    tree = panel();
    expect(codeInput(tree).props.value).toBe('');
    expect(byName(tree, 'Apply', 'button').props.disabled).toBe(true);
    // The action revalidates /referrals; the page then hands the panel
    // alreadyReferred and the box goes away.
    const referred = panel({ alreadyReferred: true });
    expect(text(referred)).not.toContain('Have a referral code?');
    expect(nodes(referred).filter((node) => node.type === 'input' && node.props.placeholder === 'SMITH-7K4Q')).toHaveLength(0);
  });

  it('CONTROL-33B4C67E1C01 a code the server refuses shows its reason and keeps the code', async () => {
    server.apply.mockResolvedValueOnce({ ok: false, code: 'not_found', reason: 'We could not find that code.' });
    change(codeInput(panel()), 'nope-0000');
    await click(byName(panel(), 'Apply', 'button'));
    expect(server.apply).toHaveBeenCalledWith('NOPE-0000');
    expect(h.toasts.error).toEqual(['We could not find that code.']);
    expect(h.toasts.success).toEqual([]);
    expect(codeInput(panel()).props.value).toBe('NOPE-0000');
  });

  it('CONTROL-33B4C67E1C01 a code that never reaches the server says so, keeps the code and frees Apply', async () => {
    server.apply.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    change(codeInput(panel()), 'away-1234');
    await click(byName(panel(), 'Apply', 'button'));
    await settle();
    expect(server.apply).toHaveBeenCalledWith('AWAY-1234');
    expect(server.thrown).toEqual([]);
    expect(h.toasts.error).toEqual([t('referralActions.couldNotApplyCode')]);
    expect(h.toasts.success).toEqual([]);
    const tree = panel();
    expect(codeInput(tree).props.value).toBe('AWAY-1234');
    expect(byName(tree, 'Apply', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-33B4C67E1C01 the code box is not offered to a family already referred or to a member who cannot manage', () => {
    expect(nodes(panel({ alreadyReferred: true })).filter((node) => node.type === 'button' && text(node) === 'Apply')).toHaveLength(0);
    resetHookSlots(h.hooks);
    expect(nodes(panel({ alreadyReferred: false, canManage: false })).filter((node) => node.type === 'button' && text(node) === 'Apply')).toHaveLength(0);
  });
});
