'use client';

// components/onboarding/try-preview-carryover.tsx — "From your preview: N things
// ready to add" on the onboarding Done step.
//
// A visitor who tried Bubaly on the homepage before signing up left their
// preview in this browser (lib/onboarding/try-preview). Here it comes back as a
// short ticked list, so the new family's first useful result is the thing they
// already asked for. Nothing is written until the parent presses Add; "Not now"
// forgets the preview. With no preview saved — every family that did not come
// from the homepage try-out — this renders nothing at all.
import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useHydrationSafeFormat } from '@/components/i18n/use-format';
import type { Format } from '@/lib/utils/format';
import { trackOnboarding } from '@/lib/analytics/onboarding-track';
import { addTryPreviewItemsAction, type TryPreviewItemResult } from '@/app/onboarding/try-preview-actions';
import {
  mapTryPreviewItem,
  readTryPreview,
  TRY_PREVIEW_STORAGE_KEY,
  type TryPreview,
  type TryPreviewItem,
  type TryPreviewKind,
} from '@/lib/onboarding/try-preview';

const KIND_LABEL: Record<TryPreviewKind, string> = {
  event: 'onboardingTryPreview.kindEvent',
  task: 'onboardingTryPreview.kindTask',
  grocery: 'onboardingTryPreview.kindGrocery',
};

const STATUS_LABEL: Record<TryPreviewItemResult['status'], string> = {
  added: 'onboardingTryPreview.statusAdded',
  already: 'onboardingTryPreview.statusAlready',
  failed: 'onboardingTryPreview.statusFailed',
};

function forgetPreview(): void {
  try { window.localStorage.removeItem(TRY_PREVIEW_STORAGE_KEY); } catch { /* storage unavailable: nothing to forget */ }
}

/**
 * The date (and time, for a timed event) an item shows, in the reader's language.
 * A day is formatted as the DATE it names; a timed event through the shared
 * zone-aware formatter (components/i18n/use-format.ts).
 */
function itemDetail(item: TryPreviewItem, timeZone: string, fmt: Format): string {
  try {
    if (item.kind === 'grocery') return item.quantity ?? '';
    const mapped = mapTryPreviewItem(item, timeZone);
    if (mapped.kind === 'event' && !mapped.allDay) return fmt.fmtDateTime(mapped.startsAt);
    const day = mapped.kind === 'event' ? mapped.startsAt.slice(0, 10) : mapped.kind === 'task' ? mapped.dueDate : null;
    return day ? fmt.fmtDate(day) : '';
  } catch {
    return '';
  }
}

