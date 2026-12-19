// components/auth/legal-consent.tsx — the "By continuing, you agree to …" line
// under the ways in on /login and /signup. It is one sentence from the
// catalogue with three placeholders, and each placeholder is rendered as a
// link: the Terms of Service, the Acceptable Use Policy, the Privacy Policy.
//
// Its one control is that link, drawn three times from one JSX line. It writes
// nothing and takes no role or plan, so there is nothing to refuse: it is shown
// to a visitor who has no session yet. A link has no handler to call, so
// "following" it here is what the browser does with its href from the screen's
// address, and the outcome is read from the real things on the other end: the
// edge's answer to a signed-out visit (the real middleware), and the heading of
// the page that route's own page function renders.
//
// The REAL LegalConsent, inside the real LoginForm and SignupForm, inside the
// real /login and /signup pages and the real (auth) layout, rendered with
// tests/helpers/module-harness.tsx. Only boundaries are replaced: the request
// (next/headers carries the language cookie), the locale provider
// (production's `translate` over the strings the surface ships, with no English
// to fall back on), the request-reading ScopedLocaleProvider (the real
// `scopeMessages` over the real catalogue), the router and query string, the
// sign-in, sign-up, OAuth and SMS network clients, the server actions, the
// Supabase session lookup the middleware makes, the toast, the Button
// primitive, the neighbours the layout merely places (logo, theme toggle,
// language bar) and the database-backed answers block under a legal page.
import { existsSync, readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROTECTED, PUBLIC, matchesPrefix } from '@/lib/auth/route-access';
import { LOCALES, type LocaleCode } from '@/lib/i18n/locales';
import { getMessages, getRawMessages } from '@/lib/i18n/messages';
import { AUTH_SCOPE, MARKETING_SCOPE, scopeMessages } from '@/lib/i18n/scopes';
import { sourceFiles } from './helpers/hover-reveals';
import { allByName, byName, click, expand, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

const env = vi.hoisted(() => ({
  /** The language the request resolved to (its cookie). */
  locale: 'en-US',
  /** The strings the surface's provider put in the browser. */
  messages: {} as Record<string, string>,
  /** What the layout asked its provider to ship. */
  namespaces: undefined as readonly string[] | 'all' | undefined,
  /** The screen's query string. */
  query: new URLSearchParams(),
  router: { push: () => {}, refresh: () => {}, replace: () => {}, back: () => {}, prefetch: () => {} },
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/headers', async () => {
  const { LOCALE_COOKIE } = await import('@/lib/i18n/locales');
  return {
    cookies: async () => ({ get: (name: string) => (name === LOCALE_COOKIE ? { name, value: env.locale } : undefined) }),
    headers: async () => ({ get: () => null }),
  };
});
// The provider's own lookup: `translate` over what was shipped. A key the
// surface did not ship renders as the key.
vi.mock('@/components/i18n/locale-provider', async () => {
  const { translate } = await import('@/lib/i18n/translate');
  const rest = (await import('./helpers/module-harness')).localeProviderModule(h);
  return { ...rest, useTranslations: () => (key: string, params?: Record<string, string | number>) => translate(env.messages, key, params) };
});
// The real one reads the request for the language; this takes it from the test
// and narrows the real catalogue exactly as it does.
vi.mock('@/components/i18n/scoped-locale-provider', async () => {
  const { getMessages: catalogue } = await import('@/lib/i18n/messages');
  const { scopeMessages: narrow } = await import('@/lib/i18n/scopes');
  return {
    ScopedLocaleProvider: ({ namespaces, children }: { namespaces: readonly string[] | 'all'; children: ReactNode }) => {
      const all = catalogue(env.locale as LocaleCode);
      env.namespaces = namespaces;
      env.messages = namespaces === 'all' ? all : narrow(all, namespaces);
      return children;
    },
  };
});
// A router link would carry this mark; the consent links must not (they are
// plain anchors, so the sign-in screen never prefetches a legal page).
vi.mock('next/link', async () => {
  const { createElement: el } = await import('react');
  return { default: (props: Record<string, unknown>) => el('a', { ...props, 'data-router-link': true }) };
});
vi.mock('next/navigation', () => ({ useRouter: () => env.router, useSearchParams: () => env.query }));
// The neighbours the (auth) layout places around a screen.
vi.mock('@/components/brand/logo', async () => {
  const { createElement: el } = await import('react');
  return { Logo: () => el('a', { href: '/', 'aria-label': 'Bubaly home' }) };
});
vi.mock('@/components/theme/theme-toggle', () => ({ ThemeToggle: () => null }));
vi.mock('@/components/i18n/language-picker', () => ({ LanguageBar: () => null }));
// What the two forms reach the network and the server through.
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/lib/auth/password-client', () => ({
  signInWithOwnedSession: vi.fn(), verifySmsWithOwnedSession: vi.fn(), isPasswordSessionCurrent: () => true,
}));
vi.mock('@/lib/auth/signup-client', () => ({ signUpWithOwnedVerifier: vi.fn() }));
vi.mock('@/lib/auth/pkce-initiation-client', () => ({ signInWithOwnedOAuth: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signInWithOtp: vi.fn() } }) }));
vi.mock('@/app/(auth)/actions', () => ({ resolveLandingPathAction: vi.fn(), stitchIdentityAction: vi.fn() }));
vi.mock('@/app/(auth)/signup/actions', () => ({ rememberReferralCodeAction: vi.fn() }));
// The middleware's session lookup: nobody is signed in.
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
}));
// The answers block under a legal document reads the database.
vi.mock('@/components/marketing/marketing-aeo-section', () => ({ MarketingAeoSection: () => null }));

