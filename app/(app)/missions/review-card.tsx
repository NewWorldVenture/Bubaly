'use client';

import { useState, useTransition } from 'react';
import { Check, X, RotateCcw, AlertTriangle, Bot, Loader2, MessageCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Avatar } from '@/components/ui/avatar';
import { REWARD_MODE_LABELS, fmtCash, type RewardMode } from '@/lib/chores/logic';
import { approveSubmissionAction, rejectSubmissionAction } from './actions';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';

export type ReviewItem = {
  submissionId: string;
  choreTitle: string;
  instructions: string | null;
  memberName: string;
  memberColor: string | null;
  note: string | null;
  status: string;
  mediaUrls: string[];
  /** Proof WAS submitted, but at least one item could not be signed for viewing. */
  proofUnavailable?: boolean;
  aiScore: number | null;
  aiStatus: string | null;
  aiKidFeedback: string | null;
  aiParentSummary: string | null;
  aiIsFallback: boolean;
  safetyFlags: string[];
  recommendedType: string | null;
  recommendedAmount: number | null;
  rewardMode: string;
  defaultPoints: number;
  isDisputed: boolean;
  disputeReason: string | null;
};

const inputCls = 'h-9 w-24 rounded-lg border border-border bg-surface/60 px-2 text-sm focus-ring';

function scoreTone(score: number | null): 'success' | 'warning' | 'danger' | 'neutral' {
  if (score == null) return 'neutral';
  if (score >= 80) return 'success';
  if (score >= 50) return 'warning';
  return 'danger';
}

export function ReviewCard({ item }: { item: ReviewItem }) {
  const t = useTranslations();
  const locale = useLocale();
  const [pending, start] = useTransition();
  const [override, setOverride] = useState(false);
  // Both review actions used to return nothing, so a refused approval stopped
  // the spinner and left the card as it was, with no word as to why. A parent
  // cannot tell "still working" from "failed" without it. Audit C1-S9-73.
  const [error, setError] = useState<string | null>(null);
  const review = (act: typeof approveSubmissionAction, fd: FormData) => start(async () => {
    setError(null);
    const res = await act(fd);
    if (!res.ok) setError(res.error);
  });
  const isCash = item.rewardMode === 'fixed_cash' || item.rewardMode === 'ai_cash';

  return (
    <div className="rounded-2xl border border-border bg-surface/40 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <Avatar name={item.memberName} color={item.memberColor} size={36} />
          <div>
            <p className="font-semibold">{item.choreTitle}</p>
            <p className="text-xs text-muted">{item.memberName}</p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          {item.isDisputed && <Badge tone="warning"><MessageCircle className="h-3 w-3" /> {t('missionsReviewCard.disputed')}</Badge>}
          {item.safetyFlags.length > 0 && <Badge tone="danger"><AlertTriangle className="h-3 w-3" /> {t('missionsReviewCard.safety')}</Badge>}
          <Badge tone="neutral">{REWARD_MODE_LABELS[item.rewardMode as RewardMode] ?? item.rewardMode}</Badge>
        </div>
      </div>

      {item.instructions && <p className="mt-2 text-sm text-muted">{item.instructions}</p>}

      {item.proofUnavailable && (
        <p role="status" className="mt-3 rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs font-medium text-danger">
          {t('reviewCard.proofCouldNotBeLoaded')}
        </p>
      )}

      {item.mediaUrls.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {item.mediaUrls.map((url, i) => (
            <a key={i} href={url} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={t('reviewCard.proof')} className="h-28 w-28 rounded-xl border border-border object-cover" />
            </a>
          ))}
        </div>
      )}

      {item.note && <p className="mt-2 rounded-lg bg-elevated/50 p-2 text-sm"><span className="font-medium">{t('missionsReviewCard.kidNote')}</span> {item.note}</p>}
      {item.isDisputed && item.disputeReason && <p className="mt-2 rounded-lg border border-warning/30 bg-warning/10 p-2 text-sm">“{item.disputeReason}”</p>}

      {/* AI verdict */}
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-elevated/40 p-2 text-sm">
        <Bot className="h-4 w-4 text-brand-text" />
        {item.aiIsFallback ? (
          <span className="text-muted">{t('missionsReviewCard.aiReviewUnavailablePleaseCheckManually')}</span>
        ) : (
          <>
            <Badge tone={scoreTone(item.aiScore)}>{t('missionsReviewCard.score')} {item.aiScore ?? '—'}</Badge>
            <span className="text-muted">{item.aiKidFeedback ?? item.aiParentSummary ?? 'Reviewed.'}</span>
            {item.recommendedType && item.recommendedType !== 'none' && (
              <span className="ml-auto text-xs text-muted">{item.recommendedType === 'cash'
                ? t('missionsReviewCard.suggestsAmount', { amount: fmtCash(Math.round((item.recommendedAmount ?? 0) * 100), locale.code) })
                : t('missionsReviewCard.suggestsPoints', { points: item.recommendedAmount ?? 0 })}</span>
            )}
          </>
        )}
      </div>

      {/* Actions */}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
        <form action={(fd) => review(approveSubmissionAction, fd)}>
          <input type="hidden" name="submission_id" value={item.submissionId} />
          {item.aiScore != null && <input type="hidden" name="score" value={item.aiScore} />}
          {override && (
            // No lower bound let a negative reward through: the action writes the
            // override straight into points_awarded / cash_awarded_cents.
            <input type="number" min={0} step={1} inputMode="numeric" name={isCash ? 'cash_cents' : 'points'} placeholder={isCash ? t('uiText.cents') : t('uiText.points')} className={inputCls + ' mr-2'} />
          )}
          <button disabled={pending} className="inline-flex h-9 items-center gap-1 rounded-lg bg-success px-3 text-sm font-medium text-success-fg disabled:opacity-60 coarse:min-h-11">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} {t('missionsReviewCard.approve')}
          </button>
        </form>
        <button onClick={() => setOverride((o) => !o)} className="text-xs text-muted hover:text-fg">{override ? 'Use AI amount' : 'Adjust amount'}</button>

        <form action={(fd) => review(rejectSubmissionAction, fd)} className="ml-auto flex items-center gap-2">
          <input type="hidden" name="submission_id" value={item.submissionId} />
          <button name="redo" value="1" disabled={pending} className="inline-flex h-9 items-center gap-1 rounded-lg border border-border px-3 text-sm font-medium text-muted hover:text-fg coarse:min-h-11">
            <RotateCcw className="h-4 w-4" /> {t('missionsReviewCard.askToRedo')}
          </button>
          <button name="redo" value="0" disabled={pending} className="inline-flex h-9 items-center gap-1 rounded-lg border border-border px-3 text-sm font-medium text-muted hover:text-danger coarse:min-h-11">
            <X className="h-4 w-4" /> {t('missionsReviewCard.reject')}
          </button>
        </form>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    </div>
  );
}
