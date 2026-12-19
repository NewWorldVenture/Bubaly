// components/settings/security-panel.tsx — Settings › Security › Two-step
// sign-in. A member enrols a TOTP authenticator (QR code + key), proves it with
// a six-digit code, and can remove it again; a session that has not stepped up
// must enter a current code before Supabase will unenrol a verified factor.
// Every state on the card is read back from Supabase Auth's own MFA API.
//
// The REAL SecurityPanel (and its RemoveFactorModal, MfaErrorNotice, OtpInput
// and useFormat), rendered with tests/helpers/module-harness.tsx. Only module
// boundaries are replaced: React's hooks (slots), the Supabase client (a fake
// MFA server below), the toast, the locale provider and the Button / Modal
// primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

// The fake Supabase Auth MFA API. Each method is a spy whose default answer is
// what GoTrue does for the fake account in `server`.
const mfa = vi.hoisted(() => ({
  listFactors: vi.fn(),
  getAuthenticatorAssuranceLevel: vi.fn(),
  enroll: vi.fn(),
  challengeAndVerify: vi.fn(),
  unenroll: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { mfa } }) }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
// The harness Modal, plus the description the real one renders under its title.
vi.mock('@/components/ui/modal', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { cloneElement } = await import('react');
  return {
    Modal: (props: Record<string, unknown>) => {
      const shell = ui.Modal(props);
      return shell && cloneElement<Record<string, unknown>>(shell, { 'aria-description': props.description });
    },
  };
});

const { SecurityPanel } = await import('@/components/settings/security-panel');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

type Factor = { id: string; factor_type: string; status: string; friendly_name: string | null; created_at: string };

const GOOD_CODE = '246810';
const QR = 'data:image/svg+xml;utf-8,<svg>qr</svg>';
const SECRET = 'JBSWY3DPEHPK3PXP';

let server: { factors: Factor[]; currentLevel: 'aal1' | 'aal2'; nextId: number };

const verified = (id: string, name: string, created: string): Factor =>
  ({ id, factor_type: 'totp', status: 'verified', friendly_name: name, created_at: created });

