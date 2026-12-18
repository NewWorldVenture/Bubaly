'use client';

import { useId, useState, useRef } from 'react';
import { Plus, Trash2, ToggleLeft, ToggleRight, ChevronDown, ChevronUp, GripVertical } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { labelledGroup } from '@/lib/ui/a11y';
import { TRUST_LABEL_KEYS, TRUST_LEVELS, TRUST_ICONS, type TrustLevel } from '@/lib/guardian/trust';
import { ROUTING_MODE_LABEL_KEYS, type RoutingMode } from '@/lib/guardian/pipeline';
import { createRuleAction, toggleRuleAction, deleteRuleAction } from '@/app/(app)/guardian/actions';
import { useToast } from '@/components/ui/toast';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useConfirm } from '@/components/ui/confirm';
import { useDialogBehavior } from '@/lib/a11y/use-dialog-behavior';
import { describeDbError } from '@/lib/supabase/errors';

type Rule = {
  id: string;
  name: string;
  description: string | null;
  priority: number;
  is_active: boolean;
  ai_suggested: boolean;
  condition_trust_levels: TrustLevel[] | null;
  condition_time_start: string | null;
  condition_time_end: string | null;
  condition_days_of_week: number[] | null;
  condition_contexts: string[] | null;
  condition_caller_pattern: string | null;
  action_routing_mode: RoutingMode;
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CONTEXTS = [
  { value: 'driving', label: '🚗 Driving' },
  { value: 'meeting', label: '💼 Meeting' },
  { value: 'sleeping', label: '😴 Sleeping' },
  { value: 'vacation', label: '🌴 Vacation' },
  { value: 'do_not_disturb', label: '🔕 Do Not Disturb' },
];

const contextLabel = (value: string) => CONTEXTS.find((c) => c.value === value)?.label ?? value;

// The field says 1–999. `parseInt(…) || 100` turned a typed 0 into the default
// 100 (the bottom of the list, not the top) and let -5 or 5000 through as typed.
function rulePriority(value: string): number {
  const typed = parseInt(value, 10);
  return Number.isFinite(typed) ? Math.min(999, Math.max(1, typed)) : 100;
}

const ROUTING_MODES: RoutingMode[] = [
  'immediate_ring', 'immediate_ai_summary', 'ai_handle_first',
  'voicemail_first', 'silent_handling', 'blocked',
];

export function RulesEditor({ rules: initial }: { rules: Rule[] }) {
  const t = useTranslations();
  const askConfirm = useConfirm();
  const tr = useTranslations();
  const { success: toastSuccess, error: toastError } = useToast();
  const [rules, setRules] = useState(initial);
  const [creating, setCreating] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  async function handleToggle(id: string, isActive: boolean) {
    // A server action REJECTS when the request never arrives (offline, a
    // deploy mid-tap). Uncaught, the tap did nothing and said nothing.
    let res: Awaited<ReturnType<typeof toggleRuleAction>>;
    try {
      res = await toggleRuleAction(id, !isActive);
    } catch (err) {
      toastError(describeDbError(err, t('guardian.couldNotUpdateTheGuardianRouting')));
      return;
    }
    if (!res.ok) { toastError(res.error); return; }
    setRules(prev => prev.map(r => r.id === id ? { ...r, is_active: !isActive } : r));
    toastSuccess(!isActive ? 'Rule enabled' : 'Rule disabled');
  }

  async function handleDelete(id: string) {
    if (!(await askConfirm({ title: t('rulesEditor.deleteRuleQ'), body: t('rulesEditor.deleteRuleBody') }))) return;
    let res: Awaited<ReturnType<typeof deleteRuleAction>>;
    try {
      res = await deleteRuleAction(id);
    } catch (err) {
      toastError(describeDbError(err, t('guardian.couldNotDeleteTheGuardianRouting')));
      return;
    }
    if (!res.ok) { toastError(res.error); return; }
    setRules(prev => prev.filter(r => r.id !== id));
    toastSuccess(t('rulesEditor.ruleDeleted'));
  }

  async function handleCreate(form: NewRuleForm) {
    const name = form.name.trim();
    const priority = rulePriority(form.priority);
    let res: Awaited<ReturnType<typeof createRuleAction>>;
    try {
      res = await createRuleAction({
        name,
        description: form.description,
        priority,
        condition_trust_levels: form.trust_levels.length > 0 ? form.trust_levels : undefined,
        condition_time_start: form.time_start || undefined,
        condition_time_end: form.time_end || undefined,
        condition_days_of_week: form.days.length > 0 ? form.days : undefined,
        condition_contexts: form.contexts.length > 0 ? form.contexts : undefined,
        condition_caller_pattern: form.caller_pattern || undefined,
        action_routing_mode: form.routing_mode,
      });
    } catch (err) {
      toastError(describeDbError(err, t('guardian.couldNotCreateTheGuardianRouting')));
      return;
    }
    if (!res.ok) { toastError(res.error); return; }
    toastSuccess(t('rulesEditor.ruleCreated'));
    setCreating(false);
    setRules(prev => [...prev, {
      id: res.data!.id,
      name,
      description: form.description || null,
      priority,
      is_active: true,
      ai_suggested: false,
      condition_trust_levels: form.trust_levels.length > 0 ? form.trust_levels : null,
      condition_time_start: form.time_start || null,
      condition_time_end: form.time_end || null,
      condition_days_of_week: form.days.length > 0 ? form.days : null,
      condition_contexts: form.contexts.length > 0 ? form.contexts : null,
      condition_caller_pattern: form.caller_pattern || null,
      action_routing_mode: form.routing_mode,
    }]);
  }

  const sorted = [...rules].sort((a, b) => a.priority - b.priority);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted">
          {tr('rulesEditor.rulesAreEvaluatedInPriorityOrder')}
        </p>
        <button
          onClick={() => setCreating(true)}
          className="flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-xs font-semibold text-white hover:brightness-95 transition shrink-0"
        >
          <Plus className="h-3.5 w-3.5" /> {tr('rulesEditor.newRule')}
        </button>
      </div>

      {sorted.length === 0 && !creating && (
        <div className="rounded-2xl border border-border bg-surface/40 py-10 text-center text-sm text-muted">
          {tr('rulesEditor.noRulesYetCreateYourFirst')}
        </div>
      )}

      <div className="space-y-2">
        {sorted.map((rule) => (
          <div
            key={rule.id}
            className={cn(
              'rounded-2xl border transition',
              rule.is_active ? 'border-border bg-surface/40' : 'border-dashed border-border bg-surface/20',
            )}
          >
            <div className="flex items-center gap-3 px-4 py-3">
              <GripVertical className="h-4 w-4 text-muted/40 cursor-grab" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{rule.name}</span>
                  {rule.ai_suggested && (
                    <span className="rounded-full bg-purple-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-purple-400">AI</span>
                  )}
                  <span className="ml-auto text-[10px] text-muted">#{rule.priority}</span>
                </div>
                <p className="text-xs text-muted mt-0.5">
                  → <span className="text-brand-text">{t(ROUTING_MODE_LABEL_KEYS[rule.action_routing_mode])}</span>
                  {/* `[].length && …` renders a literal 0, so every list here is asked `> 0`. */}
                  {(rule.condition_trust_levels?.length ?? 0) > 0 && (
                    <> · {rule.condition_trust_levels!.map(t => TRUST_ICONS[t]).join(' ')}</>
                  )}
                  {/* A window needs both ends: lib/guardian/rules.ts ignores a one-sided one. */}
                  {rule.condition_time_start && rule.condition_time_end && (
                    <> · {rule.condition_time_start}–{rule.condition_time_end}</>
                  )}
                </p>
              </div>
              <button aria-label={tr(expanded === rule.id ? 'a11y.collapse' : 'a11y.expand')} aria-expanded={expanded === rule.id}
                onClick={() => setExpanded(expanded === rule.id ? null : rule.id)}
                className="rounded-lg p-1.5 text-muted hover:bg-surface transition"
              >
                {expanded === rule.id ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
              <button
                aria-label={tr('a11y.toggle')}
                role="switch"
                aria-checked={rule.is_active}
                onClick={() => handleToggle(rule.id, rule.is_active)}
                className="text-muted hover:text-fg transition"
              >
                {rule.is_active
                  ? <ToggleRight className="h-5 w-5 text-brand-text" />
                  : <ToggleLeft className="h-5 w-5" />
                }
              </button>
              <button aria-label={t('a11y.delete')}
                onClick={() => handleDelete(rule.id)}
                className="rounded-lg p-1.5 text-muted hover:bg-red-500/10 hover:text-red-400 transition"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>

            {expanded === rule.id && (
              <div className="border-t border-border bg-elevated/40 px-4 py-3 space-y-2 text-xs">
                {rule.description && <p className="text-muted">{rule.description}</p>}
                {(rule.condition_trust_levels?.length ?? 0) > 0 && (
                  <DetailRow label={t('rulesEditor.trustLevels')} value={rule.condition_trust_levels!.map((lvl) => `${TRUST_ICONS[lvl]} ${t(TRUST_LABEL_KEYS[lvl])}`).join(', ')} />
                )}
                {rule.condition_time_start && rule.condition_time_end && (
                  <DetailRow label={t('rulesEditor.time')} value={`${rule.condition_time_start} – ${rule.condition_time_end}`} />
                )}
                {(rule.condition_days_of_week?.length ?? 0) > 0 && (
                  <DetailRow label={t('rulesEditor.days')} value={rule.condition_days_of_week!.map(d => DAYS[d]).join(', ')} />
                )}
                {(rule.condition_contexts?.length ?? 0) > 0 && (
                  <DetailRow label={t('rulesEditor.context')} value={rule.condition_contexts!.map(contextLabel).join(', ')} />
                )}
                {rule.condition_caller_pattern && (
                  <DetailRow label={t('rulesEditor.pattern')} value={rule.condition_caller_pattern} />
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {creating && (
        <NewRuleModal
          onSave={handleCreate}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <span className="w-20 shrink-0 text-muted">{label}</span>
      <span className="text-fg">{value}</span>
    </div>
  );
}

type NewRuleForm = {
  name: string;
  description: string;
  priority: string;
  trust_levels: TrustLevel[];
  time_start: string;
  time_end: string;
  days: number[];
  contexts: string[];
  caller_pattern: string;
  routing_mode: RoutingMode;
};

function NewRuleModal({ onSave, onClose }: { onSave: (f: NewRuleForm) => void; onClose: () => void }) {
  // Declared `role="dialog" aria-modal="true"` and provided none of what that
  // promises. The hook supplies Escape, focus move-in, the Tab trap and focus
  // restore — the same one the photo lightbox and the contact editor use.
  // Every caption in this form named nothing. The four over button rows were
  // `<label>`s pointing at no control at all; the three over real inputs had no
  // `htmlFor`. Both are fixed with ids and references — the caption text is
  // already written and already translated, so this costs no new copy.
  const trustId = useId();
  const daysId = useId();
  const contextId = useId();
  const actionId = useId();
  const startId = useId();
  const endId = useId();
  const priorityId = useId();
  const tr = useTranslations();
  // The markup below declares `aria-modal="true"`. This is what makes that true:
  // focus enters the dialog, Tab cycles inside it, Escape closes, and focus
  // returns to the control that opened it.
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogBehavior(dialogRef, true, { onClose });
  const [form, setForm] = useState<NewRuleForm>({
    name: '', description: '', priority: '100',
    trust_levels: [], time_start: '', time_end: '',
    days: [], contexts: [], caller_pattern: '',
    routing_mode: 'ai_handle_first',
  });
  const [saving, setSaving] = useState(false);
  // The matcher applies a time window only when it has BOTH ends
  // (lib/guardian/rules.ts). A rule saved with one would look time-limited
  // here and apply at every hour, which for "Blocked" is the wrong way to fail.
  const halfWindow = Boolean(form.time_start) !== Boolean(form.time_end);
  const canSave = !saving && form.name.trim() !== '' && !halfWindow;

  function toggleTrust(t: TrustLevel) {
    setForm(p => ({
      ...p,
      trust_levels: p.trust_levels.includes(t) ? p.trust_levels.filter(x => x !== t) : [...p.trust_levels, t],
    }));
  }
  function toggleDay(d: number) {
    setForm(p => ({ ...p, days: p.days.includes(d) ? p.days.filter(x => x !== d) : [...p.days, d] }));
  }
  function toggleCtx(c: string) {
    setForm(p => ({ ...p, contexts: p.contexts.includes(c) ? p.contexts.filter(x => x !== c) : [...p.contexts, c] }));
  }


  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="rules-editor-title"
        className="relative z-10 w-full max-w-lg max-h-[85dvh] overflow-y-auto rounded-2xl border border-border bg-bg shadow-2xl outline-none"
      >
        <div className="sticky top-0 z-10 border-b border-border bg-bg px-5 py-4">
          <h2 id="rules-editor-title" className="text-lg font-bold">{tr('rulesEditor.newRule')}</h2>
          <p className="text-xs text-muted mt-0.5">{tr('rulesEditor.allConditionsMustMatchForThe')}</p>
        </div>
        <div className="p-5 space-y-4">
          <input
            value={form.name}
            onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
            placeholder={tr('rulesEditor.ruleNameEGQuietHours')}
            className="h-10 w-full rounded-lg border border-border bg-elevated px-3 text-sm"
          />
          <textarea
            value={form.description}
            onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
            placeholder={tr('rulesEditor.descriptionOptional')}
            className="w-full rounded-lg border border-border bg-elevated px-3 py-2 text-sm min-h-[50px]"
          />
          <div>
            <span id={trustId} className="mb-2 block text-xs font-semibold text-muted uppercase tracking-wide">{tr('rulesEditor.trustLevelsAnyOfThese')}</span>
            <div {...labelledGroup(trustId)} className="flex flex-wrap gap-1.5">
              {TRUST_LEVELS.map((t) => (
                <button key={t} type="button" onClick={() => toggleTrust(t)} aria-pressed={form.trust_levels.includes(t)}
                  className={cn('rounded-full border px-2.5 py-1 text-xs font-medium transition',
                    form.trust_levels.includes(t) ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:border-brand/40'
                  )}>
                  {TRUST_ICONS[t]} {tr(TRUST_LABEL_KEYS[t])}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {halfWindow && (
              <p role="alert" className="col-span-2 text-xs text-danger">{tr('rulesEditor.setBothTimes')}</p>
            )}
            <div>
              <label htmlFor={startId} className="mb-1 block text-xs font-medium text-muted">{tr('rulesEditor.timeStart')}</label>
              <input id={startId} type="time" value={form.time_start} onChange={e => setForm(p => ({ ...p, time_start: e.target.value }))}
                className="h-10 w-full rounded-lg border border-border bg-elevated px-3 text-sm" />
            </div>
            <div>
              <label htmlFor={endId} className="mb-1 block text-xs font-medium text-muted">{tr('rulesEditor.timeEnd')}</label>
              <input id={endId} type="time" value={form.time_end} onChange={e => setForm(p => ({ ...p, time_end: e.target.value }))}
                className="h-10 w-full rounded-lg border border-border bg-elevated px-3 text-sm" />
            </div>
          </div>
          <div>
            <span id={daysId} className="mb-2 block text-xs font-semibold text-muted uppercase tracking-wide">{tr('rulesEditor.daysOfWeek')}</span>
            <div {...labelledGroup(daysId)} className="flex gap-1.5">
              {DAYS.map((d, i) => (
                <button key={d} type="button" onClick={() => toggleDay(i)} aria-pressed={form.days.includes(i)}
                  className={cn('flex-1 rounded-lg border py-2 text-xs font-medium transition',
                    form.days.includes(i) ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:border-brand/40'
                  )}>{d[0]}</button>
              ))}
            </div>
          </div>
          <div>
            <span id={contextId} className="mb-2 block text-xs font-semibold text-muted uppercase tracking-wide">{tr('rulesEditor.context')}</span>
            <div {...labelledGroup(contextId)} className="flex flex-wrap gap-1.5">
              {CONTEXTS.map((c) => (
                <button key={c.value} type="button" onClick={() => toggleCtx(c.value)} aria-pressed={form.contexts.includes(c.value)}
                  className={cn('rounded-full border px-2.5 py-1 text-xs font-medium transition',
                    form.contexts.includes(c.value) ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:border-brand/40'
                  )}>{c.label}</button>
              ))}
            </div>
          </div>
          <input
            value={form.caller_pattern}
            onChange={e => setForm(p => ({ ...p, caller_pattern: e.target.value }))}
            placeholder={tr('rulesEditor.callerNumberNamePatternRegexOptional')}
            className="h-10 w-full rounded-lg border border-border bg-elevated px-3 text-sm font-mono"
          />
          <div>
            <span id={actionId} className="mb-2 block text-xs font-semibold text-muted uppercase tracking-wide">{tr('rulesEditor.action')}</span>
            <div {...labelledGroup(actionId)} className="grid grid-cols-2 gap-1.5">
              {ROUTING_MODES.map((mode) => (
                <button key={mode} type="button" onClick={() => setForm(p => ({ ...p, routing_mode: mode }))} aria-pressed={form.routing_mode === mode}
                  className={cn('rounded-xl border px-3 py-2 text-xs font-medium text-left transition',
                    form.routing_mode === mode ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:border-brand/40'
                  )}>
                  {tr(ROUTING_MODE_LABEL_KEYS[mode])}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor={priorityId} className="mb-1 block text-xs font-medium text-muted">{tr('rulesEditor.priorityLowerHigherPriority')}</label>
            <input id={priorityId} type="number" min="1" max="999" value={form.priority} onChange={e => setForm(p => ({ ...p, priority: e.target.value }))}
              className="h-10 w-32 rounded-lg border border-border bg-elevated px-3 text-sm" />
          </div>
        </div>
        <div className="sticky bottom-0 border-t border-border bg-bg px-5 py-4 flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-xl border border-border py-2.5 text-sm font-medium hover:bg-surface transition">{tr('rulesEditor.cancel')}</button>
          <button
            onClick={async () => { if (!canSave) return; setSaving(true); try { await onSave(form); } finally { setSaving(false); } }}
            disabled={!canSave}
            className="flex-1 rounded-xl bg-brand py-2.5 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50 transition"
          >
            {saving ? 'Creating…' : 'Create Rule'}
          </button>
        </div>
      </div>
    </div>
  );
}