const { LegalConsent } = await import('@/components/auth/legal-consent');
const { default: AuthLayout } = await import('@/app/(auth)/layout');
const { default: LoginPage } = await import('@/app/(auth)/login/page');
const { default: SignupPage } = await import('@/app/(auth)/signup/page');
const { LegalPage } = await import('@/components/marketing/legal');
const { default: TermsPage } = await import('@/app/(marketing)/terms/page');
const { default: AcceptableUsePage } = await import('@/app/(marketing)/acceptable-use/page');
const { default: PrivacyPage } = await import('@/app/(marketing)/privacy/page');
const { middleware } = await import('@/middleware');

// The three links, in the order the English sentence names them: where each
// goes, the key that names it, and the real route it opens.
const LINKS = [
  { href: '/terms', name: 'legalConsent.termsOfService', route: 'app/(marketing)/terms/page.tsx', page: TermsPage },
  { href: '/acceptable-use', name: 'legalConsent.acceptableUsePolicy', route: 'app/(marketing)/acceptable-use/page.tsx', page: AcceptableUsePage },
  { href: '/privacy', name: 'legalConsent.privacyPolicy', route: 'app/(marketing)/privacy/page.tsx', page: PrivacyPage },
] as const;
type Destination = (typeof LINKS)[number];
const HREFS = LINKS.map((link) => link.href);

const ENGLISH = 'By continuing, you agree to Bubaly’s Terms of Service and Acceptable Use Policy, and acknowledge our Privacy Policy.';
const ENGLISH_LINKS = [['Terms of Service', '/terms'], ['Acceptable Use Policy', '/acceptable-use'], ['Privacy Policy', '/privacy']];

