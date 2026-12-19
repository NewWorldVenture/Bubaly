'use client';

import { useState, useRef, useEffect } from 'react';
import {
  Sparkles, Send, Plus, Plane, UtensilsCrossed, Heart, Zap,
  PartyPopper, MapPin, Calendar, CheckCircle2, Clock,
  ChevronRight, Trash2, ArrowLeft, DollarSign, CalendarPlus, Check, Loader2,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select, Textarea } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { SkeletonList, ErrorState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import { PlanWriteBacks } from '@/components/concierge/plan-write-backs';
import { AutopilotPanel } from '@/components/concierge/autopilot-panel';
import { planAcceptedAction } from '@/app/(app)/dashboard/concierge/actions';
import type { Tables } from '@/lib/database.types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import type { LocaleCode } from '@/lib/i18n/locales';
import { useFormat } from '@/components/i18n/use-format';

type Plan = Tables<'concierge_plans'>;

type ChatMessage = { role: 'user' | 'assistant'; content: string };

// Each kind's label and opening line are worded in the reader's language; the
// label also becomes a saved plan's title (audit C1-S9-121).
const KIND_CONFIG: Record<string, { icon: React.ComponentType<{ className?: string }>; labelKey: string; color: string; promptKey: string }> = {
  getaway: { icon: Plane, labelKey: 'conciergeModule.kind.getaway.label', color: 'bg-blue-500/15 text-blue-400', promptKey: 'conciergeModule.kind.getaway.prompt' },
  restaurant: { icon: UtensilsCrossed, labelKey: 'conciergeModule.kind.restaurant.label', color: 'bg-amber-500/15 text-amber-400', promptKey: 'conciergeModule.kind.restaurant.prompt' },
  date_night: { icon: Heart, labelKey: 'conciergeModule.kind.dateNight.label', color: 'bg-pink-500/15 text-pink-400', promptKey: 'conciergeModule.kind.dateNight.prompt' },
  activity: { icon: Zap, labelKey: 'conciergeModule.kind.activity.label', color: 'bg-green-500/15 text-green-400', promptKey: 'conciergeModule.kind.activity.prompt' },
  party: { icon: PartyPopper, labelKey: 'conciergeModule.kind.party.label', color: 'bg-violet-500/15 text-violet-400', promptKey: 'conciergeModule.kind.party.prompt' },
  travel: { icon: MapPin, labelKey: 'conciergeModule.kind.travel.label', color: 'bg-cyan-500/15 text-cyan-400', promptKey: 'conciergeModule.kind.travel.prompt' },
  general: { icon: Sparkles, labelKey: 'conciergeModule.kind.general.label', color: 'bg-brand/15 text-brand-text', promptKey: 'conciergeModule.kind.general.prompt' },
};

const STATUS_STYLES: Record<string, string> = {
  idea:      'bg-surface text-muted border border-border',
  planning:  'bg-blue-500/15 text-blue-400 border border-blue-500/30',
  booked:    'bg-amber-500/15 text-amber-400 border border-amber-500/30',
  confirmed: 'bg-green-500/15 text-green-400 border border-green-500/30',
  completed: 'bg-green-500/15 text-green-400 border border-green-500/30',
  cancelled: 'bg-red-500/15 text-red-400 border border-red-500/30',
};

function centsIn(locale: LocaleCode, cents: number | null) {
  if (!cents) return null;
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(cents / 100);
}

// ─── Main Module ──────────────────────────────────────────────────────────────
export function ConciergeModule() {
  const tr = useTranslations();
  const t = useTranslations();
  // Money follows the reader's locale; the currency does not.
  const locale = useLocale();
  // In the family's zone, and a date-only value as written (TIME-003).
  const { fmtDate: fmt } = useFormat();
  const fmtDate = (d: string | null) => (d ? fmt(d, 'MMM d, yyyy') : null);
  const fmtCents = (cents: number | null) => centsIn(locale.code, cents);
  const { familyId, userId } = useApp();
  const { success, error: toastError } = useToast();
  const askConfirm = useConfirm();
  const [activeKind, setActiveKind] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null);
  const [showAddPlan, setShowAddPlan] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  // A second tap on Save Plan while the first is still saving filed the plan twice.
  const savingPlan = useRef(false);

  const { data: plans, loading: plansLoading, error: plansError, refresh: refreshPlans } = useRealtimeQuery<Plan>({
    table: 'concierge_plans', familyId, deps: [familyId],
    fetcher: async (supabase) => supabase.from('concierge_plans').select('*').eq('family_id', familyId).order('created_at', { ascending: false }),
  });

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Start a new chat with a specific kind
  function startChat(kind: string) {
    const cfg = KIND_CONFIG[kind] ?? KIND_CONFIG.general;
    setActiveKind(kind);
    setMessages([{ role: 'assistant', content: t(cfg.promptKey) }]);
    setInput('');
  }

  async function sendMessage() {
    if (!input.trim() || sending) return;
    const userMsg: ChatMessage = { role: 'user', content: input.trim() };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput('');
    setSending(true);
    // A turn the concierge never answered is taken back out of the chat and put
    // back in the box, so sending it again adds it once, not a second copy.
    const unsend = () => {
      setMessages(prev => (prev[prev.length - 1] === userMsg ? prev.slice(0, -1) : prev));
      setInput(current => current || userMsg.content);
    };

    try {
      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The concierge's prompt and budget are the server's (app/api/ai/assist/route.ts).
        body: JSON.stringify({
          purpose: 'concierge',
          messages: nextMessages.map(m => ({ role: m.role, content: m.content })),
        }),
      });
      // The route says why it refused (too many requests, AI not set up) in the
      // reader's language; that reason used to be thrown away for a generic line.
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const reason = typeof data?.error === 'string' ? data.error.trim() : '';
        toastError(reason || tr('conciergeModule.couldNotReachTheConcierge'));
        unsend();
        return;
      }
      if (!data) throw new Error('AI error');
      const assistantMsg: ChatMessage = { role: 'assistant', content: data.message ?? 'I couldn\'t generate a response.' };
      setMessages(prev => [...prev, assistantMsg]);
    } catch {
      toastError(tr('conciergeModule.couldNotReachTheConcierge'));
      unsend();
    } finally {
      setSending(false);
    }
  }

  async function savePlanFromChat() {
    if (!activeKind || messages.length < 2 || savingPlan.current) return;
    savingPlan.current = true;
    try {
      const lastAi = [...messages].reverse().find(m => m.role === 'assistant');
      const supabase = createClient();
      const { error } = await supabase.from('concierge_plans').insert({
        family_id: familyId, created_by: userId,
        title: KIND_CONFIG[activeKind] ? t(KIND_CONFIG[activeKind].labelKey) : t('conciergeModule.newPlan'),
        kind: activeKind,
        description: messages.find(m => m.role === 'user')?.content?.slice(0, 200),
        ai_suggestion: lastAi?.content?.slice(0, 500),
        status: 'planning',
      });
      if (error) { toastError(describeDbError(error)); return; }
      success(tr('conciergeModule.planSaved'));
      void refreshPlans();
      setActiveKind(null);
      setMessages([]);
    } finally {
      savingPlan.current = false;
    }
  }

  async function deletePlan(plan: Plan) {
    // One tap on the bin used to delete the plan, its notes and its AI suggestion outright.
    if (!(await askConfirm({ title: t('confirm.deleteNamed', { name: plan.title }), body: t('confirm.cannotBeUndone') }))) return;
    const supabase = createClient();
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-86.
    const { data: removed, error } = await supabase.from('concierge_plans').delete().eq('id', plan.id).select('id');
    if (error) { toastError(describeDbError(error)); return; }
    if (wroteNoRows(removed)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    if (selectedPlan?.id === plan.id) setSelectedPlan(null);
    void refreshPlans();
  }

  const activePlans  = plans.filter(p => !['completed', 'cancelled'].includes(p.status));
  const pastPlans    = plans.filter(p => ['completed', 'cancelled'].includes(p.status));

  return plansLoading ? <SkeletonList /> : plansError ? <ErrorState message={tr('conciergeModule.couldNotLoadConciergePlans')} onRetry={refreshPlans} /> : (
    <div className="module-with-sidebar">
      {/* ── Main column ── */}
      {/* Below lg the sidebar is hidden, so an open plan takes this column's place there. */}
      <div className={cn('module-main', selectedPlan && 'hidden lg:flex')}>
        <div className="module-page">
          {activeKind ? (
            /* ── Chat view ── */
            <div className="flex flex-col h-[calc(100dvh-140px-4rem-var(--safe-bottom))] lg:h-[calc(100dvh-140px)]">
              <div className="flex items-center gap-3 mb-4">
                <button onClick={() => { setActiveKind(null); setMessages([]); }}
                  aria-label={t('concierge.back')}
                  className="rounded-lg p-1.5 hover:bg-surface/60 transition text-muted hover:text-fg">
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <div className={cn('grid h-9 w-9 place-items-center rounded-xl flex-shrink-0', KIND_CONFIG[activeKind]?.color)}>
                  {(() => { const Ic = KIND_CONFIG[activeKind]?.icon ?? Sparkles; return <Ic className="h-4 w-4" />; })()}
                </div>
                <div>
                  <p className="font-bold text-sm">{KIND_CONFIG[activeKind] ? t(KIND_CONFIG[activeKind].labelKey) : null}</p>
                  <p className="text-[10px] text-muted">{t('concierge.aiConcierge')}</p>
                </div>
                <div className="ml-auto flex gap-2">
                  {messages.length >= 3 && (
                    <button onClick={savePlanFromChat}
                      className="flex items-center gap-1.5 rounded-lg bg-brand/10 px-3 py-1.5 text-xs font-semibold text-brand-text hover:bg-brand/20 transition">
                      <CheckCircle2 className="h-3.5 w-3.5" /> {t('concierge.savePlan')}
                    </button>
                  )}
                </div>
              </div>

              {/* Chat messages */}
              <div className="flex-1 overflow-y-auto overscroll-contain space-y-4 pr-1">
                {messages.map((msg, i) => (
                  <div key={i} className={cn('flex', msg.role === 'user' ? 'justify-end' : 'justify-start')}>
                    {msg.role === 'assistant' && (
                      <div className="mr-2 mt-1 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-brand/20">
                        <Sparkles className="h-3.5 w-3.5 text-brand-text" />
                      </div>
                    )}
                    <div className={cn(
                      'max-w-[80%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
                      msg.role === 'user'
                        ? 'rounded-tr-sm bg-brand text-white'
                        : 'rounded-tl-sm border border-border bg-surface/60',
                    )}>
                      {msg.content}
                    </div>
                  </div>
                ))}
                {sending && (
                  <div className="flex justify-start">
                    <div className="mr-2 mt-1 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-brand/20">
                      <Sparkles className="h-3.5 w-3.5 text-brand-text animate-pulse" />
                    </div>
                    <div className="flex items-center gap-1 rounded-2xl rounded-tl-sm border border-border bg-surface/60 px-4 py-3">
                      <span className="h-1.5 w-1.5 rounded-full bg-muted animate-bounce" style={{ animationDelay: '0ms' }} />
                      <span className="h-1.5 w-1.5 rounded-full bg-muted animate-bounce" style={{ animationDelay: '150ms' }} />
                      <span className="h-1.5 w-1.5 rounded-full bg-muted animate-bounce" style={{ animationDelay: '300ms' }} />
                    </div>
                  </div>
                )}
                <div ref={bottomRef} />
              </div>

              {/* Input bar */}
              <div className="mt-4 flex items-end gap-2">
                <textarea
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendMessage(); } }}
                  enterKeyHint="send"
                  placeholder={tr('concierge.tellMeWhatYoudLikeTo')}
                  rows={2}
                  className="flex-1 resize-none rounded-2xl border border-border bg-surface/60 px-4 py-3 text-sm placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-brand"
                />
                <button aria-label={tr('a11y.send')} onClick={() => void sendMessage()} disabled={!input.trim() || sending}
                  className={cn('flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl transition',
                    input.trim() && !sending ? 'bg-brand text-white hover:brightness-95' : 'bg-surface text-muted')}>
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            /* ── Home view ── */
            <>
              {/* Hero */}
              <div className="mb-6 overflow-hidden rounded-2xl border border-brand/20 bg-gradient-to-br from-brand/10 via-violet-500/5 to-transparent p-6">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="mb-2 flex items-center gap-2">
                      <div className="grid h-10 w-10 place-items-center rounded-xl bg-brand/20">
                        <Sparkles className="h-5 w-5 text-brand-text" />
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-brand-text uppercase tracking-wide">{t('concierge.aiConcierge')}</p>
                        <h1 className="text-xl font-bold">{t('concierge.lifeSimplified')}</h1>
                      </div>
                    </div>
                    <p className="text-sm text-muted max-w-sm">{tr('conciergeModule.yourPersonalFamilyConciergePlan')}</p>
                  </div>
                </div>

                {/* Quick action grid */}
                <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {Object.entries(KIND_CONFIG).filter(([k]) => k !== 'general').map(([kind, cfg]) => (
                    <button key={kind} onClick={() => startChat(kind)}
                      className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-surface/60 px-3 py-2.5 text-left transition hover:bg-surface hover:border-brand/30">
                      <div className={cn('grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg', cfg.color)}>
                        <cfg.icon className="h-4 w-4" />
                      </div>
                      <span className="text-xs font-semibold">{t(cfg.labelKey)}</span>
                    </button>
                  ))}
                  <button onClick={() => startChat('general')}
                    className="flex items-center gap-2.5 rounded-xl border border-brand/30 bg-brand/5 px-3 py-2.5 text-left transition hover:bg-brand/10">
                    <div className="grid h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-brand/20">
                      <Sparkles className="h-4 w-4 text-brand-text" />
                    </div>
                    <span className="text-xs font-semibold text-brand-text">{t('concierge.askAnything')}</span>
                  </button>
                </div>
              </div>

              {/* Active plans */}
              {activePlans.length > 0 && (
                <div className="mb-6">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-sm font-semibold">{t('concierge.activePlans')}</h2>
                    <button onClick={() => setShowAddPlan(true)}
                      className="flex items-center gap-1 text-xs font-semibold text-brand-text hover:underline">
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {activePlans.map(plan => {
                      const cfg = KIND_CONFIG[plan.kind] ?? KIND_CONFIG.general;
                      return (
                        <button key={plan.id} onClick={() => setSelectedPlan(plan)}
                          className="w-full flex items-center gap-3 rounded-2xl border border-border bg-surface/40 px-4 py-3 text-left transition hover:bg-surface/60">
                          <div className={cn('grid h-10 w-10 flex-shrink-0 place-items-center rounded-xl', cfg.color)}>
                            <cfg.icon className="h-[1.125rem] w-[1.125rem]" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold">{plan.title}</div>
                            <div className="mt-0.5 flex items-center gap-2">
                              <span className={cn('rounded-md px-1.5 py-0.5 text-[10px] font-semibold capitalize', STATUS_STYLES[plan.status])}>{plan.status}</span>
                              {plan.planned_for && <span className="text-[11px] text-muted">{fmtDate(plan.planned_for)}</span>}
                              {plan.budget_cents ? <span className="text-[11px] text-muted">{fmtCents(plan.budget_cents)}</span> : null}
                            </div>
                          </div>
                          <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Empty state */}
              {plans.length === 0 && !plansLoading && (
                <div className="flex flex-col items-center py-10 text-center">
                  <div className="mb-3 grid h-14 w-14 place-items-center rounded-full bg-brand/10">
                    <Sparkles className="h-6 w-6 text-brand-text opacity-60" />
                  </div>
                  <p className="text-sm font-semibold">{t('concierge.noPlansYet')}</p>
                  <p className="mt-1 text-xs text-muted">{t('concierge.startWithOneOfTheQuick')}</p>
                </div>
              )}

              {/* Past plans */}
              {pastPlans.length > 0 && (
                <div>
                  <h2 className="mb-3 text-sm font-semibold text-muted">{t('concierge.pastPlans')}</h2>
                  <div className="space-y-1.5">
                    {pastPlans.slice(0, 5).map(plan => {
                      const cfg = KIND_CONFIG[plan.kind] ?? KIND_CONFIG.general;
                      return (
                        <div key={plan.id} className="flex items-center gap-3 rounded-xl border border-border/60 bg-surface/20 px-4 py-2.5">
                          <div className={cn('grid h-7 w-7 flex-shrink-0 place-items-center rounded-lg', cfg.color)}>
                            <cfg.icon className="h-3.5 w-3.5" />
                          </div>
                          <span className="flex-1 truncate text-sm text-muted">{plan.title}</span>
                          <span className={cn('rounded-md px-1.5 py-0.5 text-[10px] font-semibold capitalize', STATUS_STYLES[plan.status])}>{plan.status}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Autopilot — mobile mount (the desktop mount lives in the sidebar). */}
              <AutopilotPanel className="lg:hidden" />
            </>
          )}
        </div>
      </div>

      {/* ── Sidebar ── */}
      <div className={cn('module-sidebar gap-4', selectedPlan ? 'flex flex-col' : 'hidden lg:flex lg:flex-col')}>
        {selectedPlan ? (
          <PlanDetail plan={selectedPlan} familyId={familyId} userId={userId} onClose={() => setSelectedPlan(null)} onDelete={deletePlan} onRefresh={refreshPlans} />
        ) : (
          <>
            <AutopilotPanel />
            <div className="sidebar-card">
              <p className="mb-3 text-sm font-semibold">{t('concierge.yourPlans')}</p>
              <div className="space-y-1.5">
                {plans.slice(0, 6).map(p => {
                  const cfg = KIND_CONFIG[p.kind] ?? KIND_CONFIG.general;
                  return (
                    <button key={p.id} onClick={() => setSelectedPlan(p)}
                      className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-surface/60 transition">
                      <div className={cn('grid h-6 w-6 flex-shrink-0 place-items-center rounded-md', cfg.color)}>
                        <cfg.icon className="h-3 w-3" />
                      </div>
                      <span className="flex-1 truncate text-xs">{p.title}</span>
                      <span className={cn('text-[10px] font-semibold capitalize', p.status === 'completed' ? 'text-green-400' : 'text-muted')}>{p.status}</span>
                    </button>
                  );
                })}
                {plans.length === 0 && <p className="text-xs text-muted">{t('concierge.noSavedPlansYet')}</p>}
              </div>
              <button onClick={() => setShowAddPlan(true)}
                className="mt-3 flex w-full items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted hover:bg-surface/60 transition">
                <Plus className="h-3.5 w-3.5" /> {t('concierge.addPlanManually')}
              </button>
            </div>

            <div className="sidebar-card">
              <p className="mb-3 text-sm font-semibold">{t('concierge.inspiration')}</p>
              <div className="space-y-2">
                {[
                  { emoji: '🏖️', text: t('conciergeModule.tip.beachTrip') },
                  { emoji: '🍕', text: t('conciergeModule.tip.pizzaSpot') },
                  { emoji: '🎭', text: t('conciergeModule.tip.showNearby') },
                  { emoji: '🌲', text: t('conciergeModule.tip.campingWeekend') },
                  { emoji: '💑', text: t('conciergeModule.tip.dateNightIdeas') },
                ].map((tip, i) => (
                  <button key={i} onClick={() => { setActiveKind('general'); setMessages([{ role: 'assistant', content: t('conciergeModule.tipReply', { tip: tip.text }) }]); setInput(tip.text); }}
                    className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-surface/60 transition">
                    <span className="text-base">{tip.emoji}</span>
                    <span className="text-muted">{tip.text}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      {showAddPlan && (
        <AddPlanModal familyId={familyId} userId={userId}
          onClose={() => setShowAddPlan(false)} onSaved={() => { setShowAddPlan(false); void refreshPlans(); }} />
      )}
    </div>
  );
}

// ─── Plan Detail ──────────────────────────────────────────────────────────────
function PlanDetail({ plan, onClose, onDelete, onRefresh }: {
  plan: Plan; familyId: string; userId: string; onClose: () => void; onDelete: (p: Plan) => void; onRefresh: () => void;
}) {
  const t = useTranslations();
  // Money follows the reader's locale; the currency does not.
  const locale = useLocale();
  // In the family's zone, and a date-only value as written (TIME-003).
  const { fmtDate: fmt } = useFormat();
  const fmtDate = (d: string | null) => (d ? fmt(d, 'MMM d, yyyy') : null);
  const fmtCents = (cents: number | null) => centsIn(locale.code, cents);
  const { success, error: toastError } = useToast();
  // The picked status belongs to the plan it was picked for, as that plan then
  // read. This card stays mounted when another plan is opened beside it, and it
  // used to go on showing (and reporting as "previous") the first plan's status.
  const [picked, setPicked] = useState({ id: plan.id, from: plan.status, status: plan.status });
  const editStatus = picked.id === plan.id && picked.from === plan.status ? picked.status : plan.status;
  const setEditStatus = (status: string) => setPicked({ id: plan.id, from: plan.status, status });
  const cfg = KIND_CONFIG[plan.kind] ?? KIND_CONFIG.general;

  async function updateStatus(status: string) {
    const prev = editStatus;
    setEditStatus(status);
    const supabase = createClient();
    // A status move that matched nothing (refused under RLS, or the plan gone)
    // used to fall through to the loop below — which then materialised a plan
    // whose acceptance never persisted onto the family's calendar. Confirmed,
    // and reverted on screen when it did not land. Audit C1-S9-77.
    const { data: moved, error } = await supabase.from('concierge_plans').update({ status }).eq('id', plan.id).select('id');
    if (error) { setEditStatus(prev); toastError(describeDbError(error)); return; }
    if (wroteNoRows(moved)) { setEditStatus(prev); toastError(t('errors.thatChangeWasNotSaved')); return; }
    onRefresh();
    // The autonomous execution loop: accepting a plan (→ booked/confirmed) lets
    // Bubaly execute its write-backs per the family's autopilot dial — done
    // instantly, queued for approval, or left manual. Audited either way.
    try {
      const res = await planAcceptedAction(plan.id, prev, status);
      if (res.ok && res.summary) {
        success(res.mode === 'auto' ? res.summary : t('conciergeModule.queuedForApprovalCheckThe'));
      } else if (!res.ok) {
        // The status change saved; what did not happen is Bubaly's follow-
        // through, and that was the one outcome this screen never mentioned.
        // Audit C1-S9-72.
        toastError(res.error);
      }
    } catch { /* the loop is best-effort; the status change already saved */ }
  }

  return (
    <div className="sidebar-card space-y-4">
      <div className="flex items-center gap-2">
        <button onClick={onClose} aria-label={t('concierge.back')} className="text-muted hover:text-fg"><ArrowLeft className="h-4 w-4" /></button>
        <div className={cn('grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg', cfg.color)}>
          <cfg.icon className="h-3.5 w-3.5" />
        </div>
        <p className="flex-1 truncate text-sm font-bold">{plan.title}</p>
        <button aria-label={t('a11y.delete')} onClick={() => onDelete(plan)} className="text-muted hover:text-red-400"><Trash2 className="h-3.5 w-3.5" /></button>
      </div>

      <div className="space-y-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted mb-1">{t('concierge.status')}</p>
          <select aria-label={t('fieldName.status')} value={editStatus} onChange={e => void updateStatus(e.target.value)}
            className="w-full rounded-lg border border-border bg-surface/60 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-brand">
            {['idea', 'planning', 'booked', 'confirmed', 'completed', 'cancelled'].map(s => (
              <option key={s} value={s} className="capitalize">{s}</option>
            ))}
          </select>
        </div>

        {plan.planned_for && (
          <div className="flex items-center gap-2 text-xs">
            <Calendar className="h-3.5 w-3.5 text-muted" />
            <span>{fmtDate(plan.planned_for)}</span>
          </div>
        )}
        {/* Deeper write-back: materialize the plan across calendar / reminder / task. */}
        <PlanWriteBacks planId={plan.id} plan={{ title: plan.title, planned_for: plan.planned_for, budget_cents: plan.budget_cents, location: plan.location }} />
        {plan.location && (
          <div className="flex items-center gap-2 text-xs">
            <MapPin className="h-3.5 w-3.5 text-muted" />
            <span>{plan.location}</span>
          </div>
        )}
        {plan.budget_cents ? (
          <div className="flex items-center gap-2 text-xs">
            <DollarSign className="h-3.5 w-3.5 text-muted" />
            <span>{fmtCents(plan.budget_cents)}</span>
          </div>
        ) : null}

        {plan.description && (
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted mb-1">{t('concierge.notes')}</p>
            <p className="text-xs text-muted leading-relaxed">{plan.description}</p>
          </div>
        )}

        {plan.ai_suggestion && (
          <div className="rounded-xl border border-brand/20 bg-brand/5 p-3">
            <div className="flex items-center gap-1.5 mb-1">
              <Sparkles className="h-3 w-3 text-brand-text" />
              <span className="text-[10px] font-semibold text-brand-text uppercase tracking-wide">{t('concierge.aiSuggestion')}</span>
            </div>
            <p className="text-xs text-muted leading-relaxed">{plan.ai_suggestion}</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Add Plan Modal ───────────────────────────────────────────────────────────
function AddPlanModal({ familyId, userId, onClose, onSaved }: {
  familyId: string; userId: string; onClose: () => void; onSaved: () => void;
}) {
  const tr = useTranslations();
  const t = useTranslations();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    const form = new FormData(e.currentTarget);
    const title = String(form.get('title') ?? '').trim();
    const kind = String(form.get('kind') ?? 'general');
    const description = String(form.get('description') ?? '').trim() || null;
    const status = String(form.get('status') ?? 'idea');
    const planned_for = String(form.get('planned_for') ?? '') || null;
    const location = String(form.get('location') ?? '').trim() || null;
    const budgetStr = String(form.get('budget') ?? '').trim();
    const budget_cents = budgetStr ? Math.round(parseFloat(budgetStr) * 100) : null;

    if (!title) return toastError(tr('conciergeModule.addAPlanTitle'));

    setLoading(true);
    const supabase = createClient();
    const { error } = await supabase.from('concierge_plans').insert({
      family_id: familyId, created_by: userId,
      title, kind, description, status, planned_for, location, budget_cents,
    });
    setLoading(false);
    if (error) return toastError(describeDbError(error));
    onSaved();
  }

  return (
    <Modal open title={t('concierge.addPlan')} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label={t('concierge.title')} required>
          {id => <Input id={id} name="title" autoFocus placeholder={t('concierge.weekendInTheMountains')} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('concierge.type')}>
            {id => (
              <Select id={id} name="kind">
                {Object.entries(KIND_CONFIG).map(([k, v]) => <option key={k} value={k}>{t(v.labelKey)}</option>)}
              </Select>
            )}
          </Field>
          <Field label={t('concierge.status')}>
            {id => (
              <Select id={id} name="status">
                {['idea', 'planning', 'booked', 'confirmed'].map(s => <option key={s} value={s} className="capitalize">{s}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('concierge.date')}>
            {id => <Input id={id} name="planned_for" type="date" />}
          </Field>
          <Field label={t('concierge.budget')}>
            {id => <Input id={id} name="budget" type="number" min="0" step="0.01" inputMode="decimal" placeholder="500" />}
          </Field>
        </div>
        <Field label={t('concierge.location')}>
          {id => <Input id={id} name="location" placeholder={t('concierge.cityVenueOrDestination')} />}
        </Field>
        <Field label={t('concierge.notes')}>
          {id => <Textarea id={id} name="description" rows={3} placeholder={t('concierge.anyDetailsIdeasOrRequirements')} />}
        </Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{t('concierge.cancel')}</Button>
          <Button type="submit" loading={loading}>{loading ? 'Saving…' : 'Add Plan'}</Button>
        </div>
      </form>
    </Modal>
  );
}
