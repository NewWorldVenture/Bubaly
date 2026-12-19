'use client';

// components/helpers/helper-pass-manager.tsx — the parents' screen for helper
// passes: make one, hand over its link (once), and watch, extend, re-link or
// revoke the ones already out.

import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { HelperPassCreateForm } from '@/components/helpers/helper-pass-create-form';
import { HelperLinkReveal } from '@/components/helpers/helper-link-reveal';
import { HelperPassList } from '@/components/helpers/helper-pass-list';
import type { HelperTemplate } from '@/lib/helpers/templates';

export type ManagedPassEvent = { id: string; kind: string; topic: string | null; detail: string | null; at: string };
export type ManagedPassQuestion = { id: string; question: string; answer: string | null; answeredAt: string | null; createdAt: string };

export type ManagedPass = {
  id: string;
  template: HelperTemplate;
  helperName: string;
  helperContact: string | null;
  children: string[];
  sections: string[];
  startsAt: string;
  endsAt: string;
  hasCodeWord: boolean;
  parentNote: string | null;
  createdAt: string;
  revokedAt: string | null;
  endedByHelperAt: string | null;
  lastOpenedAt: string | null;
  events: ManagedPassEvent[];
  questions: ManagedPassQuestion[];
};

export type RevealedLink = { path: string; helperName: string; phone: string | null };

export function HelperPassManager({ kids, passes, nowIso }: { kids: { id: string; name: string }[]; passes: ManagedPass[]; nowIso: string }) {
  const t = useTranslations();
  const [revealed, setRevealed] = useState<RevealedLink | null>(null);
  const [creating, setCreating] = useState(passes.length === 0);

  return (
    <div className="space-y-5 [overflow-wrap:anywhere]">
      <section className="rounded-2xl border border-border bg-surface/30 p-4 text-sm sm:p-5">
        <p className="flex items-start gap-2 text-muted">
          <KeyRound className="mt-0.5 h-4 w-4 flex-shrink-0 text-brand-text" aria-hidden />
          {t('helpers.howItWorks')}
        </p>
      </section>

      {revealed && <HelperLinkReveal link={revealed} onDone={() => setRevealed(null)} />}

      {creating ? (
        <HelperPassCreateForm
          kids={kids}
          onCreated={(link) => { setRevealed(link); setCreating(false); }}
          onCancel={passes.length > 0 ? () => setCreating(false) : undefined}
        />
      ) : (
        <button
          type="button"
          onClick={() => { setCreating(true); setRevealed(null); }}
          className="w-full rounded-2xl border border-dashed border-brand/50 bg-brand/5 p-4 text-sm font-semibold text-brand-text hover:bg-brand/10"
        >
          {t('helpers.newHelperPass')}
        </button>
      )}

      <HelperPassList passes={passes} nowIso={nowIso} onLink={(link) => setRevealed(link)} />
    </div>
  );
}
