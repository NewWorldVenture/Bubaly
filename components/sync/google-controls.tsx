'use client';

import { useState, type FormEvent } from 'react';
import { RefreshCw, Unplug, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useConfirm } from '@/components/ui/confirm';

type RunResult = { imported: number; exported: number; skipped: number; conflicts: number; error?: string };

export function GoogleControls() {
  const t = useTranslations();
  const askConfirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function syncNow() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch('/api/sync/google/sync', { method: 'POST' });
      // A reply that arrived but is not JSON (an expired session sent to the
      // sign-in page, a gateway error page) is a failed sync with a status,
      // not a network error and not a sync that ran.
      const data = (await res.json().catch(() => null)) as (RunResult & { error?: string }) | null;
      if (!data) {
        setError(t('sync.failedStatus', { status: res.status }));
        return;
      }
      if (!res.ok || data.error) setError(data.error ?? t('sync.failedStatus', { status: res.status }));
      setResult(data);
    } catch {
      setError(t('googleControls.networkErrorPleaseTryAgain'));
    } finally {
      setBusy(false);
    }
  }

  // Disconnecting revokes the Google grant and deletes every connected Google
  // account row: it asks first, then posts the form natively.
  async function disconnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!(await askConfirm({
      title: t('connections.disconnectQ', { name: 'Google' }),
      body: t('connections.disconnectBody'),
      confirmLabel: t('googleControls.disconnect'),
    }))) return;
    formElement.submit();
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
        <form action="/api/sync/google/disconnect" method="post" onSubmit={disconnect}>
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