// The whole sentence a reader sees, links included, in the seven catalogues
// that word it themselves.
const SENTENCES = {
  'en-US': ENGLISH,
  'de-DE': 'Mit dem Fortfahren stimmen Sie den Nutzungsbedingungen und der Richtlinie zur zulässigen Nutzung von Bubaly zu und bestätigen unsere Datenschutzerklärung.',
  'es-ES': 'Al continuar, aceptas los Términos del servicio y la Política de uso aceptable de Bubaly, y reconoces nuestra Política de privacidad.',
  'fr-FR': "En continuant, vous acceptez les Conditions d'utilisation et la Politique d'utilisation acceptable de Bubaly, et reconnaissez notre Politique de confidentialité.",
  'it-IT': "Continuando, accetti i Termini di servizio e l'Informativa sull'uso accettabile di Bubaly e prendi atto della nostra Informativa sulla privacy.",
  'nl-NL': 'Door verder te gaan ga je akkoord met de Servicevoorwaarden en het Beleid voor aanvaardbaar gebruik van Bubaly, en erken je ons Privacybeleid.',
  'pt-PT': 'Ao continuar, aceita os Termos de serviço e a Política de utilização aceitável do Bubaly, e reconhece a nossa Política de privacidade.',
} as const satisfies Partial<Record<LocaleCode, string>>;
/** The overlays that word nothing here and read the sentence of the language they extend. */
const INHERITS: [LocaleCode, LocaleCode][] = [['en-GB', 'en-US'], ['es-MX', 'es-ES'], ['es-US', 'es-ES'], ['fr-CA', 'fr-FR']];

function one<T>(found: T[], what: string): T {
  expect(found, what).toHaveLength(1);
  return found[0];
}

/** Put in the browser what a surface's provider ships for a language. */
function ship(locale: LocaleCode, namespaces: readonly string[]): void {
  env.locale = locale;
  env.messages = scopeMessages(getMessages(locale), namespaces);
}

/** The line on its own, with whatever was shipped. */
const alone = (props: { className?: string } = {}) => render(h.hooks, createElement(LegalConsent, props));

/** A signed-out visitor's screen: the real page inside the real (auth) layout. */
async function screen(page: () => ReactNode, locale: LocaleCode = 'en-US'): Promise<ReactNode> {
  env.locale = locale;
  return render(h.hooks, await AuthLayout({ children: createElement(page) }));
}

/** The one paragraph on a screen that reads `sentence`. */
const consentLine = (tree: ReactNode, sentence: string) =>
  one(nodes(tree).filter((node) => node.type === 'p' && text(node) === sentence), `the paragraph reading "${sentence}"`);
const linksIn = (line: Node) => nodes(line).filter((node) => node.type === 'a');
const namedLinks = (line: Node) => linksIn(line).map((link) => [text(link), link.props.href]);

const TAB_STOPS = new Set(['a', 'button', 'input', 'select', 'textarea']);
/** What the Tab key walks, in document order. */
const tabStops = (tree: ReactNode) => nodes(tree).filter((node) =>
  typeof node.type === 'string' && TAB_STOPS.has(node.type) && node.props.tabIndex !== -1 && !node.props.disabled
  && (node.type !== 'a' || typeof node.props.href === 'string'));

/** Where the browser goes on following a link from the address it is shown at. */
const follow = (link: Node, from: string) => new URL(String(link.props.href), from);

/** What the edge answers a signed-out browser that navigates to `path`. */
const signedOutVisit = (path: string) => middleware(new NextRequest(`https://www.bubaly.com${path}`, {
  method: 'GET', headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html' },
}));

/** The heading a visitor reads on the page a link opens: the real route's own page, in the request's language. */
async function headingOf(destination: Destination, locale: LocaleCode): Promise<string> {
  env.locale = locale;
  const route = await destination.page();
  const legal = one(nodes(route).filter((node) => node.type === LegalPage), `the document ${destination.route} renders`);
  expect(legal.props.path).toBe(destination.href);
  const document = expand(await LegalPage(legal.props as Parameters<typeof LegalPage>[0]), h.hooks);
  return text(one(nodes(document).filter((node) => node.type === 'h1'), `the heading of ${destination.href}`));
}

