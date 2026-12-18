'use client';

// Order lifecycle controls + the two-sided review form. The server action
// enforces the legal transitions; this just offers the right next steps.

import { useState, useTransition } from 'react';
import { Star, Check, X } from 'lucide-react';
import { setOrderStatusAction, leaveReviewAction } from '@/app/(app)/marketplace/actions';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { cn } from '@/lib/utils/cn';
import { ORDER_TRANSITIONS, mayTakeOrderStep, type OrderStatus } from '@/lib/marketplace/order-lifecycle';
import { useTranslations } from '@/components/i18n/locale-provider';

/** How each step is offered; WHICH steps a status has is ORDER_TRANSITIONS, the action's own table. */
const STEP: Record<Exclude<OrderStatus, 'requested'>, { label: string; tone: 'go' | 'stop' }> = {
  confirmed: { label: 'Confirm', tone: 'go' },
  active: { label: 'Start', tone: 'go' },
  returned: { label: 'Mark returned', tone: 'go' },
  completed: { label: 'Complete', tone: 'go' },
  cancelled: { label: 'Cancel', tone: 'stop' },
};

export function OrderControls({ orderId, status, viewerRole }: { orderId: string; status: string; viewerRole: 'buyer' | 'seller' }) {
  const [pending, startTransition] = useTransition();
  const { success, error: toastError } = useToast();
  const t = useTranslations();
  const askConfirm = useConfirm();
  // Returned and complete are the seller's steps; the action refuses them to
  // the buyer, so they are not offered.
  const next = Object.hasOwn(ORDER_TRANSITIONS, status) ? ORDER_TRANSITIONS[status as OrderStatus] : [];
  const steps = next.flatMap((to) => (to === 'requested' ? [] : [{ status: to, ...STEP[to] }]))
    .filter((s) => mayTakeOrderStep(viewerRole, s.status));
  if (steps.length === 0) return null;

  const advance = async (next: string, label: string) => {
    // Cancelling has no way back (ORDER_TRANSITIONS.cancelled is empty) and
    // takes the order's pickup and calendar event with it, so it asks first.
    if (next === 'cancelled' && !(await askConfirm({
      title: t('orderControls.cancelThisOrder'),
      body: t('confirm.cannotBeUndone'),
      confirmLabel: t('orderControls.cancelOrder'),
      cancelLabel: t('orderControls.keepOrder'),
    }))) return;
    startTransition(async () => {
      const res = await setOrderStatusAction(orderId, next);
      if (res.ok) success(`${label} ✓`);
      else toastError(res.error);
    });
  };

  return (
    <div className="flex items-center gap-1.5">
      {steps.map((s) => (
        <button
          key={s.status}
          type="button"
          disabled={pending}
          onClick={() => advance(s.status, s.label)}
          className={cn(
            'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition disabled:opacity-50',
            s.tone === 'go'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400'
              : 'border-border text-muted hover:bg-elevated',
          )}
        >
          {s.tone === 'go' ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />} {s.label}
        </button>
      ))}
    </div>
  );
}

export function ReviewForm({ orderId }: { orderId: string }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();
  const { success, error: toastError } = useToast();

  if (done) return <p className="text-xs text-emerald-600 dark:text-emerald-400">{t('orderControls.reviewSentThanks')}</p>;
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg border border-brand/40 bg-brand/10 px-2 py-1 text-xs font-medium text-brand-text hover:bg-brand/20"
      >
        <Star className="h-3 w-3" /> {t('orderControls.leaveAReview')}
      </button>
    );
  }

  const submit = () => {
    startTransition(async () => {
      const res = await leaveReviewAction({ orderId, rating, comment });
      if (res.ok) { setDone(true); success(t('orderControls.reviewPosted')); }
      else toastError(res.error);
    });
  };

  return (
    <div className="w-full space-y-2 rounded-xl border border-border bg-surface/60 p-3">
      <div className="flex items-center gap-1" role="radiogroup" aria-label={t('orderControls.rating')}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={n === 1 ? t('rating.starsOne') : t('rating.starsMany', { n: n })}
            onClick={() => setRating(n)}
            className={cn('rounded p-0.5', n <= rating ? 'text-amber-500' : 'text-muted')}
          >
            <Star className={cn('h-4 w-4', n <= rating && 'fill-current')} />
          </button>
        ))}
      </div>
      <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder={t('orderControls.howDidItGo')} />
      <div className="flex gap-2">
        <Button size="sm" onClick={submit} disabled={pending}>{t('orderControls.postReview')}</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t('orderControls.cancel')}</Button>
      </div>
    </div>
  );
}
