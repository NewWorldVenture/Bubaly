'use client';

// Life & Milestones (T9) — two halves that deepen the felt moat:
//  1. "What Bubaly has learned": the family's accumulated preferences, routines
//     and traditions (family_facts), shown back to them and fully editable.
//  2. Life-event playbooks: one-tap templates (New Baby, Moving, School Start,
//     Vacation, New Pet, New Job, The Holidays, Emergency Readiness, Camp,
//     Caring for a Parent, Home Renovation) that materialize a real, dated
//     checklist — plus the to-dos, reminders and module handoff the launcher
//     creates alongside it.
//  3. "Coming up" (M34): the transitions the household's OWN rows say are
//     already here, each with the evidence it was derived from. The proposals
//     are computed on the server (see the page) so a failed read shows an
//     error rather than an empty section that reads as "nothing coming".
// 100% Supabase-wired + realtime. Launch is atomic via a server action.
import { useMemo, useState } from 'react';
import {
  Sparkles, Plus, Pin, PinOff, Pencil, Trash2, Baby, Truck, GraduationCap, Plane,
  PawPrint, Briefcase, ListChecks, ShoppingCart, CalendarCheck, Bell, FileText,
  HeartPulse, Home, PartyPopper, Check, Archive, CheckCircle2, BookHeart, ChevronRight,
  Gift, ShieldAlert, Tent, HeartHandshake, Hammer, CalendarClock,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { forgetFactAction, saveFactAction, setFactPinnedAction } from '@/app/(app)/dashboard/knowledge/actions';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { PageHeader } from '@/components/app/page-header';
import { cn } from '@/lib/utils/cn';
import { LIFE_EVENT_TEMPLATES } from '@/lib/life-events/templates';
import { launchDateFor, type LifeEventSuggestion } from '@/lib/life-events/detect';
import { factsVisibleTo } from '@/lib/memory/facts';
import { launchLifeEventAction, setLifeEventStatusAction } from '@/app/(app)/dashboard/life-event-actions';
import { setLifeEventItemDoneAction } from '@/app/(app)/dashboard/life-events/actions';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock } from '@/components/i18n/use-format';
import { useFormat } from '@/components/i18n/use-format';
import type { Format } from '@/lib/utils/format';

type Fact = Tables<'family_facts'>;
type Plan = Tables<'life_event_plans'>;
type Item = Tables<'life_event_plan_items'>;

const TEMPLATE_ICON: Record<string, typeof Baby> = {
  'baby': Baby, 'truck': Truck, 'graduation-cap': GraduationCap, 'plane': Plane, 'paw-print': PawPrint, 'briefcase': Briefcase,
  'gift': Gift, 'shield-alert': ShieldAlert, 'tent': Tent, 'heart-handshake': HeartHandshake, 'hammer': Hammer,
};
const ITEM_ICON: Record<string, typeof ListChecks> = {
  plan: ListChecks, buy: ShoppingCart, book: CalendarCheck, notify: Bell, document: FileText, health: HeartPulse, home: Home, celebrate: PartyPopper,
};
// The learned surface focuses on the durable, felt facts (preferences/traditions).
const LEARNED_CATEGORIES = ['preference', 'about', 'important'] as const;
const fmtDateIn = (f: Format) => (iso: string | null) => (iso ? f.fmtDate(`${iso}T00:00:00`, 'MMM d') : '');
/** The long form, for a date a family is being told rather than scanning — a
 *  move is often a year out, and "March 14" alone does not say which year. */
const fmtFullDateIn = (f: Format) => (iso: string | null) => (iso ? f.fmtDate(`${iso}T00:00:00`, 'MMMM d, yyyy') : '');

