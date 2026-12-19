'use client';

// components/helpers/helper-link-reveal.tsx — the one time a helper pass link
// is visible. Only its hash is stored, so once this panel is closed the link
// cannot be shown again; a parent who loses it makes a new link (which also
// switches the old one off).
//
// Every way of handing it over costs the family nothing: copy, the phone's own
// share sheet, a text from the parent's own phone (an sms: link with the
// message filled in), or a QR code drawn on this device.

import { useMemo, useState } from 'react';
import { Check, Copy, MessageSquare, Share2, X } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';
import { QrCode } from '@/components/ui/qr-code';
import type { RevealedLink } from '@/components/helpers/helper-pass-manager';

export function HelperLinkReveal({ link, onDone }: { link: RevealedLink; onDone: () => void }) {
  const t = useTranslations();
  const { error: toastError } = useToast();
  const [copied, setCopied] = useState(false);
  const url = useMemo(() => (typeof window === 'undefined' ? link.path : `${window.location.origin}${link.path}`), [link.path]);
  const message = t('helpers.shareMessage', { name: link.helperName, link: url });
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const smsHref = `sms:${(link.phone ?? '').replace(/[^\d+]/g, '')}?&body=${encodeURIComponent(message)}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      toastError(t('helpers.couldNotCopy'));
    }
  }

  async function share() {
    try {
      await navigator.share({ title: t('helpers.shareTitle'), text: message });
    } catch { /* the person closed the share sheet */ }
  }

  return (
    <section aria-labelledby="helper-link" className="space-y-3 rounded-2xl border-2 border-brand/50 bg-brand/5 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="helper-link" className="text-base font-bold">{t('helpers.linkReadyFor', { name: link.helperName })}</h2>
          <p className="mt-0.5 text-xs font-semibold text-amber-600 dark:text-amber-400">{t('helpers.linkShownOnce')}</p>
        </div>
        <Button type="button" size="icon" variant="ghost" className="h-11 w-11 flex-shrink-0" onClick={onDone} aria-label={t('helpers.closeLink')}>
          <X className="h-4 w-4" aria-hidden />
        </Button>
      </div>
      <p className="break-all rounded-xl border border-border bg-surface px-3 py-2 font-mono text-xs">{url}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={copy}>
          {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
          {copied ? t('helpers.copied') : t('helpers.copyLink')}
        </Button>
        {canShare && (
          <Button type="button" variant="secondary" onClick={share}><Share2 className="h-4 w-4" aria-hidden /> {t('helpers.share')}</Button>
        )}
        <a href={smsHref} className="inline-flex h-11 items-center gap-2 rounded-xl border border-border bg-elevated px-5 text-sm font-semibold hover:bg-elevated/70">
          <MessageSquare className="h-4 w-4" aria-hidden /> {t('helpers.textIt')}
        </a>
      </div>
      <p className="text-xs text-muted">{t('helpers.textItExplain')}</p>
      <div className="flex flex-col items-center gap-1 pt-1">
        <QrCode value={url} size={200} className="rounded-xl bg-white p-2" />
        <p className="text-xs text-muted">{t('helpers.scanToOpen')}</p>
      </div>
    </section>
  );
}
