'use client';

// The real cookie-consent surface for the marketing site: a first-load banner
// (Accept all / Reject non-essential / Manage preferences) and a granular
// preference center wired to /api/mkt/consent. Honors GPC silently, feeds the
// resolved analytics flag to /api/mkt/track, and is re-openable from the footer.
// Replaces the old acknowledge-only cookie notice.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Cookie, Check, Lock } from 'lucide-react';
import type { ConsentState, ConsentCategory } from '@/lib/marketing/consent';
import {
  CONSENT_UI, presetAcceptAll, presetRejectNonEssential, shouldShowBanner,
} from '@/lib/marketing/consent-ui';
import {
  getAnonymousId, detectGPC, readLocalConsent, writeLocalConsent,
  initialConsent, postConsent, trackTouchOnce,
} from '@/lib/marketing/visitor';
import { useTranslations } from '@/components/i18n/locale-provider';
import { Modal } from '@/components/ui/modal';

export const OPEN_CONSENT_EVENT = 'bubaly:open-consent';

export function ConsentManager() {
  const t = useTranslations();
  const [mounted, setMounted] = useState(false);
  const [gpc, setGpc] = useState(false);
  const [decided, setDecided] = useState(true);       // assume decided until we check (no flash)
  const [bannerOpen, setBannerOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [draft, setDraft] = useState<ConsentState | null>(null);

  // Bootstrap from local cache + browser signals; fire the analytics touch.
  useEffect(() => {
    setMounted(true);
    // Establish this browser's visitor cookie. It is not held in state: every
    // request that needs the identity carries the cookie as it is WHEN it is
    // sent, so a touch is always gated on the consent of the visitor it is
    // recorded against — never on an id captured here and since outlived.
    // (tests/a-visit-is-recorded-only-against-the-browser-that-sent-it.test.ts
    // drives this component across a cookie rotation.)
    getAnonymousId();
    const isGpc = detectGPC();
    const local = readLocalConsent();
    const effective = local?.state ?? initialConsent(isGpc);
    const hasDecided = !!local?.decided;

    setGpc(isGpc);
    setDecided(hasDecided);
    setDraft(effective);
    setBannerOpen(shouldShowBanner({ decided: hasDecided, gpc: isGpc }));

    void trackTouchOnce(effective, isGpc);
  }, []);

  // Re-open the preference center from anywhere (footer link).
  useEffect(() => {
    const open = () => { setDraft((d) => d ?? initialConsent(detectGPC())); setPrefsOpen(true); };
    window.addEventListener(OPEN_CONSENT_EVENT, open);
    return () => window.removeEventListener(OPEN_CONSENT_EVENT, open);
  }, []);

  const commit = useCallback(async (state: ConsentState, source: string) => {
    writeLocalConsent(state, true);
    setDraft(state);
    setDecided(true);
    setBannerOpen(false);
    setPrefsOpen(false);
    // Durable server record + reconcile with the resolved state; then (re)fire
    // the analytics touch if the visitor just enabled analytics.
    const resolved = (await postConsent(state, gpc, source)) ?? state;
    writeLocalConsent(resolved, true);
    setDraft(resolved);
    void trackTouchOnce(resolved, gpc);
  }, [gpc]);

  // While the first-load banner is up it sits over the bottom of the page, so a
  // keyboard user tabbing down a page focused controls hidden behind it (WCAG
  // 2.4.11), the footer's Privacy, Terms and Cookies links on every marketing
  // page among them. While it shows, the page reserves its height: as scroll
  // padding, so focus scrolls clear of it, and as padding at the end of the
  // page, so the last links can scroll above it. Both are put back when it
  // closes. A DOM lookup, not a ref: tests drive this component with stand-in
  // hooks.
  const showingBanner = bannerOpen && !prefsOpen;
  useEffect(() => {
    if (!showingBanner || typeof document === 'undefined') return;
    const banner = document.querySelector<HTMLElement>('[data-consent-banner]');
    if (!banner) return;
    const root = document.documentElement;
    const body = document.body;
    const before = { scroll: root.style.scrollPaddingBottom, pad: body.style.paddingBottom };
    const reserve = () => {
      const b = banner.getBoundingClientRect();
      const space = Math.max(0, Math.ceil(window.innerHeight - b.top + 8));
      root.style.scrollPaddingBottom = `${space}px`;
      body.style.paddingBottom = `${space}px`;
      // BackToTop, fixed at the bottom too, lifts itself to this.
      root.style.setProperty('--consent-banner-space', `${space}px`);
      // Reserving space does not move the page. Opening the preferences hides
      // the banner and drops its space (a page scrolled to its end shifts down
      // by that much), and closing them puts focus back on the footer's
      // Privacy choices BEFORE the banner returns, so the link can come back
      // under it: bring whatever has focus clear of the banner.
      const focused = document.activeElement as HTMLElement | null;
      if (!focused || focused === body || banner.contains(focused)) return;
      const r = focused.getBoundingClientRect();
      if (r.bottom > b.top && r.top < b.bottom && r.right > b.left && r.left < b.right) focused.scrollIntoView({ block: 'nearest' });
    };
    reserve();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reserve);
    observer?.observe(banner);
    window.addEventListener('resize', reserve);
    banner.addEventListener('animationend', reserve);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', reserve);
      banner.removeEventListener('animationend', reserve);
      root.style.scrollPaddingBottom = before.scroll;
      body.style.paddingBottom = before.pad;
      root.style.removeProperty('--consent-banner-space');
    };
  }, [showingBanner]);

  if (!mounted || !draft) return null;

  return (
    <>
      {/* First-load banner */}
      {bannerOpen && !prefsOpen && (
        <div
          data-consent-banner
          role="dialog"
          aria-label={t('consentManager.cookieConsent')}
          className="animate-fade-in-up fixed inset-x-[max(0.75rem,var(--safe-left))] bottom-[calc(0.75rem+var(--safe-bottom))] z-50 mx-auto max-w-2xl rounded-2xl border border-border bg-surface/95 p-3.5 shadow-glass backdrop-blur sm:inset-x-auto sm:right-4 sm:bottom-4 sm:p-5"
        >
          <div className="flex items-start gap-3">
            <span className="hidden h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand-text sm:grid">
              <Cookie className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{t('consentManager.weValueYourPrivacy')}</p>
              <p className="mt-1 text-xs leading-5 text-muted">
                We use strictly-necessary cookies to run Bubaly, plus optional first-party
                analytics to improve it. No ad trackers, no fingerprinting. Choose what you
                allow — see our{' '}
                <Link href="/cookies" className="font-medium text-brand-text hover:underline">{t('consentManager.cookiePolicy')}</Link>{' '}
                and{' '}
                <Link href="/privacy" className="font-medium text-brand-text hover:underline">{t('consentManager.privacyPolicy')}</Link>.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void commit(presetAcceptAll(), 'banner_accept_all')}
                  className="flex-1 rounded-lg coarse:min-h-11 sm:flex-none bg-brand px-4 py-2 text-xs font-semibold text-brand-fg transition hover:brightness-95"
                >
                  {t('consentManager.acceptAll')}
                </button>
                <button
                  onClick={() => void commit(presetRejectNonEssential(), 'banner_reject')}
                  className="flex-1 rounded-lg coarse:min-h-11 sm:flex-none border border-border px-4 py-2 text-xs font-semibold transition hover:bg-elevated"
                >
                  {t('consentManager.rejectNonEssential')}
                </button>
                <button
                  onClick={() => setPrefsOpen(true)}
                  className="rounded-lg coarse:min-h-11 px-3 py-2 text-xs font-semibold text-muted transition hover:text-fg"
                >
                  {t('consentManager.managePreferences')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Preference center */}
      {prefsOpen && (
        <PreferenceCenter
          initial={draft}
          gpc={gpc}
          onClose={() => { setPrefsOpen(false); if (!decided) setBannerOpen(true); }}
          onAcceptAll={() => void commit(presetAcceptAll(), 'prefs_accept_all')}
          onReject={() => void commit(presetRejectNonEssential(), 'prefs_reject')}
          onSave={(s) => void commit(s, 'prefs_save')}
        />
      )}
    </>
  );
}