export function LifeEventsModule({
  suggestions = [],
  suggestionsUnavailable = false,
}: {
  /** M34: transitions the household's own data says are coming, computed on the server. */
  suggestions?: LifeEventSuggestion[];
  /** True when the signal read failed — the section says so instead of showing nothing. */
  suggestionsUnavailable?: boolean;
} = {}) {
  // The FAMILY's today (TIME-003).
  const clock = useFamilyClock();
  const tr = useTranslations();
  // Dates follow the reader, not the browser (I18N-002).
  const fmt = useFormat();
  const fmtDate = fmtDateIn(fmt);
  const fmtFullDate = fmtFullDateIn(fmt);
  const { familyId, userId, role } = useApp();
  const { success, error: toastError } = useToast();
  const askConfirm = useConfirm();

  const { data: facts, loading: factsLoading, error: factsError, refresh: refreshFacts } = useRealtimeQuery<Fact>({
    table: 'family_facts', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('family_facts').select('*').eq('family_id', familyId).order('is_pinned', { ascending: false }).order('updated_at', { ascending: false }),
  });
  const { data: plans, loading: plansLoading, error: plansError, refresh: refreshPlans } = useRealtimeQuery<Plan>({
    table: 'life_event_plans', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('life_event_plans').select('*').eq('family_id', familyId).order('event_date', { ascending: true }),
  });
  const { data: items, loading: itemsLoading, error: itemsError, refresh: refreshItems } = useRealtimeQuery<Item>({
    table: 'life_event_plan_items', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('life_event_plan_items').select('*').eq('family_id', familyId).order('sort', { ascending: true }),
  });

  const loading = factsLoading || plansLoading || itemsLoading;
  const error = factsError || plansError || itemsError;
  const refresh = () => { void refreshFacts(); void refreshPlans(); void refreshItems(); };
  // None of the three tables is in the realtime publication
  // (lib/realtime/published-tables.ts), so nothing re-reads them for this
  // page: a tick, a Complete, a pin or a new playbook was saved and the screen
  // went on showing what it showed before, under a toast that said otherwise.
  // Every write below re-reads what it changed before it reports.

  const [factModal, setFactModal] = useState<{ open: true; editing: Fact | null } | null>(null);
  const [startTemplate, setStartTemplate] = useState<string | null>(null);
  /** Pre-fills the date field when the launch came from a "Coming up" proposal that knows the date. */
  const [suggestedDate, setSuggestedDate] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);

  // The facts this reader may see come first, the category filter second. RLS
  // (0264) hides only the medical and account categories; the sensitive TERMS
  // (a password, an allergy, a bank detail) are code only, and 'important',
  // the Add form's default, is one of the categories listed here — so a child
  // or guest was shown a parent's "Wi-Fi password" on this page while Family
  // Memory, recall, search and insights withheld it. One rule for all of them.
  const learned = useMemo(
    () => factsVisibleTo(role, facts ?? []).filter((f) => (LEARNED_CATEGORIES as readonly string[]).includes(f.category)),
    [role, facts],
  );
  const itemsByPlan = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of items ?? []) { const a = m.get(it.plan_id) ?? []; a.push(it); m.set(it.plan_id, a); }
    return m;
  }, [items]);
  const activePlans = (plans ?? []).filter((p) => p.status !== 'archived');
  // The server leaves out a transition whose playbook is already running
  // (detectLifeEvents' activePlanKeys), but it worked that out before this
  // page started one: the same rule, over the plans as this page now has them.
  const offered = suggestions.filter((s) => !(plans ?? []).some((p) => p.status === 'active' && p.template_key === s.templateKey));
  // A guest views the household and does not plan in it: launchLifeEventAction
  // refuses one, so Start is not offered (household-roles N4-R1); nor, since
  // the plan status, the checklist tick and the facts' actions refuse one too,
  // Complete, Archive, Reopen, a tick, or adding, pinning, editing or removing
  // a fact (N4-R1-SIBLING). The guest still reads every one of them.
  const canPlan = role !== 'guest';

  async function launch(eventDate: string | null) {
    if (!startTemplate) return;
    setLaunching(true);
    const res = await launchLifeEventAction(startTemplate, eventDate);
    if (!res.ok) { setLaunching(false); toastError(res.error ?? tr('lifeEventsModule.couldNotStartThatPlaybook')); return; }
    // Start stays held until the new playbook is on the page, so a second tap
    // cannot start a second one in the meantime.
    await Promise.all([refreshPlans(), refreshItems()]);
    setLaunching(false);
    // Say what was actually written, from the server's own count — never a
    // generic "done" for work that may have been partly skipped.
    //
    // One case cannot say that, though: a family already mid-move gets that
    // move back rather than a second one, and it comes back UNTOUCHED — the
    // date picked in the Start dialog was not applied to it, because shifting a
    // move's date shifts every relative task with it. So when the handoff was
    // found rather than created, name the date the move actually carries, and
    // do not imply this launch set it.
    const found = res.created?.handoff && !res.created.handoff.created ? res.created.handoff : null;
    success(
      found ? tr('lifeEventsModule.moveAlreadyOnFile', { date: fmtFullDate(found.dateOnFile) })
      : res.created ? tr('lifeEventsModule.startedWithStepsTodosReminders', {
        steps: res.created.items, todos: res.created.todos, reminders: res.created.reminders,
      })
      : tr('lifeEventsModule.playbookStartedYourChecklistIs'),
    );
    setStartTemplate(null);
    setSuggestedDate(null);
  }

  async function toggleItem(it: Item) {
    // A server action, so the guest refusal is the server's (household-roles
    // N4-R1-SIBLING); it confirms the row it changed (Audit C1-S9-86).
    const res = await setLifeEventItemDoneAction(it.id, !it.is_done);
    if (!res.ok) { toastError(res.error ?? tr('errors.thatChangeWasNotSaved')); return; }
    await refreshItems();
  }
  async function setPlanStatus(planId: string, status: 'active' | 'completed' | 'archived') {
    const res = await setLifeEventStatusAction(planId, status);
    if (!res.ok) { toastError(res.error ?? 'Could not update'); return; }
    await refreshPlans();
    success(status === 'archived' ? 'Archived' : status === 'completed' ? 'Marked complete' : 'Reopened');
  }
  // An archived playbook leaves this page and no screen brings it back, so the
  // one tap that does it asks first.
  async function archivePlan(p: Plan) {
    if (!(await askConfirm({
      title: tr('lifeEventsModule.archiveNamed', { name: p.title }),
      body: tr('lifeEventsModule.archiveBody'),
      confirmLabel: tr('lifeEvents.archive'),
    }))) return;
    await setPlanStatus(p.id, 'archived');
  }
  async function togglePin(f: Fact) {
    const res = await setFactPinnedAction(f.id, !f.is_pinned);
    if (!res.ok) { toastError(res.error); return; }
    await refreshFacts();
  }
  async function removeFact(f: Fact) {
    if (!confirm(tr('lifeEventsModule.removeThis'))) return;
    const res = await forgetFactAction(f.id);
    if (!res.ok) { toastError(res.error); return; }
    await refreshFacts();
    success(tr('lifeEventsModule.removed'));
  }

  if (loading) return <SkeletonList count={5} />;
  if (error) return <ErrorState message={tr('lifeEventsModule.couldNotLoadLifeAnd')} onRetry={refresh} />;

  return (
    <div className="space-y-8">
      <PageHeader
        title={tr('lifeEvents.lifeMilestones')}
        description={tr('lifeEventsModule.whatBubalyHasLearnedAbout')}
      />

      {/* ── What Bubaly has learned ─────────────────────────────────────────── */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><BookHeart className="h-4 w-4 text-brand-text" /> {tr('lifeEvents.whatBubalyHasLearned')}</h2>
          {canPlan && <Button size="sm" variant="secondary" onClick={() => setFactModal({ open: true, editing: null })}><Plus className="h-4 w-4" /> Add</Button>}
        </div>
        {learned.length === 0 ? (
          <EmptyState icon={Sparkles} title={tr('lifeEvents.bubalyIsStillGettingToKnow')} description={tr('lifeEventsModule.preferencesRoutinesAndTraditionsYou')} />
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {learned.map((f) => (
              <div key={f.id} className={cn('group rounded-xl border p-3', f.is_pinned ? 'border-brand/40 bg-brand/5' : 'border-border bg-surface/40')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{f.label}</p>
                    <p className="mt-0.5 text-sm text-muted">{f.value}</p>
                    {f.notes && <p className="mt-1 text-xs text-muted">{f.notes}</p>}
                  </div>
                  {canPlan && <div className="flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 transition sm:group-hover:opacity-100 coarse:opacity-100 focus-within:opacity-100">
                    <button onClick={() => togglePin(f)} aria-label={f.is_pinned ? tr('dialogTitle.unpin') : tr('dialogTitle.pin')} className="rounded-lg p-1.5 text-muted hover:text-brand-text">{f.is_pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}</button>
                    <button onClick={() => setFactModal({ open: true, editing: f })} aria-label={tr('lifeEvents.edit')} className="rounded-lg p-1.5 text-muted hover:text-fg"><Pencil className="h-3.5 w-3.5" /></button>
                    <button onClick={() => removeFact(f)} aria-label={tr('lifeEvents.remove')} className="rounded-lg p-1.5 text-muted hover:text-danger"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  <span className="inline-block rounded-full border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted">{f.category}</span>
                  {/* §26: the family can see what Bubaly believes and where it
                      got it. The section is titled "What Bubaly has learned"
                      and lists every fact, so without this a preference you
                      typed yourself reads as something Bubaly worked out. */}
                  {(f.source === 'ai_conversation' || f.source === 'ai_inferred') && (
                    <span className="inline-block rounded-full border border-brand/40 bg-brand/5 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-brand-text">
                      {f.source === 'ai_conversation' ? 'Bubaly kept this' : 'Bubaly worked this out'}
                      {typeof f.confidence === 'number' ? ` · ${f.confidence}%` : ''}
                    </span>
                  )}
                  {f.expires_at && new Date(f.expires_at) <= new Date() && (
                    <span className="inline-block rounded-full border border-warning/40 bg-warning/5 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-warning">{tr('lifeEvents.outOfDate')}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ── Coming up (M34) ─────────────────────────────────────────────────
          Proposals derived on the server from the family's OWN rows — a term
          date, a pet added this week, a project still at the planning stage.
          Each one says why, so it reads as an offer rather than a guess. */}
      {(suggestionsUnavailable || offered.length > 0) && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <CalendarClock className="h-4 w-4 text-brand-text" /> {tr('lifeEvents.comingUp')}
          </h2>
          {suggestionsUnavailable ? (
            /* The proposals are computed on the server, so the only honest
               retry is one that asks the server again. */
            <ErrorState message={tr('lifeEventsModule.couldNotWorkOutWhatIsComingUp')} onRetry={() => window.location.reload()} />
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {offered.map((s) => {
                const template = LIFE_EVENT_TEMPLATES.find((t) => t.key === s.templateKey);
                const Icon = TEMPLATE_ICON[template?.icon ?? ''] ?? Sparkles;
                return (
                  <div key={s.templateKey} className="flex flex-col gap-2 rounded-xl border border-brand/30 bg-brand/5 p-3">
                    <div className="flex items-center gap-2">
                      <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand/10 text-brand-text"><Icon className="h-4 w-4" /></span>
                      <span className="text-sm font-semibold">{template?.title ?? s.title}</span>
                    </div>
                    <p className="text-xs text-muted">{tr(s.reasonKey, s.reasonParams)}</p>
                    {canPlan && <Button
                      size="sm"
                      variant="secondary"
                      className="self-start"
                      onClick={() => {
                        setSuggestedDate(launchDateFor(s, clock.todayKey()));
                        setStartTemplate(s.templateKey);
                      }}
                    >
                      {tr('lifeEvents.startPlaybook')}
                    </Button>}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ── Life-event playbooks ────────────────────────────────────────────── */}
      {canPlan && <section className="space-y-3">
        <h2 className="text-sm font-semibold">{tr('lifeEvents.startALifeEventPlaybook')}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {LIFE_EVENT_TEMPLATES.map((t) => {
            const Icon = TEMPLATE_ICON[t.icon] ?? Sparkles;
            return (
              <button key={t.key} onClick={() => setStartTemplate(t.key)}
                className="group flex flex-col rounded-2xl border border-border bg-surface/40 p-4 text-left transition hover:border-brand/50 hover:bg-brand/[0.03]">
                <div className="flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand/10 text-brand-text"><Icon className="h-5 w-5" /></span>
                  <span className="font-semibold">{t.title}</span>
                  <ChevronRight className="ml-auto h-4 w-4 text-muted transition group-hover:translate-x-0.5 group-hover:text-brand-text" />
                </div>
                <p className="mt-2 text-xs text-muted">{t.description}</p>
                <p className="mt-2 text-[11px] text-muted">{t.items.length} {tr('lifeEvents.guidedSteps')}</p>
              </button>
            );
          })}
        </div>
      </section>}

      {/* ── Active plans ────────────────────────────────────────────────────── */}
      {activePlans.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">{tr('lifeEvents.yourPlaybooks')}</h2>
          <div className="space-y-4">
            {activePlans.map((p) => {
              const pItems = itemsByPlan.get(p.id) ?? [];
              const done = pItems.filter((i) => i.is_done).length;
              const pct = pItems.length ? Math.round((done / pItems.length) * 100) : 0;
              const Icon = TEMPLATE_ICON[LIFE_EVENT_TEMPLATES.find((t) => t.key === p.template_key)?.icon ?? ''] ?? Sparkles;
              return (
                <div key={p.id} className="rounded-2xl border border-border bg-surface/40 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand/10 text-brand-text"><Icon className="h-[1.125rem] w-[1.125rem]" /></span>
                      <div>
                        <p className="font-semibold">{p.title}{p.status === 'completed' && <span className="ml-2 text-xs text-emerald-400">complete</span>}</p>
                        <p className="text-xs text-muted">{p.event_date ? `Target ${fmtFullDate(p.event_date)}` : 'No date set'} · {done}/{pItems.length} done</p>
                      </div>
                    </div>
                    {canPlan && <div className="flex shrink-0 items-center gap-1 text-xs">
                      {p.status !== 'completed'
                        ? <button onClick={() => setPlanStatus(p.id, 'completed')} className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-muted hover:text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" /> {tr('lifeEvents.complete')}</button>
                        : <button onClick={() => setPlanStatus(p.id, 'active')} className="rounded-lg border border-border px-2 py-1 text-muted hover:text-fg">{tr('lifeEvents.reopen')}</button>}
                      <button onClick={() => archivePlan(p)} aria-label={tr('lifeEvents.archive')} className="rounded-lg border border-border p-1.5 text-muted hover:text-fg"><Archive className="h-3.5 w-3.5" /></button>
                    </div>}
                  </div>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted/10">
                    <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${pct}%` }} />
                  </div>
                  <ul className="mt-3 space-y-1.5">
                    {pItems.map((it) => {
                      const ItIcon = ITEM_ICON[it.category] ?? ListChecks;
                      const step = (
                        <>
                          <span className={cn('grid h-5 w-5 shrink-0 place-items-center rounded-md border', it.is_done ? 'border-brand bg-brand text-white' : 'border-border text-transparent')}>
                            <Check className="h-3.5 w-3.5" />
                          </span>
                          <ItIcon className={cn('h-3.5 w-3.5 shrink-0', it.is_done ? 'text-muted' : 'text-brand-text')} />
                          <span className={cn('min-w-0 flex-1 truncate', it.is_done && 'text-muted line-through')}>{it.title}</span>
                          {it.due_on && <span className="shrink-0 text-[11px] text-muted">{fmtDate(it.due_on)}</span>}
                        </>
                      );
                      // A guest reads the checklist; only a planner ticks it.
                      return (
                        <li key={it.id}>
                          {canPlan
                            ? <button onClick={() => toggleItem(it)} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition hover:bg-muted/5">{step}</button>
                            : <div className="flex w-full items-center gap-2.5 px-2 py-1.5 text-sm">{step}</div>}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Start-template date modal */}
      {startTemplate && (
        <StartModal
          template={LIFE_EVENT_TEMPLATES.find((t) => t.key === startTemplate)!}
          launching={launching}
          initialDate={suggestedDate}
          onClose={() => { setStartTemplate(null); setSuggestedDate(null); }}
          onLaunch={launch}
        />
      )}

      {/* Add/edit learned fact */}
      {factModal && (
        <FactModal
          familyId={familyId} userId={userId} editing={factModal.editing}
          onClose={() => setFactModal(null)}
          onSaved={async () => {
            const edited = Boolean(factModal.editing);
            setFactModal(null);
            await refreshFacts();
            success(edited ? 'Updated' : 'Saved');
          }}
          onError={toastError}
        />
      )}
    </div>
  );
}

function StartModal({ template, launching, initialDate, onClose, onLaunch }: {
  template: (typeof LIFE_EVENT_TEMPLATES)[number]; launching: boolean; initialDate?: string | null;
  onClose: () => void; onLaunch: (date: string | null) => void;
}) {
  const tr = useTranslations();
  const clock = useFamilyClock();
  // The family's day, `defaultLeadDays` on (TIME-003). This read Greenwich's
  // date of the phone's clock, a day off either side of midnight UTC.
  const defaultDate = useMemo(() => {
    if (initialDate) return initialDate;
    return clock.wallKey(clock.addDays(clock.wallToday(), template.defaultLeadDays));
  }, [template.defaultLeadDays, initialDate, clock]);
  const [date, setDate] = useState(defaultDate);
  return (
    <Modal open onClose={onClose} title={tr('itemAction.startTitled', { name: template.title })} description={template.description}>
      <div className="space-y-4">
        <Field label={tr('lifeEvents.whenIsItTheChecklistSchedules')}>
          {(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <p className="text-xs text-muted">{tr('lifeEvents.creates')} {template.items.length} {tr('lifeEvents.scheduledStepsYouCanCheckOff')}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{tr('lifeEvents.cancel')}</Button>
          <Button onClick={() => onLaunch(date || null)} disabled={launching} loading={launching}>{tr('lifeEvents.startPlaybook')}</Button>
        </div>
      </div>
    </Modal>
  );
}

/** A callback that may finish now or later. */
type MaybePromise = void | Promise<void>;

function FactModal({ familyId, userId, editing, onClose, onSaved, onError }: {
  familyId: string; userId: string | null; editing: Fact | null; onClose: () => void; onSaved: () => MaybePromise; onError: (m: string) => void;
}) {
  const tr = useTranslations();
  const [label, setLabel] = useState(editing?.label ?? '');
  const [value, setValue] = useState(editing?.value ?? '');
  const [category, setCategory] = useState(editing?.category ?? 'preference');
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [saving, setSaving] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim() || !value.trim()) { onError(tr('lifeEventsModule.addALabelAndA')); return; }
    setSaving(true);
    const res = await saveFactAction(editing?.id ?? null, {
      label: label.trim(), value: value.trim(), category, notes: notes.trim() || null,
    });
    setSaving(false);
    if (!res.ok) { onError(res.error); return; }
    await onSaved();
  }
  return (
    // A person typing here is telling Bubaly, not Bubaly learning — and the
    // row is written with `source: 'user'`, so the old title was the one
    // sentence on this screen the data disagreed with.
    <Modal open onClose={onClose} title={editing ? tr('dialogTitle.edit') : tr('dialogTitle.tellBubalySomething')}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={tr('lifeEvents.label')}>{(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={tr('lifeEvents.fridayTradition')} autoFocus />}</Field>
        <Field label={tr('lifeEvents.value')}>{(id) => <Input id={id} value={value} onChange={(e) => setValue(e.target.value)} placeholder={tr('lifeEvents.pizzaMovieNight')} />}</Field>
        <Field label={tr('lifeEvents.kind')}>{(id) => (
          <Select id={id} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="preference">{tr('lifeEvents.preference')}</option>
            <option value="about">{tr('lifeEvents.aboutUs')}</option>
            <option value="important">{tr('lifeEvents.important')}</option>
          </Select>
        )}</Field>
        <Field label={tr('lifeEvents.notesOptional')}>{(id) => <Textarea id={id} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{tr('lifeEvents.cancel')}</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save' : 'Add'}</Button>
        </div>
      </form>
    </Modal>
  );
}