const supabaseEnv = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY };

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  env.locale = 'en-US';
  env.messages = {};
  env.namespaces = undefined;
  env.query = new URLSearchParams();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.invalid';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
  vi.stubGlobal('window', { location: { origin: 'https://www.bubaly.com', hash: '', href: 'https://www.bubaly.com/login' } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (supabaseEnv.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = supabaseEnv.url;
  if (supabaseEnv.key === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY; else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = supabaseEnv.key;
});

describe('the legal consent line', () => {
  it('CONTROL-6C9F4962D9C3 on the sign-in screen Terms of Service, Acceptable Use Policy and Privacy Policy are three links, and each opens the public page of that name for a visitor who is not signed in', async () => {
    env.query = new URLSearchParams({ redirect: '/join?token=invite-7' });
    const tree = await screen(LoginPage);
    // The words reached the line through the scope the (auth) layout itself declares.
    expect(env.namespaces).toBe(AUTH_SCOPE);

    const line = consentLine(tree, ENGLISH);
    expect(namedLinks(line)).toEqual(ENGLISH_LINKS);
    const links = linksIn(line);

    // Under the form and its password link, above the way to sign up.
    const stops = tabStops(tree);
    const forgot = byName(tree, 'Forgot your password?', 'a');
    const create = byName(tree, 'Create an account', 'a');
    expect(stops.slice(at(stops, forgot) + 1, at(stops, create))).toEqual(links);

    expect(LINKS).toHaveLength(3);
    for (const [index, destination] of LINKS.entries()) {
      const [name, href] = ENGLISH_LINKS[index];
      // Located the way a reader or a screen reader finds it: by its name, once on the screen.
      const link = byName(tree, name, 'a');
      expect(allByName(tree, name), name).toHaveLength(1);
      expect(link).toBe(links[index]);
      expect(href).toBe(destination.href);

      // Following it from the invite's sign-in address: the same site, that path, nothing carried along.
      const landed = follow(link, 'https://www.bubaly.com/login?redirect=%2Fjoin%3Ftoken%3Dinvite-7');
      expect(landed.href, name).toBe(`https://www.bubaly.com${destination.href}`);

      // That path is a real route, and the edge lets a signed-out visitor through to it.
      expect(existsSync(destination.route), destination.route).toBe(true);
      expect(matchesPrefix(landed.pathname, PUBLIC), name).toBe(true);
      const answer = await signedOutVisit(landed.pathname);
      expect(answer.status, name).toBe(200);
      expect(answer.headers.get('location'), name).toBeNull();
      expect(answer.headers.get('x-middleware-next'), name).toBe('1');

      // And the page it opens is headed with the words the link used.
      expect(await headingOf(destination, 'en-US'), name).toBe(name);
    }

    // The same visitor is turned back from a page that does need a session, so
    // the three answers above are a decision and not the edge letting all through.
    expect(matchesPrefix('/dashboard', PROTECTED)).toBe(true);
    const refused = await signedOutVisit('/dashboard');
    expect(refused.status).toBe(307);
    expect(new URL(refused.headers.get('location') ?? '').pathname).toBe('/login');
  });

  it('CONTROL-6C9F4962D9C3 the three links stay under every way in: sign-in by email or by phone, and sign-up at the choices, the email form and the phone form', async () => {
    // Sign-in: the email form, then the phone form it swaps to.
    let tree = await screen(LoginPage);
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(1);
    expect(namedLinks(consentLine(tree, ENGLISH))).toEqual(ENGLISH_LINKS);
    await click(byName(tree, 'Continue with phone', 'button'));
    tree = await screen(LoginPage);
    expect(text(tree)).toContain('What’s your phone number?');
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(0);
    expect(namedLinks(consentLine(tree, ENGLISH))).toEqual(ENGLISH_LINKS);

    // Sign-up: the choices, with the line between them and the way back to sign in.
    resetHookSlots(h.hooks);
    tree = await screen(SignupPage);
    expect(env.namespaces).toBe(AUTH_SCOPE);
    const line = consentLine(tree, ENGLISH);
    expect(namedLinks(line)).toEqual(ENGLISH_LINKS);
    const stops = tabStops(tree);
    const lastChoice = byName(tree, 'Continue without email', 'button');
    const signIn = byName(tree, 'Sign in', 'a');
    expect(stops.slice(at(stops, lastChoice) + 1, at(stops, signIn))).toEqual(linksIn(line));

    // The email form, where the visitor is about to type a password.
    await click(byName(tree, 'Continue with email', 'button'));
    tree = await screen(SignupPage);
    const form = one(nodes(tree).filter((node) => node.type === 'form'), 'the sign-up form');
    expect(nodes(form).filter((node) => typeof node.props.name === 'string').map((field) => field.props.name)).toEqual(['fullName', 'email', 'password']);
    const underForm = consentLine(tree, ENGLISH);
    expect(namedLinks(underForm)).toEqual(ENGLISH_LINKS);
    // Outside the form: a link here is never a field of it, and Enter in a field cannot reach it.
    expect(nodes(form)).not.toContain(underForm);
    const submitButton = byName(form, 'Create account', 'button');
    const formStops = tabStops(tree);
    expect(formStops.slice(at(formStops, submitButton) + 1, at(formStops, byName(tree, 'Sign in', 'a')))).toEqual(linksIn(underForm));

    // The phone form.
    resetHookSlots(h.hooks);
    tree = await screen(SignupPage);
    await click(byName(tree, 'Continue with phone', 'button'));
    tree = await screen(SignupPage);
    expect(text(tree)).toContain('What’s your phone number?');
    expect(namedLinks(consentLine(tree, ENGLISH))).toEqual(ENGLISH_LINKS);

    // Those two forms are the only places the line is mounted, and each mounts it once.
    const mounts = [...sourceFiles('app'), ...sourceFiles('components')]
      .filter((file) => readFileSync(file, 'utf8').includes('<LegalConsent')).sort();
    expect(mounts).toEqual(['components/auth/login-form.tsx', 'components/auth/signup-form.tsx']);
    expect(mounts.map((file) => readFileSync(file, 'utf8').split('<LegalConsent').length - 1)).toEqual([1, 1]);
  });

  it('CONTROL-6C9F4962D9C3 each link is a plain anchor the browser follows as a page load: named by its own text, in the tab order, with no handler, no new tab and no router prefetch', () => {
    ship('en-US', AUTH_SCOPE);
    const tree = alone();
    // The component renders the paragraph and nothing around it.
    const line = one(nodes(tree).filter((node) => typeof node.type === 'string' && node.type !== 'a'), 'the only non-link element');
    expect(line.type).toBe('p');
    expect(nodes(tree)[0]).toBe(line);
    expect(text(line)).toBe(ENGLISH);

    const links = linksIn(line);
    expect(links).toHaveLength(3);
    expect(tabStops(tree)).toEqual(links);
    for (const [index, link] of links.entries()) {
      const [name, href] = ENGLISH_LINKS[index];
      expect(byName(tree, name, 'a')).toBe(link);
      expect(link.props.href).toBe(href);
      // Its name is its visible text: nothing overrides or hides it.
      expect(text(link)).toBe(name);
      expect(link.props['aria-label']).toBeUndefined();
      expect(link.props['aria-hidden']).toBeUndefined();
      expect(link.props.role).toBeUndefined();
      expect(link.props.tabIndex).toBeUndefined();
      // The browser does the navigation: nothing can swallow the click or the key,
      // it stays in this tab, and it is not a file download.
      expect(link.props.onClick).toBeUndefined();
      expect(link.props.onKeyDown).toBeUndefined();
      expect(link.props.target).toBeUndefined();
      expect(link.props.download).toBeUndefined();
      // Not a router link, so showing or hovering it fetches nothing
      // (tests/e2e/auth-navigation-prefetch-boundary.spec.ts holds the same in a browser).
      expect(link.props['data-router-link']).toBeUndefined();
      expect(link.props.prefetch).toBeUndefined();
    }

    // The words between the links are text in the same paragraph, spaced as the sentence is.
    expect(text(line).split(/Terms of Service|Acceptable Use Policy|Privacy Policy/))
      .toEqual(['By continuing, you agree to Bubaly’s ', ' and ', ', and acknowledge our ', '.']);

    // Its one prop is the paragraph's spacing, which the sign-in screen sets itself.
    resetHookSlots(h.hooks);
    const spaced = alone({ className: 'mt-5 text-center text-xs leading-5 text-muted' });
    expect(nodes(spaced)[0].props.className).toBe('mt-5 text-center text-xs leading-5 text-muted');
    expect(namedLinks(nodes(spaced)[0])).toEqual(ENGLISH_LINKS);
  });

  it('CONTROL-6C9F4962D9C3 in all eleven languages the sentence is in the reader’s language and each link is named exactly as the page it opens is headed', async () => {
    const codes = LOCALES.map((locale) => locale.code);
    expect(codes).toHaveLength(11);
    const english = Object.fromEntries(LINKS.map((link) => [link.href, getMessages('en-US')[link.name]]));
    const rendered = new Map<LocaleCode, string>();

    for (const code of codes) {
      resetHookSlots(h.hooks);
      // The sign-in and sign-up screens ship only the auth scope.
      ship(code, AUTH_SCOPE);
      const line = nodes(alone())[0];
      const sentence = text(line);
      rendered.set(code, sentence);
      // A whole sentence: no placeholder left unfilled, no key shown in place of words.
      expect(sentence, code).not.toMatch(/[{}]/);
      expect(sentence, code).not.toContain('legalConsent.');
      expect(sentence.endsWith('.'), code).toBe(true);

      // All three links, each to its own page.
      const links = linksIn(line);
      expect(links.map((link) => link.props.href).sort(), code).toEqual([...HREFS].sort());
      for (const destination of LINKS) {
        const link = one(links.filter((candidate) => candidate.props.href === destination.href), `${code} ${destination.href}`);
        const name = text(link);
        expect(name, `${code} ${destination.href}`).toBe(getMessages(code)[destination.name]);
        expect(name, `${code} ${destination.href}`).toMatch(/^\p{Lu}[\p{L}' ]+$/u);
        // The page that link opens, rendered for the same reader, is headed with the same words.
        expect(await headingOf(destination, code), `${code} ${destination.href}`).toBe(name);
      }
    }

    // Seven catalogues word it themselves, pinned word for word, and six of
    // the seven are not the English: the sentence and each of the three names.
    const pinned = Object.entries(SENTENCES) as [LocaleCode, string][];
    expect(pinned.map(([code]) => code)).toEqual(['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT']);
    for (const [code, sentence] of pinned) expect(rendered.get(code), code).toBe(sentence);
    expect(new Set(pinned.map(([, sentence]) => sentence)).size).toBe(7);
    for (const code of ['de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'] as const) {
      expect(getRawMessages(code)['legalConsent.sentence'], code).toBeTruthy();
      for (const destination of LINKS) {
        expect(getRawMessages(code)[destination.name], `${code} ${destination.name}`).toBeTruthy();
        expect(getMessages(code)[destination.name], `${code} ${destination.name}`).not.toBe(english[destination.href]);
      }
    }
    // The four overlays read the sentence of the language they extend.
    expect(INHERITS).toHaveLength(4);
    for (const [overlay, base] of INHERITS) expect(rendered.get(overlay), overlay).toBe(rendered.get(base));
    expect(new Set(rendered.values()).size).toBe(7);

    // The scope is what carries it: a surface that does not ship `legalConsent`
    // would show the reader the key and no link, so a dropped scope fails here.
    resetHookSlots(h.hooks);
    ship('en-US', MARKETING_SCOPE);
    const unshipped = nodes(alone())[0];
    expect(text(unshipped)).toBe('legalConsent.sentence');
    expect(linksIn(unshipped)).toHaveLength(0);

    // Through the real layout and page, a French visitor's sign-up screen is French.
    resetHookSlots(h.hooks);
    const french = consentLine(await screen(SignupPage, 'fr-FR'), SENTENCES['fr-FR']);
    expect(namedLinks(french)).toEqual([
      ["Conditions d'utilisation", '/terms'], ["Politique d'utilisation acceptable", '/acceptable-use'], ['Politique de confidentialité', '/privacy'],
    ]);
  });

  it('CONTROL-6C9F4962D9C3 an Italian visitor reads “l\'Informativa sull\'uso accettabile”: the article in front of the Acceptable Use link is elided, on sign-in and on sign-up', async () => {
    const italian = SENTENCES['it-IT'];
    const screens = [LoginPage, SignupPage];
    expect(screens).toHaveLength(2);
    for (const page of screens) {
      resetHookSlots(h.hooks);
      const tree = await screen(page, 'it-IT');
      expect(env.namespaces).toBe(AUTH_SCOPE);
      const line = consentLine(tree, italian);
      expect(namedLinks(line)).toEqual([
        ['Termini di servizio', '/terms'], ["Informativa sull'uso accettabile", '/acceptable-use'], ['Informativa sulla privacy', '/privacy'],
      ]);

      // The link's name opens on a vowel, so the article before it is «l'», flush
      // against the link, as the catalogue writes it everywhere else
      // ("Leggi l'informativa sulla privacy"). «la Informativa» is not Italian.
      const acceptableUse = byName(tree, "Informativa sull'uso accettabile", 'a');
      expect(linksIn(line)[1]).toBe(acceptableUse);
      const [before, after] = text(line).split(text(acceptableUse));
      expect(before).toBe("Continuando, accetti i Termini di servizio e l'");
      expect(after).toBe(' di Bubaly e prendi atto della nostra Informativa sulla privacy.');
      expect(text(line)).not.toMatch(/\bla Informativa\b/);
      // The apostrophe belongs to the sentence, not to the link's name: the page it opens is headed without it.
      expect(await headingOf(LINKS[1], 'it-IT')).toBe(text(acceptableUse));
    }
  });

  it('CONTROL-6C9F4962D9C3 a translation that puts the links in another order is shown in its own order, and one that leaves a link out still shows the rest of its sentence', () => {
    const shipped = scopeMessages(getMessages('en-US'), AUTH_SCOPE);

    // A language whose grammar wants the privacy policy first.
    env.messages = { ...shipped, 'legalConsent.sentence': 'Our {privacy} comes first; then the {terms}, and last the {acceptableUse}.' };
    const reordered = nodes(alone())[0];
    expect(text(reordered)).toBe('Our Privacy Policy comes first; then the Terms of Service, and last the Acceptable Use Policy.');
    expect(namedLinks(reordered)).toEqual([['Privacy Policy', '/privacy'], ['Terms of Service', '/terms'], ['Acceptable Use Policy', '/acceptable-use']]);

    // A sentence that opens and closes on a link, with nothing before or after.
    resetHookSlots(h.hooks);
    env.messages = { ...shipped, 'legalConsent.sentence': '{terms} · {acceptableUse} · {privacy}' };
    const bare = nodes(alone())[0];
    expect(text(bare)).toBe('Terms of Service · Acceptable Use Policy · Privacy Policy');
    expect(namedLinks(bare)).toEqual(ENGLISH_LINKS);
    expect(linksIn(bare).every((link) => text(link).length > 0)).toBe(true);

    // A translation that dropped one placeholder: the other two links and every word still render.
    resetHookSlots(h.hooks);
    env.messages = { ...shipped, 'legalConsent.sentence': 'Read the {terms} and the {privacy} before you continue.' };
    const dropped = nodes(alone())[0];
    expect(text(dropped)).toBe('Read the Terms of Service and the Privacy Policy before you continue.');
    expect(namedLinks(dropped)).toEqual([['Terms of Service', '/terms'], ['Privacy Policy', '/privacy']]);
  });
});
