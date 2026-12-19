'use client';

// Hover/focus tooltips for the "All Services" catalog. Two pieces:
//   • useServiceDescriptions() — the merged description map. Starts from the
//     bundled code DEFAULTS (instant, zero-latency tooltips) and lazily overlays
//     any super-admin overrides fetched once from /api/services/descriptions
//     (module-memoized so all instances share one fetch).
//   • <ServiceTooltip> — wraps a catalog cell; on hover/focus it shows a single
//     FIXED-position card anchored to the trigger, so it never clips inside the
//     modal's scroll container. Keyboard-accessible (focus shows it too).

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SERVICE_DESCRIPTIONS, mergeServiceDescriptions } from '@/lib/services/descriptions';
import { cn } from '@/lib/utils/cn';

// One shared, cached overrides fetch across every hook consumer.
//
// Only an ANSWER is cached. A read that failed — the route answers 503 while
// the database is down, or the request never got out — resolves to "no
// overrides" for the consumers already waiting on it, and is then forgotten, so
// the next catalog to open asks again. Remembered as `{}`, one transient failure
// hid every super-admin description until the page was reloaded.
let overridesCache: Record<string, string> | null = null;
let overridesPromise: Promise<Record<string, string>> | null = null;

function fetchOverrides(): Promise<Record<string, string>> {
  if (overridesCache) return Promise.resolve(overridesCache);
  if (!overridesPromise) {
    overridesPromise = fetch('/api/services/descriptions', { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error(`overrides read answered ${r.status}`);
        const d = (await r.json()) as { overrides?: Record<string, string> };
        overridesCache = d.overrides ?? {};
        return overridesCache;
      })
      .catch((err: unknown) => {
        // Cosmetic: the built-in descriptions still render. Logged so a failing
        // override read is findable rather than invisible.
        console.error('[service-tooltip] overrides read failed', err);
        overridesPromise = null;
        return {};
      });
  }
  return overridesPromise;
}

/** The merged service-description map: bundled defaults + lazily-loaded overrides. */
export function useServiceDescriptions(): Record<string, string> {
  const [map, setMap] = useState<Record<string, string>>(() =>
    overridesCache ? mergeServiceDescriptions(overridesCache) : SERVICE_DESCRIPTIONS,
  );
  useEffect(() => {
    let active = true;
    void fetchOverrides().then(
      (ov) => { if (active) setMap(mergeServiceDescriptions(ov)); },
      // Cosmetic: the built-in descriptions still render. Logged so a failing
      // override read is findable rather than invisible.
      (err: unknown) => console.error('[service-tooltip] overrides read failed', err),
    );
    return () => { active = false; };
  }, []);
  return map;
}

type Pos = { top: number; left: number; placement: 'top' | 'bottom' };

/** Wraps a catalog cell and shows a fixed tooltip anchored to it on hover/focus. */
export function ServiceTooltip({ label, description, children }: {
  label: string; description: string; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);

  const show = useCallback(() => {
    const el = ref.current;
    if (!el || !description) return;
    const r = el.getBoundingClientRect();
    // Prefer above; flip below when there isn't room at the top.
    const placement: 'top' | 'bottom' = r.top > 150 ? 'top' : 'bottom';
    setPos({
      left: Math.min(Math.max(r.left + r.width / 2, 160), window.innerWidth - 160),
      top: placement === 'top' ? r.top - 8 : r.bottom + 8,
      placement,
    });
  }, [description]);

  const hide = useCallback(() => setPos(null), []);

  return (
    // A SUPPRESSION, and a false positive. This div is not a control: it wraps
    // whatever `children` it is given and delegates that child's events, which
    // is why it has no role and no name. The keyboard path the rule asks for is
    // already here and two lines below the mouse one — `onFocusCapture` /
    // `onBlurCapture`, so the tooltip appears when the wrapped control is
    // TABBED to, not only when it is hovered. Giving the wrapper a role or a
    // tabIndex would put a second, nameless stop in the tab order in front of
    // the real control.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      ref={ref}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocusCapture={show}
      onBlurCapture={hide}
    >
      {children}
      {pos && typeof document !== 'undefined' && createPortal(
        <div
          role="tooltip"
          style={{
            position: 'fixed', left: pos.left, top: pos.top, transform: `translate(-50%, ${pos.placement === 'top' ? '-100%' : '0'})`,
            zIndex: 90,
          }}
          className={cn(
            'popover-surface pointer-events-none w-72 max-w-[80vw] p-3 text-left',
            'animate-fade-in',
          )}
        >
          <p className="text-xs font-bold text-fg">{label}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>
        </div>,
        document.body,
      )}
    </div>
  );
}