export function TryPreviewCarryOver({ familyId, telemetryUser = null }: { familyId: string | null; telemetryUser?: string | null }) {
  const tr = useTranslations();
  const fmt = useHydrationSafeFormat();
  const [preview, setPreview] = useState<TryPreview | null>(null);
  const [selected, setSelected] = useState<boolean[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Record<number, TryPreviewItemResult> | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!familyId) return;
    let raw: string | null = null;
    try { raw = window.localStorage.getItem(TRY_PREVIEW_STORAGE_KEY); } catch { return; }
    if (raw === null) return;
    const read = readTryPreview(raw, new Date());
    // Stale, broken or empty: there is nothing to offer, and nothing worth keeping.
    if (!read) { forgetPreview(); return; }
    setPreview(read);
    setSelected(read.items.map(() => true));
    trackOnboarding('try_preview_offered', 'step', telemetryUser);
  }, [familyId, telemetryUser]);

  if (!familyId || !preview || dismissed) return null;

  async function add(indices: number[]) {
    if (busy || !preview || !familyId || indices.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await addTryPreviewItemsAction({ familyId, savedAt: preview.savedAt, items: indices.map((i) => preview.items[i]) });
      if (!res.ok) { setError(res.error); return; }
      const next: Record<number, TryPreviewItemResult> = { ...(results ?? {}) };
      for (const result of res.data.results) {
        const index = indices[result.index];
        if (index !== undefined) next[index] = { ...result, index };
      }
      setResults(next);
      if (Object.values(next).some((r) => r.status !== 'failed')) {
        // Something from it is in the family now; the copy in this browser has
        // done its job. A failed item stays on screen with Try again.
        forgetPreview();
        trackOnboarding('try_preview_added', 'step', telemetryUser);
      }
    } catch {
      setError(tr('onboardingTryPreview.couldNotAdd'));
    } finally {
      setBusy(false);
    }
  }

  function notNow() {
    if (busy) return;
    forgetPreview();
    setDismissed(true);
    trackOnboarding('try_preview_dismissed', 'step', telemetryUser);
  }

  const items = preview.items;
  const chosen = items.map((_, i) => i).filter((i) => selected[i]);

  if (results) {
    const done = Object.values(results).sort((a, b) => a.index - b.index);
    const addedCount = done.filter((r) => r.status === 'added').length;
    const failedIndices = done.filter((r) => r.status === 'failed').map((r) => r.index);
    return (
      <section className="mt-6 rounded-2xl border border-brand/30 bg-brand/5 p-4 text-left" data-testid="try-preview-carryover"
        aria-labelledby="try-preview-heading">
        <h2 id="try-preview-heading" className="flex items-center gap-2 text-sm font-semibold">
          <Wand2 className="h-4 w-4 text-brand-text" />
          {addedCount === 0 ? tr('onboardingTryPreview.nothingAdded')
            : tr(addedCount === 1 ? 'onboardingTryPreview.addedOne' : 'onboardingTryPreview.addedOther', { count: addedCount })}
        </h2>
        <ul className="mt-3 space-y-1.5" aria-label={tr('onboardingTryPreview.itemsLabel')}>
          {done.map((r) => (
            <li key={r.index} className="flex items-start gap-2 text-sm">
              {r.status === 'failed'
                ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                : <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{r.title}</span>
                <span className="block text-xs text-muted">
                  {tr(KIND_LABEL[r.kind])} · {tr(STATUS_LABEL[r.status])}{r.status === 'failed' && r.error ? ` · ${r.error}` : ''}
                </span>
              </span>
            </li>
          ))}
        </ul>
        {failedIndices.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">
              {tr(failedIndices.length === 1 ? 'onboardingTryPreview.failedOne' : 'onboardingTryPreview.failedOther', { count: failedIndices.length })}
            </p>
            <Button size="sm" variant="secondary" loading={busy} disabled={busy} onClick={() => void add(failedIndices)}>
              {tr('onboardingTryPreview.tryAgain')}
            </Button>
          </div>
        )}
        {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
      </section>
    );
  }

  return (
    <section className="mt-6 rounded-2xl border border-brand/30 bg-brand/5 p-4 text-left" data-testid="try-preview-carryover"
      aria-labelledby="try-preview-heading">
      <h2 id="try-preview-heading" className="flex items-center gap-2 text-sm font-semibold">
        <Wand2 className="h-4 w-4 text-brand-text" />
        {tr(items.length === 1 ? 'onboardingTryPreview.titleOne' : 'onboardingTryPreview.titleOther', { count: items.length })}
      </h2>
      <p className="mt-1 text-xs text-muted">{tr('onboardingTryPreview.subtitle')}</p>
      <ul className="mt-3 space-y-1" aria-label={tr('onboardingTryPreview.itemsLabel')}>
        {items.map((item, i) => {
          const kind = mapTryPreviewItem(item, preview.timeZone).kind;
          const detail = itemDetail(item, preview.timeZone, fmt);
          return (
            <li key={i}>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg px-1 py-1.5 hover:bg-brand/10">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-brand" checked={selected[i] ?? false} disabled={busy}
                  onChange={(e) => { const on = e.target.checked; setSelected((prev) => prev.map((v, k) => (k === i ? on : v))); }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.title}</span>
                  <span className="block text-xs text-muted">{tr(KIND_LABEL[kind])}{detail ? ` · ${detail}` : ''}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button size="sm" loading={busy} disabled={busy || chosen.length === 0} onClick={() => void add(chosen)}>
          {tr('onboardingTryPreview.add')}
        </Button>
        <button type="button" disabled={busy} onClick={notNow}
          className="text-sm font-medium text-muted transition hover:text-fg disabled:opacity-50">
          {tr('onboardingTryPreview.notNow')}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
    </section>
  );
}
