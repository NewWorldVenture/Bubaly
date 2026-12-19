// components/auth/mfa-error-copy.tsx — the red notice a two-step (MFA) refusal
// is shown in, on Settings › Security and on the step-up form. It puts the
// refusal into one sentence of Bubaly's own, quotes Supabase's words under it
// (except for a wrong code, which needs no quote), and, when the caller has
// something to run again, offers one control: "Try again".
//
// The REAL MfaErrorNotice (and its useMfaErrorCopy), rendered with
// tests/helpers/module-harness.tsx, alone and inside the REAL StepUpForm, with
// the real classifyMfaError turning Supabase-shaped errors into what it is
// handed. Only module boundaries are replaced: React's hooks (slots), the
// locale provider (the reader's real catalogue, with production's lookup), and
// for the step-up form the Supabase browser client, the router, the browser
// sign-out helpers and the Button primitive.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { classifyMfaError, type MfaErrorKind } from '@/lib/auth/mfa';
import { getRawMessages } from '@/lib/i18n/messages';
import type { LocaleCode } from '@/lib/i18n/locales';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Fn = Mock<(...args: unknown[]) => unknown>;

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const m = vi.hoisted(() => ({
  /** The language the reader chose; the catalogue the notice is worded from. */
  locale: 'en-US',
  listFactors: null as unknown as Fn,
  challengeAndVerify: null as unknown as Fn,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
// The harness locale provider, with the translator reading the RAW catalogue of
// `m.locale` instead of always en-US: a key that catalogue lacks renders as the
// key, exactly what a reader of that language would be shown.
vi.mock('@/components/i18n/locale-provider', async () => {
  const base = (await import('./helpers/module-harness')).localeProviderModule(h);
  const { getRawMessages: raw } = await import('@/lib/i18n/messages');
  const { translate } = await import('@/lib/i18n/translate');
  type Translator = (key: string, params?: Record<string, string | number>) => string;
  const translators = new Map<string, Translator>();
  const translatorFor = (code: string): Translator => {
    const known = translators.get(code);
    if (known) return known;
    const made: Translator = (key, params) => translate(raw(code as LocaleCode), key, params);
    translators.set(code, made);
    return made;
  };
  return { ...base, useTranslations: () => translatorFor(m.locale) };
});
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { mfa: {
    listFactors: (...args: unknown[]) => m.listFactors(...args),
    challengeAndVerify: (...args: unknown[]) => m.challengeAndVerify(...args),
  } } }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/auth/browser-signout', () => ({
  captureSignOutIntent: () => ({ kind: 'session', userId: 'user-1', sessionId: 'session-1' }),
  isBrowserSignedOut: () => true,
  signOutBrowserSession: () => ({ status: 'signed-out' }),
}));

const { MfaErrorNotice } = await import('@/components/auth/mfa-error-copy');
const { StepUpForm } = await import('@/components/auth/step-up-form');

// What Supabase Auth (GoTrue) answers for each refusal the notice words
// differently, and the English sentence the reader is shown for it.
const REFUSALS: Record<MfaErrorKind, { sent: Record<string, unknown>; headline: string }> = {
  not_enabled: {
    sent: { code: 'mfa_totp_enroll_not_enabled', message: 'MFA enroll is disabled for TOTP', status: 422 },
    headline: 'Two-step sign-in isn\'t switched on for this Bubaly project yet, so Supabase refused the request. Nothing was changed.',
  },
  invalid_code: {
    sent: { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered', status: 422 },
    headline: 'That code didn\'t match. Codes change every 30 seconds — check your app and try again.',
  },
  expired: {
    sent: { code: 'mfa_challenge_expired', message: 'MFA challenge has expired, verify against another challenge or create a new challenge.', status: 422 },
    headline: 'That code expired. Enter the current one from your app.',
  },
  insufficient_aal: {
    sent: { code: 'insufficient_aal', message: 'AAL2 required to unenroll a verified factor', status: 403 },
    headline: 'Enter a current code first — Supabase needs a verified session for this.',
  },
  name_conflict: {
    sent: { code: 'mfa_factor_name_conflict', message: 'A factor with the friendly name "Bubaly 2026-12-19" for this user already exists', status: 422 },
    headline: 'An unfinished setup is in the way. Cancel it and start again.',
  },
  too_many_factors: {
    sent: { code: 'too_many_enrolled_mfa_factors', message: 'Maximum number of verified factors reached, unenroll to continue', status: 422 },
    headline: 'This account already has the most authenticators Supabase allows.',
  },
  factor_not_found: {
    sent: { code: 'mfa_factor_not_found', message: 'Factor not found', status: 404 },
    headline: 'That authenticator no longer exists. Refresh to see the current list.',
  },
  rate_limited: {
    sent: { code: 'over_request_rate_limit', message: 'Request rate limit reached', status: 429 },
    headline: 'Too many attempts. Wait a minute and try again.',
  },
  network: {
    sent: { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 },
    headline: 'Network problem — check your connection and try again.',
  },
  unknown: {
    sent: { code: 'unexpected_failure', message: 'Unexpected failure, please check server logs for more information', status: 500 },
    headline: 'Supabase Auth refused the request. Nothing was changed.',
  },
};
const KINDS = Object.keys(REFUSALS) as MfaErrorKind[];
const QUOTED_KINDS = KINDS.filter((kind) => kind !== 'invalid_code');

// The six catalogues translated from en-US; the other four are empty overlays
// (PLACEHOLDER_LOCALES in lib/i18n/messages.ts).
const TRANSLATED = ['de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'] as const;

const TOTP = { id: 'factor-totp-1', factor_type: 'totp', status: 'verified', friendly_name: 'Phone', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const NETWORK_DOWN = { data: null, error: REFUSALS.network.sent };

const logged = vi.spyOn(console, 'error');

const alerts = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.props.role === 'alert');
const buttons = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.type === 'button');
const lines = (scope: ReactNode): string[] => nodes(scope).filter((node) => node.type === 'p').map((node) => text(node));

