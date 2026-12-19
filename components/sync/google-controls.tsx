'use client';

import { useState } from 'react';
import { RefreshCw, Unplug, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';

type RunResult = { imported: number; exported: number; skipped: number; conflicts: number; error?: string };

export function GoogleControls() {
  const t = useTranslations();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function syncNow() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch('/api/sync/google/sync', { method: 'POST' });
      const data = (await res.json()) as RunResult & { error?: string };
      if (!res.ok || data.error) setError(data.error ?? t('sync.failedStatus', { status: res.status }));
      setResult(data);
    } catch {
      setError(t('googleControls.networkErrorPleaseTryAgain'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button
          onClick={syncNow}
          disabled={busy}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-medium text-brand-fg shadow-glow transition hover:brightness-95 disabled:opacity-50 coarse:min-h-11"
        >
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> {busy ? 'Syncing…' : 'Sync now'}
        </button>
        <form action="/api/sync/google/disconnect" method="post">
          <button
            type="submit"
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-4 text-sm font-medium transition hover:bg-elevated coarse:min-h-11"
          >
            <Unplug className="h-4 w-4" /> {t('googleControls.disconnect')}
          </button>
        </form>
      </div>

      {result && !error && (
        <div className="flex items-center gap-2 rounded-xl border border-success/25 bg-success/10 p-3 text-sm text-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>
            {t('googleControls.syncedImported')} {result.imported}{t('googleControls.exported')} {result.exported}{t('googleControls.skipped')} {result.skipped}
            {result.conflicts ? `, ${result.conflicts} conflict(s) need review` : ''}.
          </span>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-danger/25 bg-danger/10 p-3 text-sm text-danger">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}
    </div>
  );
}
