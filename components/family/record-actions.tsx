'use client';
// Small client buttons that drive the server actions: delete a record, resolve
// an AI recommendation, or approve/skip an autonomous automation run.
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2, Check, X, Loader2 } from 'lucide-react';
import {
  deleteFamilyRecord,
  setRecommendationStatus,
  resolveAutomationRun,
} from '@/lib/family/actions';
import { cn } from '@/lib/utils/cn';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useConfirm } from '@/components/ui/confirm';

export function DeleteButton({ table, id, label = 'Delete' }: { table: string; id: string; label?: string }) {
  const t = useTranslations();
  const confirm = useConfirm();
  const router = useRouter();
  const [pending, start] = useTransition();
  // The action refuses (a child on a manager-only table, a row already gone)
  // with a sentence; dropping it made a refused delete look like a no-op.
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    if (!(await confirm({ title: t('recordActions.deleteThisRecord'), body: t('confirm.cannotBeUndone'), confirmLabel: t('a11y.delete') }))) return;
    start(async () => {
      setError(null);
      try {
        const res = await deleteFamilyRecord(table, id);
        if (!res.ok) { setError(res.error); return; }
        router.refresh();
      } catch {
        setError(t('recordActions.somethingWentWrong'));
      }
    });
  };
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        aria-label={label}
        disabled={pending}
        onClick={remove}
        className="text-muted transition hover:text-danger disabled:opacity-50"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
      </button>
      {error && <span role="alert" className="max-w-xs text-right text-xs text-danger">{error}</span>}
    </span>
  );
}

export function RecommendationActions({ id }: { id: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [pending, start] = useTransition();
  // A refusal (not a parent, the card already resolved) leaves the card where
  // it is, so the sentence is the only thing that says why.
  const [error, setError] = useState<string | null>(null);
  const act = (status: 'accepted' | 'dismissed') =>
    start(async () => {
      setError(null);
      try {
        const res = await setRecommendationStatus(id, status);
        if (!res.ok) { setError(res.error); return; }
        router.refresh();
      } catch {
        setError(t('recordActions.somethingWentWrong'));
      }
    });
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2">
        <button
          type="button" disabled={pending} onClick={() => act('accepted')}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" /> {t('recordActions.accept')}
        </button>
        <button
          type="button" disabled={pending} onClick={() => act('dismissed')}
          className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2.5 py-1 text-xs font-semibold text-muted hover:bg-white/10 disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" /> {t('recordActions.dismiss')}
        </button>
      </div>
      {error && <p role="alert" className="max-w-xs text-right text-xs text-danger">{error}</p>}
    </div>
  );
}

export function AutomationApproval({ id }: { id: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [pending, start] = useTransition();
  // The action can refuse (the run waits on an approval card, the approval was
  // already decided, a read failed) or record one vote of several. Either way
  // the line stays put after the refresh, so the sentence is the only thing
  // that tells the parent why — dropping it made a refusal look like a no-op.
  const [message, setMessage] = useState<{ tone: 'error' | 'note'; text: string } | null>(null);
  const act = (decision: 'approved' | 'skipped') =>
    start(async () => {
      setMessage(null);
      try {
        const res = await resolveAutomationRun(id, decision);
        if (!res.ok) setMessage({ tone: 'error', text: res.error });
        else if (res.note) setMessage({ tone: 'note', text: res.note });
        router.refresh();
      } catch {
        setMessage({ tone: 'error', text: t('recordActions.somethingWentWrong') });
      }
    });
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2">
        <button
          type="button" disabled={pending} onClick={() => act('approved')}
          className={cn('inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:brightness-95 disabled:opacity-50')}
        >
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} {t('recordActions.approve')}
        </button>
        <button
          type="button" disabled={pending} onClick={() => act('skipped')}
          className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-3 py-1.5 text-xs font-semibold text-muted hover:bg-white/10 disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" /> {t('recordActions.skip')}
        </button>
      </div>
      {message && (
        <p role={message.tone === 'error' ? 'alert' : 'status'} className={cn('max-w-xs text-right text-xs', message.tone === 'error' ? 'text-danger' : 'text-muted')}>
          {message.text}
        </p>
      )}
    </div>
  );
}