/** The notice alone, as a caller renders it for one Supabase answer. */
function notice(sent: unknown, onRetry?: () => void): ReactNode {
  return render(h.hooks, createElement(MfaErrorNotice, { error: classifyMfaError(sent), onRetry }));
}

const stepUpPage = createElement(StepUpForm, { next: '/vault', serverReadFailed: false });
const drawStepUp = (): ReactNode => render(h.hooks, stepUpPage);
/** Mount the step-up form and let its factor read land. */
async function stepUpShown(): Promise<ReactNode> {
  drawStepUp();
  await settle();
  return drawStepUp();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  m.locale = 'en-US';
  m.listFactors = vi.fn(async () => ({ data: { all: [TOTP] }, error: null }));
  m.challengeAndVerify = vi.fn(async () => ({ data: { access_token: 'x' }, error: null }));
  logged.mockReset().mockImplementation(() => {});
});
afterEach(() => { logged.mockReset(); });

describe('the two-step error notice', () => {
  it('CONTROL-CC405615E25A the Try again button is the notice\'s one control, is named by its own words, and each press runs the caller\'s retry once', async () => {
    const onRetry = vi.fn();
    const tree = notice(REFUSALS.network.sent, onRetry);

    // One alert, holding the sentence, Supabase's words, then the button.
    const [alert, ...otherAlerts] = alerts(tree);
    expect(otherAlerts).toHaveLength(0);
    expect(lines(alert)).toEqual(['Network problem — check your connection and try again.', 'Supabase said: Failed to fetch']);

    expect(buttons(tree)).toHaveLength(1);
    const retry = byName(alert, 'Try again', 'button');
    expect(retry).toBe(buttons(tree)[0]);
    // Named by its visible text (no aria-label to drift from it), never a
    // submit for whatever form the caller wraps it in, and not disabled.
    expect(text(retry).trim()).toBe('Try again');
    expect(retry.props['aria-label']).toBeUndefined();
    expect(retry.props.type).toBe('button');
    expect(retry.props.disabled).toBeUndefined();
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);

    expect(onRetry).not.toHaveBeenCalled();
    await click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    await click(retry);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('a refusal the caller cannot run again shows the sentence with no Try again', () => {
    const tree = notice(REFUSALS.too_many_factors.sent);
    const [alert] = alerts(tree);
    expect(lines(alert)).toEqual([
      'This account already has the most authenticators Supabase allows.',
      'Supabase said: Maximum number of verified factors reached, unenroll to continue',
    ]);
    expect(buttons(tree)).toHaveLength(0);
    expect(allByName(tree, 'Try again')).toHaveLength(0);
  });

  it('the table below covers every kind of refusal the classifier can name', () => {
    expect(KINDS).toHaveLength(10);
    expect(QUOTED_KINDS).toHaveLength(9);
    expect(new Set(KINDS.map((kind) => REFUSALS[kind].headline)).size).toBe(10);
  });

  it.each(KINDS)('the %s refusal is worded in its own sentence, not a raw key', (kind) => {
    const { sent, headline } = REFUSALS[kind];
    // The fixture is what Supabase sends for this kind, not a hand-made kind.
    expect(classifyMfaError(sent).kind).toBe(kind);
    const [alert] = alerts(notice(sent, () => {}));
    expect(lines(alert)[0]).toBe(headline);
    expect(text(alert)).not.toContain('securityPanel.');
  });

  it('Supabase\'s own words are quoted under the sentence for every refusal but a wrong code, and left out when it sent none', () => {
    for (const kind of QUOTED_KINDS) {
      resetHookSlots(h.hooks);
      const { sent, headline } = REFUSALS[kind];
      const [alert] = alerts(notice(sent));
      expect(lines(alert), kind).toEqual([headline, `Supabase said: ${String(sent.message)}`]);
    }

    // A wrong code: the sentence says it all, and "Invalid TOTP code entered" is not shown.
    resetHookSlots(h.hooks);
    const wrongCode = notice(REFUSALS.invalid_code.sent);
    expect(lines(alerts(wrongCode)[0])).toEqual([REFUSALS.invalid_code.headline]);
    expect(text(wrongCode)).not.toContain('Invalid TOTP code entered');
    expect(text(wrongCode)).not.toContain('Supabase said');

    // Nothing to quote: no empty "Supabase said:" line.
    resetHookSlots(h.hooks);
    const silent = notice({ code: 'over_request_rate_limit', status: 429 });
    expect(lines(alerts(silent)[0])).toEqual(['Too many attempts. Wait a minute and try again.']);
    expect(text(silent)).not.toContain('Supabase said');
  });

  it('the sentence, the quote and the Try again name are in the reader\'s language in every translated catalogue', async () => {
    const english = getRawMessages('en-US');
    expect(TRANSLATED).toHaveLength(6);
    for (const locale of TRANSLATED) {
      resetHookSlots(h.hooks);
      m.locale = locale;
      const own = getRawMessages(locale);
      const onRetry = vi.fn();
      const tree = notice(REFUSALS.network.sent, onRetry);
      const [headline, quote] = lines(alerts(tree)[0]);

      expect(headline, locale).toBe(own['securityPanel.errorNetwork']);
      expect(headline, locale).not.toBe(english['securityPanel.errorNetwork']);
      expect(headline, locale).not.toContain('securityPanel.');
      // The quote keeps Supabase's words verbatim, with the label translated.
      expect(quote, locale).toBe(own['securityPanel.supabaseSaid'].replace('{message}', 'Failed to fetch'));
      expect(quote, locale).toContain('Failed to fetch');
      expect(quote, locale).not.toBe('Supabase said: Failed to fetch');

      const [retry] = buttons(tree);
      expect(text(retry).trim(), locale).toBe(own['securityPanel.tryAgain']);
      expect(text(retry).trim(), locale).not.toBe('Try again');
      expect(text(retry), locale).not.toContain('securityPanel.');
      await click(retry);
      expect(onRetry, locale).toHaveBeenCalledTimes(1);
    }
  });
});

describe('the two-step error notice on the step-up form', () => {
  it('Try again after a failed factor read reads again, takes the notice away while Supabase answers, and then shows the code boxes', async () => {
    let answer: (value: unknown) => void = () => {};
    m.listFactors = vi.fn()
      .mockResolvedValueOnce(NETWORK_DOWN)
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));

    let tree: ReactNode = await stepUpShown();
    expect(m.listFactors).toHaveBeenCalledTimes(1);
    expect(lines(alerts(tree)[0])).toEqual(['Network problem — check your connection and try again.', 'Supabase said: Failed to fetch']);
    expect(nodes(tree).filter((node) => node.props.role === 'group')).toHaveLength(0);

    const retry = byName(alerts(tree)[0], 'Try again', 'button');
    await click(retry);
    tree = drawStepUp();
    // The second read is out and has not answered: the refusal and its button
    // are gone (nothing to press twice), and the form says it is checking.
    expect(m.listFactors).toHaveBeenCalledTimes(2);
    expect(alerts(tree)).toHaveLength(0);
    expect(allByName(tree, 'Try again')).toHaveLength(0);
    expect(text(tree)).toContain('Checking your authenticator…');

    answer({ data: { all: [TOTP] }, error: null });
    await settle();
    tree = drawStepUp();
    expect(m.listFactors).toHaveBeenCalledTimes(2);
    expect(alerts(tree)).toHaveLength(0);
    expect(text(tree)).not.toContain('Checking your authenticator…');
    const [group] = nodes(tree).filter((node) => node.props.role === 'group');
    expect(nodes(group).filter((node) => node.type === 'input')).toHaveLength(6);
  });

  it('a Try again that Supabase refuses again shows the new refusal, still with a Try again that works', async () => {
    m.listFactors = vi.fn()
      .mockResolvedValueOnce(NETWORK_DOWN)
      .mockResolvedValueOnce({ data: null, error: REFUSALS.rate_limited.sent })
      .mockResolvedValueOnce({ data: { all: [TOTP] }, error: null });

    let tree: ReactNode = await stepUpShown();
    await click(byName(alerts(tree)[0], 'Try again', 'button'));
    tree = await stepUpShown();
    expect(m.listFactors).toHaveBeenCalledTimes(2);
    // The second refusal replaced the first: nothing of the network notice is left.
    expect(alerts(tree)).toHaveLength(1);
    expect(lines(alerts(tree)[0])).toEqual(['Too many attempts. Wait a minute and try again.', 'Supabase said: Request rate limit reached']);
    expect(text(tree)).not.toContain('Network problem');
    expect(nodes(tree).filter((node) => node.props.role === 'group')).toHaveLength(0);

    await click(byName(alerts(tree)[0], 'Try again', 'button'));
    tree = await stepUpShown();
    expect(m.listFactors).toHaveBeenCalledTimes(3);
    expect(alerts(tree)).toHaveLength(0);
    expect(nodes(tree).filter((node) => node.props.role === 'group')).toHaveLength(1);
  });
});
