'use client';

// Linking with other families: make a one-time code, enter one, and for each
// linked family choose what this family shares, or end the link. Every change
// is this family's own side only; the engine decides again before it writes.

import { useState } from 'react';
import { Copy, KeyRound, Link2, ShieldOff, Unlink } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { useConfirm } from '@/components/ui/confirm';
import { useToast } from '@/components/ui/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import {
  createLinkCodeAction, endLinkAction, redeemLinkCodeAction, updateLinkSharingAction,
  type KinViewer, type LinkView,
} from '@/lib/family-os/kin/actions';
import type { KinScope } from '@/lib/family-os/kin/types';
import { useKinStep } from './use-kin-step';

const SCOPES: Array<{ scope: KinScope; title: string; body: string }> = [
  { scope: 'availability', title: 'linkedFamilies.scopeAvailability', body: 'linkedFamilies.scopeAvailabilityHint' },
  { scope: 'invites', title: 'linkedFamilies.scopeInvites', body: 'linkedFamilies.scopeInvitesHint' },
  { scope: 'attendee_names', title: 'linkedFamilies.scopeNames', body: 'linkedFamilies.scopeNamesHint' },
];

function MakeCode() {
  const t = useTranslations();
  const { fmtDateTime } = useFormat();
  const toast = useToast();
  const { pending, run } = useKinStep();
  const [label, setLabel] = useState('');
  const [made, setMade] = useState<{ code: string; expiresAt: string; label: string } | null>(null);

  const copy = async () => {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made.code);
      toast.success(t('linkedFamilies.codeCopied'));
    } catch {
      toast.error(t('linkedFamilies.codeNotCopied'));
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{t('linkedFamilies.makeCodeTitle')}</CardTitle>
          <CardDescription>{t('linkedFamilies.makeCodeHint')}</CardDescription>
        </div>
        <KeyRound className="h-5 w-5 shrink-0 text-muted" aria-hidden />
      </CardHeader>
      {made ? (
        <div className="space-y-3">
          <p className="text-sm">{t('linkedFamilies.codeFor', { label: made.label })}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded-xl border border-border bg-elevated px-4 py-2 font-mono text-lg font-semibold tracking-wider" aria-live="polite">{made.code}</code>
            <Button type="button" variant="outline" size="sm" onClick={copy}>
              <Copy className="h-4 w-4" aria-hidden /> {t('linkedFamilies.copyCode')}
            </Button>
          </div>
          <p className="text-xs text-muted">{t('linkedFamilies.codeOnce', { when: fmtDateTime(made.expiresAt) })}</p>
          <Button type="button" variant="ghost" size="sm" onClick={() => { setMade(null); setLabel(''); }}>{t('linkedFamilies.done')}</Button>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const name = label.trim();
            run(() => createLinkCodeAction(name), { onDone: (r) => setMade({ code: r.code, expiresAt: r.expiresAt, label: name }) });
          }}
        >
          <Field label={t('linkedFamilies.whatYouCallThem')} hint={t('linkedFamilies.whatYouCallThemHint')} required>
            {(id, c) => <Input {...c} id={id} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder={t('linkedFamilies.labelPlaceholder')} />}
          </Field>
          <Button type="submit" loading={pending} disabled={!label.trim()}>{t('linkedFamilies.makeCode')}</Button>
        </form>
      )}
    </Card>
  );
}

function EnterCode() {
  const t = useTranslations();
  const { pending, run } = useKinStep();
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{t('linkedFamilies.enterCodeTitle')}</CardTitle>
          <CardDescription>{t('linkedFamilies.enterCodeHint')}</CardDescription>
        </div>
        <Link2 className="h-5 w-5 shrink-0 text-muted" aria-hidden />
      </CardHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => redeemLinkCodeAction(code.trim(), label.trim()), {
            success: t('linkedFamilies.linkedNow'),
            onDone: () => { setCode(''); setLabel(''); },
          });
        }}
      >
        <Field label={t('linkedFamilies.code')} required>
          {(id, c) => <Input {...c} id={id} value={code} maxLength={40} autoComplete="off" spellCheck={false} className="font-mono uppercase" onChange={(e) => setCode(e.target.value)} placeholder="BUB-XXXX-XXXX-XXXX" />}
        </Field>
        <Field label={t('linkedFamilies.whatYouCallThem')} required>
          {(id, c) => <Input {...c} id={id} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder={t('linkedFamilies.labelPlaceholderOther')} />}
        </Field>
        <Button type="submit" loading={pending} disabled={!code.trim() || !label.trim()}>{t('linkedFamilies.linkFamilies')}</Button>
      </form>
    </Card>
  );
}