function PreferenceCenter({
  initial, gpc, onClose, onAcceptAll, onReject, onSave,
}: {
  initial: ConsentState;
  gpc: boolean;
  onClose: () => void;
  onAcceptAll: () => void;
  onReject: () => void;
  onSave: (s: ConsentState) => void;
}) {
  const t = useTranslations();
  const [state, setState] = useState<ConsentState>(initial);
  const toggle = (key: ConsentCategory) => setState((s) => ({ ...s, [key]: !s[key], necessary: true }));

  // Uses the shared Modal rather than hand-rolled dialog markup. The markup here
  // declared `aria-modal="true"` — a promise that the rest of the page is inert —
  // while doing none of what makes that true: focus never entered the dialog, Tab
  // walked the page behind it, Escape did nothing, and on close focus was wherever
  // it had been left rather than back on the control that opened this.
  //
  // For a keyboard or screen-reader user that is worse than a plain div, because
  // the attribute tells assistive technology to ignore a background the user can
  // still reach. On a cookie preference centre it also means the one surface whose
  // entire job is recording a deliberate choice was the hardest to operate
  // deliberately.
  //
  // components/ui/modal.tsx already implements all of it — focus trap, Escape,
  // scroll lock, focus restore — and says so in its own header. It also labels by
  // id (`aria-labelledby`) rather than repeating the title in `aria-label`. This
  // is the same lesson as the four duplicated escapeLike helpers and the kiosk's
  // private error boundary: the fix existed and had not reached this call site.
  return (
    <Modal open onClose={onClose} title={t('consentManager.privacyPreferences')}>
      <div>
        {gpc && (
          <p className="mt-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-300">{t('consentManager.yourBrowserSendsAGlobal')}</p>
        )}

        <div className="mt-4 space-y-2.5">
          {CONSENT_UI.map((c) => {
            const on = state[c.key];
            return (
              <div key={c.key} className="flex items-start justify-between gap-3 rounded-xl border border-border bg-bg/40 p-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-semibold">
                    {t(c.labelKey)}
                    {c.locked && <Lock className="h-3 w-3 text-muted" />}
                  </p>
                  <p className="mt-0.5 text-xs leading-5 text-muted">{t(c.descriptionKey)}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={t(c.labelKey)}
                  disabled={c.locked}
                  onClick={() => !c.locked && toggle(c.key)}
                  className={
                    'relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition touch-hit-44 ' +
                    (on ? 'bg-brand' : 'bg-border') + (c.locked ? ' cursor-not-allowed opacity-70' : '')
                  }
                >
                  <span className={'absolute top-0.5 grid h-5 w-5 place-items-center rounded-full bg-white transition-all ' + (on ? 'left-[22px]' : 'left-0.5')}>
                    {on && <Check className="h-3 w-3 text-brand-text" />}
                  </span>
                </button>
              </div>
            );
          })}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button onClick={onReject} className="rounded-lg coarse:min-h-11 px-3 py-2 text-xs font-semibold text-muted transition hover:text-fg">
            {t('consentManager.rejectNonEssential')}
          </button>
          <button onClick={onAcceptAll} className="rounded-lg coarse:min-h-11 border border-border px-4 py-2 text-xs font-semibold transition hover:bg-elevated">
            {t('consentManager.acceptAll')}
          </button>
          <button onClick={() => onSave({ ...state, necessary: true })} className="rounded-lg coarse:min-h-11 bg-brand px-4 py-2 text-xs font-semibold text-brand-fg transition hover:brightness-95">
            {t('consentManager.saveChoices')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Footer / anywhere trigger to re-open the preference center. */
export function ConsentReopenLink({ className }: { className?: string }) {
  const t = useTranslations();
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent(OPEN_CONSENT_EVENT))}
      className={className ?? 'inline-flex items-center transition hover:text-fg coarse:min-h-11'}
    >
      {t('consentManager.privacyChoices')}
    </button>
  );
}