function defaults() {
  mfa.listFactors.mockImplementation(async () => ({
    data: { all: server.factors.map((f) => ({ ...f })), totp: [], phone: [] },
    error: null,
  }));
  mfa.getAuthenticatorAssuranceLevel.mockImplementation(async () => ({
    data: {
      currentLevel: server.currentLevel,
      nextLevel: server.factors.some((f) => f.status === 'verified') ? 'aal2' : server.currentLevel,
      currentAuthenticationMethods: [],
    },
    error: null,
  }));
  mfa.enroll.mockImplementation(async ({ friendlyName }: { friendlyName: string }) => {
    const id = `factor-new-${server.nextId++}`;
    server.factors.push({ id, factor_type: 'totp', status: 'unverified', friendly_name: friendlyName, created_at: '2026-12-18T23:30:00Z' });
    return { data: { id, type: 'totp', friendly_name: friendlyName, totp: { qr_code: QR, secret: SECRET, uri: `otpauth://totp/Bubaly?secret=${SECRET}` } }, error: null };
  });
  mfa.challengeAndVerify.mockImplementation(async ({ factorId, code }: { factorId: string; code: string }) => {
    const factor = server.factors.find((f) => f.id === factorId);
    if (!factor) return { data: null, error: { code: 'mfa_factor_not_found', message: 'Factor not found', status: 404 } };
    if (code !== GOOD_CODE) return { data: null, error: { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered', status: 422 } };
    factor.status = 'verified';
    server.currentLevel = 'aal2';
    return { data: { access_token: 'a', refresh_token: 'r' }, error: null };
  });
  mfa.unenroll.mockImplementation(async ({ factorId }: { factorId: string }) => {
    server.factors = server.factors.filter((f) => f.id !== factorId);
    return { data: { id: factorId }, error: null };
  });
}

const writeText = vi.fn();

function view(): ReactNode {
  return render(h.hooks, createElement(SecurityPanel));
}

/** Render, let the card's own async reads land, and render again. */
async function shown(): Promise<ReactNode> {
  view();
  await settle();
  return view();
}

/** After a click: the click's own state, then any re-read it started. */
async function after(action: Promise<void>): Promise<ReactNode> {
  await action;
  return shown();
}

const dialog = (tree: ReactNode): Node | undefined => nodes(tree).find((n) => n.props.role === 'dialog');
const alerts = (tree: ReactNode): Node[] => nodes(tree).filter((n) => n.props.role === 'alert');
const groups = (tree: ReactNode): Node[] => nodes(tree).filter((n) => n.props.role === 'group');
const digitBoxes = (scope: ReactNode): Node[] => nodes(scope).filter((n) => n.type === 'input');

/** Type a code one digit per box, re-rendering between keys as React would. */
async function typeCode(code: string, scope: (tree: ReactNode) => ReactNode): Promise<ReactNode> {
  let tree: ReactNode = view();
  const digits = code.split('');
  expect(digits.length).toBeGreaterThan(0);
  for (const [index, digit] of digits.entries()) {
    const boxes = digitBoxes(scope(tree));
    expect(boxes).toHaveLength(6);
    expect(boxes[index].props['aria-label']).toBe(`Digit ${index + 1}`);
    change(boxes[index], digit);
    tree = view();
  }
  await settle();
  return shown();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  h.timeZone = 'UTC';
  server = { factors: [], currentLevel: 'aal1', nextId: 1 };
  for (const spy of Object.values(mfa)) spy.mockReset();
  defaults();
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // Date only: the harness settles on real setTimeout. 23:30 UTC is a
  // different calendar day in Tokyo, so the factor name must be the UTC day.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-18T23:30:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the two-step sign-in card', () => {
  it('CONTROL-EC34EE357A76 a failed read shows Supabase\'s refusal with a Try again that re-reads and then shows the real state', async () => {
    mfa.listFactors.mockResolvedValueOnce({ data: null, error: { code: 'unexpected_failure', message: 'Auth service unavailable', status: 500 } });
    let tree: ReactNode = await shown();

    const [notice] = alerts(tree);
    expect(text(notice)).toContain(t('securityPanel.errorUnknown'));
    expect(text(notice)).toContain('Supabase said: Auth service unavailable');
    expect(has(tree, t('securityPanel.couldNotLoad'))).toBe(true);
    // Never a fake "Not set up" while the read failed.
    expect(has(tree, t('securityPanel.statusNotEnrolled'))).toBe(false);
    expect(allByName(tree, t('securityPanel.setUp'))).toHaveLength(0);

    const retry = byName(notice, t('securityPanel.tryAgain'), 'button');
    expect(retry.props.type).toBe('button');
    tree = await after(click(retry));

    expect(mfa.listFactors).toHaveBeenCalledTimes(2);
    expect(alerts(tree)).toHaveLength(0);
    expect(has(tree, t('securityPanel.couldNotLoad'))).toBe(false);
    expect(has(tree, t('securityPanel.statusNotEnrolled'))).toBe(true);
    expect(has(tree, t('securityPanel.sessionPasswordOnly'))).toBe(true);
  });

  it('CONTROL-AE4C9282FA83 Set up authenticator enrols a TOTP factor named for today and shows its QR code and key', async () => {
    let tree: ReactNode = await shown();
    const setUp = byName(tree, t('securityPanel.setUp'), 'button');
    expect(setUp.props.disabled).toBe(false);

    const pending = deferred<void>();
    const real = mfa.enroll.getMockImplementation() as (a: unknown) => Promise<unknown>;
    mfa.enroll.mockImplementationOnce(async (args: unknown) => { await pending.promise; return real(args); });
    const running = click(setUp);
    tree = view();
    // Busy: the button spins and cannot be pressed twice.
    const spinning = byName(tree, t('securityPanel.setUp'), 'button');
    expect(spinning.props['data-loading']).toBe(true);
    expect(spinning.props.disabled).toBe(true);
    pending.resolve();
    tree = await after(running);

    expect(mfa.unenroll).not.toHaveBeenCalled();
    expect(mfa.enroll).toHaveBeenCalledWith({ factorType: 'totp', friendlyName: 'Bubaly 2026-12-18', issuer: 'Bubaly' });
    const qr = nodes(tree).find((n) => n.type === 'img');
    expect(qr?.props.src).toBe(QR);
    expect(qr?.props.alt).toBe(t('securityPanel.qrAlt'));
    expect(text(nodes(tree).filter((n) => n.type === 'code'))).toBe(SECRET);
    expect(has(tree, t('securityPanel.scanTitle'))).toBe(true);
    expect(allByName(tree, t('securityPanel.setUp'))).toHaveLength(0);
  });

  it('CONTROL-AE4C9282FA83 after an unfinished setup the same button reads Start again and discards the old factor before enrolling', async () => {
    server.factors = [{ id: 'factor-stale', factor_type: 'totp', status: 'unverified', friendly_name: 'Bubaly 2026-12-01', created_at: '2026-12-01T10:00:00Z' }];
    let tree: ReactNode = await shown();
    expect(has(tree, t('securityPanel.pendingCleanup'))).toBe(true);
    expect(allByName(tree, t('securityPanel.setUp'))).toHaveLength(0);

    tree = await after(click(byName(tree, t('securityPanel.startOver'), 'button')));

    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'factor-stale' });
    expect(mfa.enroll).toHaveBeenCalledTimes(1);
    expect(mfa.unenroll.mock.invocationCallOrder[0]).toBeLessThan(mfa.enroll.mock.invocationCallOrder[0]);
    expect(server.factors.map((f) => f.id)).toEqual(['factor-new-1']);
    expect(has(tree, t('securityPanel.scanTitle'))).toBe(true);
    expect(has(tree, t('securityPanel.pendingCleanup'))).toBe(false);
  });

  it('CONTROL-C3C4F31C02C9 a refused enrolment shows Supabase\'s words and its Try again enrols again', async () => {
    mfa.enroll.mockResolvedValueOnce({ data: null, error: { code: 'mfa_totp_enroll_not_enabled', message: 'MFA enroll is disabled for TOTP', status: 422 } });
    let tree: ReactNode = await shown();
    tree = await after(click(byName(tree, t('securityPanel.setUp'), 'button')));

    const [notice] = alerts(tree);
    expect(text(notice)).toContain(t('securityPanel.errorNotEnabled'));
    expect(text(notice)).toContain('Supabase said: MFA enroll is disabled for TOTP');
    // Never a fake "enabled": no QR, still not set up.
    expect(nodes(tree).some((n) => n.type === 'img')).toBe(false);
    expect(has(tree, t('securityPanel.statusNotEnrolled'))).toBe(true);

    tree = await after(click(byName(notice, t('securityPanel.tryAgain'), 'button')));

    expect(mfa.enroll).toHaveBeenCalledTimes(2);
    expect(alerts(tree)).toHaveLength(0);
    expect(nodes(tree).find((n) => n.type === 'img')?.props.src).toBe(QR);
  });

  it('CONTROL-45AAC68988F9 Copy key puts the setup key on the clipboard and says so', async () => {
    let tree: ReactNode = await shown();
    tree = await after(click(byName(tree, t('securityPanel.setUp'), 'button')));

    const copy = byName(tree, t('securityPanel.copySecret'), 'button');
    expect(copy.props['aria-label']).toBe('Copy key');
    expect(copy.props.type).toBe('button');
    await click(copy);

    expect(writeText).toHaveBeenCalledWith(SECRET);
    expect(h.toasts.success).toEqual([t('securityPanel.secretCopied')]);
  });

  it('CONTROL-ABBB5619BEC5 typing the six-digit code verifies the new factor and the card then reads enrolled', async () => {
    let tree: ReactNode = await shown();
    tree = await after(click(byName(tree, t('securityPanel.setUp'), 'button')));
    const [codeGroup] = groups(tree);
    expect(codeGroup.props['aria-label']).toBe(t('securityPanel.codeLabel'));

    tree = await typeCode(GOOD_CODE, (current) => groups(current)[0]);

    expect(mfa.challengeAndVerify).toHaveBeenCalledTimes(1);
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'factor-new-1', code: GOOD_CODE });
    expect(h.toasts.success).toEqual([t('securityPanel.verified')]);
    expect(has(tree, t('securityPanel.scanTitle'))).toBe(false);
    expect(has(tree, t('securityPanel.statusEnrolled'))).toBe(true);
    expect(has(tree, t('securityPanel.sessionSteppedUp'))).toBe(true);
    expect(has(tree, 'Bubaly 2026-12-18')).toBe(true);
    expect(byName(tree, t('securityPanel.remove'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-ABBB5619BEC5 a wrong code shows the mismatch, clears the boxes and leaves the factor unverified', async () => {
    let tree: ReactNode = await shown();
    tree = await after(click(byName(tree, t('securityPanel.setUp'), 'button')));

    tree = await typeCode('135799', (current) => groups(current)[0]);

    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'factor-new-1', code: '135799' });
    const [notice] = alerts(tree);
    expect(text(notice)).toContain(t('securityPanel.errorInvalidCode'));
    expect(allByName(notice, t('securityPanel.tryAgain'))).toHaveLength(0);
    expect(digitBoxes(groups(tree)[0]).map((box) => box.props.value)).toEqual(['', '', '', '', '', '']);
    expect(has(tree, t('securityPanel.scanTitle'))).toBe(true);
    expect(server.factors[0].status).toBe('unverified');
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-C93169AB440B Verify and turn on stays off until six digits are in and cannot send a second verification while one is in flight', async () => {
    let tree: ReactNode = await shown();
    tree = await after(click(byName(tree, t('securityPanel.setUp'), 'button')));
    const verify = () => byName(view(), t('securityPanel.verify'), 'button');
    expect(verify().props.disabled).toBe(true);

    // Five digits: still off.
    for (const [index, digit] of '24681'.split('').entries()) {
      change(digitBoxes(groups(view())[0])[index], digit);
    }
    expect(verify().props.disabled).toBe(true);

    // The sixth digit verifies; while Supabase is answering the button spins.
    const answer = deferred<void>();
    const real = mfa.challengeAndVerify.getMockImplementation() as (a: unknown) => Promise<unknown>;
    mfa.challengeAndVerify.mockImplementationOnce(async (args: unknown) => { await answer.promise; return real(args); });
    change(digitBoxes(groups(view())[0])[5], '0');
    const inFlight = verify();
    expect(inFlight.props['data-loading']).toBe(true);
    expect(inFlight.props.disabled).toBe(true);

    await click(inFlight);
    expect(mfa.challengeAndVerify).toHaveBeenCalledTimes(1);

    answer.resolve();
    await settle();
    tree = await shown();
    expect(mfa.challengeAndVerify).toHaveBeenCalledTimes(1);
    expect(has(tree, t('securityPanel.statusEnrolled'))).toBe(true);
  });

  it('CONTROL-ED5D9D734540 Cancel during setup discards the unfinished factor and returns to Set up', async () => {
    let tree: ReactNode = await shown();
    tree = await after(click(byName(tree, t('securityPanel.setUp'), 'button')));
    const cancel = byName(tree, t('securityPanel.cancelSetup'), 'button');
    expect(cancel.props.disabled).toBe(false);

    tree = await after(click(cancel));

    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'factor-new-1' });
    expect(server.factors).toEqual([]);
    expect(has(tree, t('securityPanel.scanTitle'))).toBe(false);
    expect(nodes(tree).some((n) => n.type === 'img')).toBe(false);
    expect(has(tree, t('securityPanel.statusNotEnrolled'))).toBe(true);
    expect(has(tree, t('securityPanel.pendingCleanup'))).toBe(false);
    expect(byName(tree, t('securityPanel.setUp'), 'button').props.disabled).toBe(false);
  });

  describe('with two authenticators enrolled', () => {
    beforeEach(() => {
      server.factors = [
        verified('factor-phone', 'Work phone', '2026-03-04T12:00:00Z'),
        verified('factor-tablet', 'Kitchen tablet', '2026-05-06T12:00:00Z'),
      ];
    });

    it('CONTROL-A323FCED80A7 each Remove opens the removal dialog for its own authenticator', async () => {
      server.currentLevel = 'aal2';
      let tree: ReactNode = await shown();
      expect(has(tree, 'Added Mar 4, 2026')).toBe(true);
      expect(has(tree, 'Added May 6, 2026')).toBe(true);
      const removes = allByName(tree, t('securityPanel.remove'), 'button');
      expect(removes).toHaveLength(2);
      expect(dialog(tree)).toBeUndefined();

      await click(removes[1]);
      tree = view();
      expect(dialog(tree)?.props['aria-label']).toBe(t('securityPanel.removeTitle'));

      // The dialog acts on the factor whose row was pressed, not the first one.
      await click(byName(dialog(tree)!, t('securityPanel.removeConfirm'), 'button'));
      expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'factor-tablet' });
    });

    it('CONTROL-A1030E8F809C the removal dialog asks for a code only when the session has not stepped up', async () => {
      let tree: ReactNode = await shown();
      expect(has(tree, t('securityPanel.sessionNeedsStepUp'))).toBe(true);
      await click(allByName(tree, t('securityPanel.remove'), 'button')[0]);
      tree = view();
      const asking = dialog(tree)!;
      expect(groups(asking).map((g) => g.props['aria-label'])).toEqual([t('securityPanel.codeLabel')]);
      expect(byName(asking, t('securityPanel.removeConfirm'), 'button').props.disabled).toBe(true);

      resetHookSlots(h.hooks);
      server.currentLevel = 'aal2';
      tree = await shown();
      expect(has(tree, t('securityPanel.sessionSteppedUp'))).toBe(true);
      await click(allByName(tree, t('securityPanel.remove'), 'button')[0]);
      tree = view();
      const stepped = dialog(tree)!;
      expect(groups(stepped)).toHaveLength(0);
      expect(byName(stepped, t('securityPanel.removeConfirm'), 'button').props.disabled).toBe(false);
    });

    it('CONTROL-D3FAD7F7EEE2 closing the removal dialog dismisses it and removes nothing', async () => {
      server.currentLevel = 'aal2';
      let tree: ReactNode = await shown();
      await click(allByName(tree, t('securityPanel.remove'), 'button')[0]);
      tree = view();
      const modal = dialog(tree)!;
      expect(modal.props['aria-label']).toBe(t('securityPanel.removeTitle'));

      (modal.props.onClose as () => void)();
      tree = view();

      expect(dialog(tree)).toBeUndefined();
      expect(mfa.unenroll).not.toHaveBeenCalled();
      expect(allByName(tree, t('securityPanel.remove'), 'button')).toHaveLength(2);
    });

    it('CONTROL-213B61563231 typing a current code in the dialog steps up, removes that authenticator and the list drops it', async () => {
      let tree: ReactNode = await shown();
      await click(allByName(tree, t('securityPanel.remove'), 'button')[1]);

      tree = await typeCode(GOOD_CODE, (current) => dialog(current));

      expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'factor-tablet', code: GOOD_CODE });
      expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'factor-tablet' });
      expect(mfa.challengeAndVerify.mock.invocationCallOrder[0]).toBeLessThan(mfa.unenroll.mock.invocationCallOrder[0]);
      expect(h.toasts.success).toEqual([t('securityPanel.removed')]);
      expect(dialog(tree)).toBeUndefined();
      expect(has(tree, 'Kitchen tablet')).toBe(false);
      expect(has(tree, 'Work phone')).toBe(true);
      expect(allByName(tree, t('securityPanel.remove'), 'button')).toHaveLength(1);
    });

    it('CONTROL-213B61563231 a wrong code in the dialog is refused, the boxes clear and nothing is removed', async () => {
      let tree: ReactNode = await shown();
      await click(allByName(tree, t('securityPanel.remove'), 'button')[1]);

      tree = await typeCode('975310', (current) => dialog(current));

      const modal = dialog(tree)!;
      expect(text(alerts(modal)[0])).toContain(t('securityPanel.errorInvalidCode'));
      expect(digitBoxes(modal).map((box) => box.props.value)).toEqual(['', '', '', '', '', '']);
      expect(mfa.unenroll).not.toHaveBeenCalled();
      expect(server.factors).toHaveLength(2);
      expect(h.toasts.success).toEqual([]);
    });

    it('CONTROL-D4B0C553C4F4 Cancel in the dialog closes it and removes nothing', async () => {
      server.currentLevel = 'aal2';
      let tree: ReactNode = await shown();
      await click(allByName(tree, t('securityPanel.remove'), 'button')[0]);
      tree = view();
      const cancel = byName(dialog(tree)!, t('securityPanel.cancelSetup'), 'button');
      expect(cancel.props.type).toBe('button');
      expect(cancel.props.disabled).toBe(false);

      await click(cancel);
      tree = view();

      expect(dialog(tree)).toBeUndefined();
      expect(mfa.unenroll).not.toHaveBeenCalled();
      expect(allByName(tree, t('securityPanel.remove'), 'button')).toHaveLength(2);
    });

    it('CONTROL-6C5BB4902BD3 Remove authenticator in a stepped-up session removes that factor, spins while it runs and the list drops it', async () => {
      server.currentLevel = 'aal2';
      let tree: ReactNode = await shown();
      await click(allByName(tree, t('securityPanel.remove'), 'button')[0]);
      tree = view();
      const confirm = byName(dialog(tree)!, t('securityPanel.removeConfirm'), 'button');
      expect(confirm.props.type).toBe('button');

      const answer = deferred<void>();
      const real = mfa.unenroll.getMockImplementation() as (a: unknown) => Promise<unknown>;
      mfa.unenroll.mockImplementationOnce(async (args: unknown) => { await answer.promise; return real(args); });
      const running = click(confirm);
      tree = view();
      const spinning = byName(dialog(tree)!, t('securityPanel.removeConfirm'), 'button');
      expect(spinning.props['data-loading']).toBe(true);
      expect(byName(dialog(tree)!, t('securityPanel.cancelSetup'), 'button').props.disabled).toBe(true);
      answer.resolve();
      tree = await after(running);

      expect(mfa.challengeAndVerify).not.toHaveBeenCalled();
      expect(mfa.unenroll).toHaveBeenCalledTimes(1);
      expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'factor-phone' });
      expect(h.toasts.success).toEqual([t('securityPanel.removed')]);
      expect(dialog(tree)).toBeUndefined();
      expect(has(tree, 'Work phone')).toBe(false);
      expect(has(tree, 'Kitchen tablet')).toBe(true);
    });

    it('the removal dialog asks for a code only in words it can act on: a stepped-up session is not told to enter one', async () => {
      let tree: ReactNode = await shown();
      await click(allByName(tree, t('securityPanel.remove'), 'button')[0]);
      tree = view();
      expect(groups(dialog(tree)!)).toHaveLength(1);
      expect(dialog(tree)!.props['aria-description']).toBe(t('securityPanel.removeHelp'));

      resetHookSlots(h.hooks);
      server.currentLevel = 'aal2';
      tree = await shown();
      await click(allByName(tree, t('securityPanel.remove'), 'button')[0]);
      tree = view();
      const stepped = dialog(tree)!;
      expect(groups(stepped)).toHaveLength(0);
      expect(stepped.props['aria-description']).toBe('After this, your password alone signs you in again.');
      expect(String(stepped.props['aria-description'])).not.toContain('code');
    });

    it('the removal dialog cannot be dismissed while a removal is in flight, so a refusal is still shown', async () => {
      server.currentLevel = 'aal2';
      let tree: ReactNode = await shown();
      await click(allByName(tree, t('securityPanel.remove'), 'button')[0]);

      const answer = deferred<void>();
      mfa.unenroll.mockImplementationOnce(async () => {
        await answer.promise;
        return { data: null, error: { code: 'unexpected_failure', message: 'Database error deleting factor', status: 500 } };
      });
      const running = click(byName(dialog(view())!, t('securityPanel.removeConfirm'), 'button'));
      tree = view();
      (dialog(tree)!.props.onClose as () => void)();
      tree = view();
      expect(dialog(tree)).toBeDefined();

      answer.resolve();
      tree = await after(running);
      const modal = dialog(tree)!;
      expect(text(alerts(modal)[0])).toContain('Supabase said: Database error deleting factor');
      expect(has(tree, 'Work phone')).toBe(true);

      // Once it has answered, the dialog closes as usual.
      (modal.props.onClose as () => void)();
      expect(dialog(view())).toBeUndefined();
    });

    it('CONTROL-6C5BB4902BD3 a refused removal keeps the dialog open with Supabase\'s words and the authenticator stays listed', async () => {
      server.currentLevel = 'aal2';
      mfa.unenroll.mockResolvedValueOnce({ data: null, error: { code: 'unexpected_failure', message: 'Database error deleting factor', status: 500 } });
      let tree: ReactNode = await shown();
      await click(allByName(tree, t('securityPanel.remove'), 'button')[0]);

      tree = await after(click(byName(dialog(view())!, t('securityPanel.removeConfirm'), 'button')));

      const modal = dialog(tree)!;
      expect(text(alerts(modal)[0])).toContain('Supabase said: Database error deleting factor');
      expect(h.toasts.success).toEqual([]);
      expect(has(tree, 'Work phone')).toBe(true);
      expect(byName(modal, t('securityPanel.removeConfirm'), 'button').props.disabled).toBe(false);
    });
  });
});