function Toggle({ checked, disabled, onChange, title, body }: { checked: boolean; disabled: boolean; onChange: (next: boolean) => void; title: string; body: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 hover:bg-elevated/60">
      <input type="checkbox" className="mt-1 h-4 w-4 rounded border-border" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted">{body}</span>
      </span>
    </label>
  );
}

function LinkRow({ link, canEdit }: { link: LinkView; canEdit: boolean }) {
  const t = useTranslations();
  const { fmtDate, fmtDateTime } = useFormat();
  const confirm = useConfirm();
  const { pending, run } = useKinStep();
  const saved = t('linkedFamilies.sharingSaved', { label: link.label });

  const setScope = (scope: KinScope, on: boolean) => {
    const scopes = on ? [...new Set([...link.scopes, scope])] : link.scopes.filter((s) => s !== scope);
    run(() => updateLinkSharingAction(link.id, { scopes }), { success: saved });
  };
  const end = async (block: boolean) => {
    const ok = await confirm(link.status === 'pending'
      ? { title: t('linkedFamilies.cancelCodeTitle', { label: link.label }), body: t('linkedFamilies.cancelCodeBody'), confirmLabel: t('linkedFamilies.cancelCode') }
      : block
        ? { title: t('linkedFamilies.blockTitle', { label: link.label }), body: t('linkedFamilies.blockBody'), confirmLabel: t('linkedFamilies.block') }
        : { title: t('linkedFamilies.endTitle', { label: link.label }), body: t('linkedFamilies.endBody'), confirmLabel: t('linkedFamilies.endLink') });
    if (!ok) return;
    run(() => endLinkAction(link.id, block), { success: link.status === 'pending' ? t('linkedFamilies.codeCancelled') : t('linkedFamilies.linkEnded', { label: link.label }) });
  };

  return (
    <li className="glass-card space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">{link.label}</p>
          <p className="text-xs text-muted">
            {link.status === 'pending' && link.codeExpiresAt
              ? t('linkedFamilies.codeWaiting', { when: fmtDateTime(link.codeExpiresAt) })
              : t('linkedFamilies.linkedSince', { when: fmtDate(link.since) })}
          </p>
        </div>
        <Badge tone={link.status === 'active' ? 'success' : 'warning'}>
          {link.status === 'active' ? t('linkedFamilies.statusLinked') : t('linkedFamilies.statusWaiting')}
        </Badge>
      </div>
      {link.status === 'active' && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('linkedFamilies.whatYouShare')}</p>
          {SCOPES.map((s) => (
            <Toggle key={s.scope} checked={link.scopes.includes(s.scope)} disabled={!canEdit || pending} onChange={(on) => setScope(s.scope, on)} title={t(s.title)} body={t(s.body)} />
          ))}
          <Toggle
            checked={link.autoAnswerAvailability}
            disabled={!canEdit || pending || !link.scopes.includes('availability')}
            onChange={(on) => run(() => updateLinkSharingAction(link.id, { autoAnswerAvailability: on }), { success: saved })}
            title={t('linkedFamilies.autoAnswer')}
            body={t('linkedFamilies.autoAnswerHint')}
          />
        </div>
      )}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => end(false)}>
            <Unlink className="h-4 w-4" aria-hidden /> {link.status === 'pending' ? t('linkedFamilies.cancelCode') : t('linkedFamilies.endLink')}
          </Button>
          {link.status === 'active' && (
            <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => end(true)}>
              <ShieldOff className="h-4 w-4" aria-hidden /> {t('linkedFamilies.block')}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

export function LinksPanel({ viewer, links }: { viewer: KinViewer; links: LinkView[] }) {
  const t = useTranslations();
  if (!viewer.isManager) {
    return <p className="rounded-xl border border-border p-4 text-sm text-muted">{t('linkedFamilies.managersOnly')}</p>;
  }
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <MakeCode />
        <EnterCode />
      </div>
      <section aria-labelledby="linked-list" className="space-y-3">
        <h2 id="linked-list" className="text-base font-semibold">{t('linkedFamilies.yourLinks')}</h2>
        {links.length === 0
          ? <p className="text-sm text-muted">{t('linkedFamilies.noLinks')}</p>
          : <ul className="space-y-3">{links.map((l) => <LinkRow key={l.id} link={l} canEdit={viewer.isManager} />)}</ul>}
      </section>
    </div>
  );
}
