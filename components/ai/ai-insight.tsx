'use client';

import { useRef, useState } from 'react';
import { Sparkles, Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/input';
import { cn } from '@/lib/utils/cn';
import { INSIGHT_META, type InsightKind } from '@/lib/ai/insights';
import { useTranslations } from '@/components/i18n/locale-provider';

type Props = {
  kind: InsightKind;
  /** Extra params for kinds that need context (e.g. { eventId } or { conversationId }). */
  params?: Record<string, unknown>;
  /** Button label override. Defaults to the kind's label. */
  label?: string;
  /** Button styling. Defaults to a compact secondary button. */
  className?: string;
  variant?: 'primary' | 'secondary' | 'ghost' | 'outline';
  size?: 'sm' | 'md';
  /** Render just the sparkle icon (for tight toolbars). */
  iconOnly?: boolean;
};

/**
 * Reusable per-module "AI Assist" affordance. Opens a modal, optionally takes a
 * focusing question, then calls the grounded /api/ai/insights route for this kind
 * and renders the answer. All data is fetched server-side from Supabase under RLS.
 */
export function AiInsight({ kind, params, label, className, variant = 'secondary', size = 'sm', iconOnly }: Props) {
  const t = useTranslations();
  const meta = INSIGHT_META[kind];
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  // Which request the modal is waiting on: a reply to an older one (the modal
  // was closed and reopened while it ran) is dropped, not shown.
  const request = useRef(0);

  async function run() {
    const mine = ++request.current;
    const current = () => request.current === mine;
    setLoading(true);
    setError('');
    setAnswer('');
    try {
      const res = await fetch('/api/ai/insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, params: params ?? {}, question: question.trim() || undefined }),
      });
      // A gateway timeout or platform error page reached the server but is not
      // JSON: that is the AI being unavailable, not the network failing.
      const json = (await res.json().catch(() => null)) as { error?: string; text?: string } | null;
      if (!current()) return;
      if (!res.ok || !json) { setError(json?.error || t('aiInsight.aiIsUnavailableRightNow')); return; }
      setAnswer(json.text || '');
    } catch {
      if (current()) setError(t('aiInsight.networkErrorPleaseTryAgain'));
    } finally {
      if (current()) setLoading(false);
    }
  }

  function openModal() {
    request.current++;
    setLoading(false);
    setOpen(true);
    setAnswer('');
    setError('');
    setQuestion('');
    if (!meta.allowQuestion) void run();
  }

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        onClick={openModal}
        className={cn('gap-1.5', className)}
        aria-label={meta.label}
      >
        <Sparkles className="h-4 w-4" />
        {!iconOnly && (label ?? meta.label)}
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} title={meta.title} description={meta.blurb}>
        <div className="space-y-4">
          {meta.allowQuestion && (
            <Field label={t('aiInsight.focusOptional')}>
              {(id) => (
                <Textarea
                  id={id}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={t('aiInsight.anythingSpecificYouWantThe')}
                  className="min-h-[4.5rem]"
                />
              )}
            </Field>
          )}

          <Button onClick={run} disabled={loading} loading={loading} className="w-full">
            {loading ? <><Loader2 className="h-4 w-4 animate-spin" /> Thinking…</> : <><Sparkles className="h-4 w-4" /> {answer ? 'Regenerate' : 'Generate'}</>}
          </Button>

          {error && <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs text-danger">{error}</p>}

          {answer && (
            <div className="max-h-[24rem] overflow-y-auto whitespace-pre-wrap rounded-xl border border-border bg-surface/40 p-4 text-sm leading-6 text-fg">
              {answer}
            </div>
          )}
          {!answer && !error && !loading && (
            <p className="text-center text-xs text-muted">{t('aiInsight.groundedInYourFamilyRsquoS')}</p>
          )}
        </div>
      </Modal>
    </>
  );
}
