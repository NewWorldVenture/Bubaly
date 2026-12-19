'use client';
// "Keep it in sync while you switch" — subscribe to the old app's live
// calendar link instead of uploading a one-time file.
//
// A family rarely switches in one evening: for a week or two, someone still
// adds the dentist in the old app. A one-time .ics file goes stale the moment
// it is saved; a subscription is re-read on the calendar-feed schedule, so the
// Bubaly calendar follows the old one until the family is ready to let it go.
//
// This is the SAME subscription the calendar settings panel makes
// (addCalendarFeed in app/(app)/dashboard/sync/feeds/actions.ts): one row per
// URL per family, re-synced rather than added twice, removed again if its
// first sync fails. Only the link the parent pastes is read — never the old
// app's site, and never with a password.
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { Link2, Loader2, RefreshCw } from 'lucide-react';
import { addCalendarFeed } from '@/app/(app)/dashboard/sync/feeds/actions';
import { normalizeFeedUrl } from '@/lib/calendar/feeds';
import { useTranslations } from '@/components/i18n/locale-provider';

export function KeepInSync({ appName, hintKey }: { appName: string; hintKey?: string }) {
  const tr = useTranslations();
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const usable = normalizeFeedUrl(url) !== null;

  function subscribe(e: React.FormEvent) {
    e.preventDefault();
    if (!usable) return;
    start(async () => {
      setMessage(null);
      const res = await addCalendarFeed({ name: tr('switchSync.feedName', { app: appName }), url });
      if (!res.ok) { setMessage({ ok: false, text: res.error }); return; }
      setUrl('');
      setMessage({
        ok: true,
        text: res.alreadySubscribedAs != null
          ? tr('calendarSync.alreadySubscribedResynced', { name: res.alreadySubscribedAs })
          : tr('switchSync.subscribed', { count: res.imported ?? 0 }),
      });
    });
  }

  return (
    <form onSubmit={subscribe} className="rounded-2xl border border-border bg-surface/40 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold"><RefreshCw className="h-4 w-4 text-brand-text" aria-hidden /> {tr('switchSync.title')}</p>
      <p className="mt-1 text-xs text-muted">{tr('switchSync.body', { app: appName })}</p>
      {hintKey && <p className="mt-1 text-xs text-muted">{tr(hintKey)}</p>}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <label className="min-w-0 flex-1">
          <span className="sr-only">{tr('switchSync.linkLabel', { app: appName })}</span>
          <span className="flex items-center gap-2 rounded-xl border border-border bg-bg px-3 py-2 focus-within:border-brand">
            <Link2 className="h-4 w-4 shrink-0 text-muted" aria-hidden />
            <input
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={tr('switchSync.placeholder')}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </span>
        </label>
        <button type="submit" disabled={pending || !usable} className="btn-cta justify-center">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />} {tr('switchSync.subscribe')}
        </button>
      </div>
      <p className="mt-2 text-[11px] text-muted">{tr('switchSync.noNeedToUpload')}</p>
      {message && (
        <p role={message.ok ? 'status' : 'alert'} className={message.ok ? 'mt-2 text-xs text-emerald-600' : 'mt-2 text-xs text-danger'}>
          {message.text}{' '}
          {message.ok && <Link href="/dashboard/sync" className="font-medium text-brand-text">{tr('switchSync.manage')}</Link>}
        </p>
      )}
    </form>
  );
}
