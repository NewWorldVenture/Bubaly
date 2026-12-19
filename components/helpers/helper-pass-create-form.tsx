'use client';

// components/helpers/helper-pass-create-form.tsx — make a helper pass.
//
// The kind of helper decides almost everything: what the card starts with,
// what may be added, what is never on it, and how long it may run
// (lib/helpers/templates.ts). The form shows those promises before the parent
// ticks anything, and the server applies the same rules again
// (resolveSections, clampMinutes), so the form can be wrong only in the
// direction of showing less.

import { useMemo, useState, useTransition } from 'react';
import { Lock, ShieldOff, Eye } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { cn } from '@/lib/utils/cn';
import {
  HELPER_SECTIONS, HELPER_TEMPLATES, NEVER_SHARED, TEMPLATE_SPECS, resolveSections,
  type HelperSection, type HelperTemplate,
} from '@/lib/helpers/templates';
import { createHelperPassAction } from '@/app/(app)/dashboard/helpers/actions';
import {
  LENGTH_CHOICES, NEVER_LABEL_KEYS, SECTION_LABEL_KEYS, TEMPLATE_LABEL_KEYS, TEMPLATE_WHAT_KEYS, durationLabel,
} from '@/components/helpers/labels';
import type { RevealedLink } from '@/components/helpers/helper-pass-manager';

const CHILD_SECTIONS: ReadonlySet<HelperSection> = new Set(['children', 'allergies', 'medications', 'conditions', 'bedtime']);

function lengthChoices(template: HelperTemplate): number[] {
  const spec = TEMPLATE_SPECS[template];
  const list = LENGTH_CHOICES.filter((m) => m <= spec.maxMinutes);
  if (!list.includes(spec.defaultMinutes)) list.push(spec.defaultMinutes);
  if (!list.includes(spec.maxMinutes)) list.push(spec.maxMinutes);
  return [...new Set(list)].sort((a, b) => a - b);
}

export function HelperPassCreateForm({ kids, onCreated, onCancel }: {
  kids: { id: string; name: string }[];
  onCreated: (link: RevealedLink) => void;
  onCancel?: () => void;
}) {
  const t = useTranslations();
  const { error: toastError } = useToast();
  const [pending, startTransition] = useTransition();
  const [template, setTemplate] = useState<HelperTemplate>('babysitter');
  const spec = TEMPLATE_SPECS[template];
  const [picked, setPicked] = useState<Set<string>>(() => new Set(kids.map((k) => k.id)));
  const [sections, setSections] = useState<Set<HelperSection>>(() => new Set(TEMPLATE_SPECS.babysitter.defaults));
  const [minutes, setMinutes] = useState(spec.defaultMinutes);
  const [startNow, setStartNow] = useState(true);
  const [startAt, setStartAt] = useState('');

  const caresForChildren = spec.caresForChildren && kids.length > 0;
  const childCount = caresForChildren ? picked.size : 0;
  // What the server will really store, from what is ticked now.
  const resolved = useMemo(
    () => new Set(resolveSections(template, [...sections], childCount)),
    [template, sections, childCount],
  );
  const offered = HELPER_SECTIONS.filter((s) => spec.defaults.includes(s) || spec.optional.includes(s));
  const neverForThisKind = HELPER_SECTIONS.filter((s) => !offered.includes(s));

  function chooseTemplate(next: HelperTemplate) {
    setTemplate(next);
    setSections(new Set(TEMPLATE_SPECS[next].defaults));
    setMinutes(TEMPLATE_SPECS[next].defaultMinutes);
  }

  function toggleSection(s: HelperSection, on: boolean) {
    setSections((prev) => {
      const next = new Set(prev);
      if (on) next.add(s); else next.delete(s);
      return next;
    });
  }

  function toggleKid(id: string, on: boolean) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id); else next.delete(id);
      return next;
    });
  }

  /** Locked on: help for everyone; who the children are and their allergies whenever children are picked. */
  function lockedOn(s: HelperSection): boolean {
    if (s === 'emergency') return true;
    return childCount > 0 && (s === 'children' || s === 'allergies');
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const helperName = String(form.get('helperName') ?? '').trim();
    if (!helperName) return toastError(t('helpers.nameIsRequired'));
    let startsAt: string | undefined;
    if (!startNow) {
      const when = startAt ? new Date(startAt) : null;
      if (!when || Number.isNaN(when.getTime())) return toastError(t('helpers.pickAStartTime'));
      startsAt = when.toISOString();
    }
    const phone = String(form.get('phone') ?? '').trim();
    const input = {
      template,
      helperName,
      phone,
      email: String(form.get('email') ?? '').trim(),
      memberIds: caresForChildren ? [...picked] : [],
      sections: [...sections],
      startsAt,
      minutes,
      codeWord: String(form.get('codeWord') ?? '').trim(),
      parentNote: String(form.get('parentNote') ?? '').trim(),
    };
    startTransition(async () => {
      const res = await createHelperPassAction(input);
      if (!res.ok) { toastError(res.error); return; }
      onCreated({ path: res.path, helperName, phone: phone || null });
    });
  }

  return (
    <form onSubmit={submit} className="space-y-5 rounded-2xl border border-border bg-surface/30 p-4 sm:p-5">
      <div>
        <p className="mb-1.5 text-sm font-medium">{t('helpers.whoIsHelping')}</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {HELPER_TEMPLATES.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => chooseTemplate(k)}
              aria-pressed={k === template}
              className={cn('rounded-xl border p-3 text-left transition',
                k === template ? 'border-brand/50 bg-brand/10' : 'border-border bg-surface/40 hover:border-brand/40')}
            >
              <p className="text-sm font-semibold">{t(TEMPLATE_LABEL_KEYS[k])}</p>
              <p className="mt-0.5 text-[11px] text-muted">{t(TEMPLATE_WHAT_KEYS[k])}</p>
              <p className="mt-1.5 text-[10px] font-medium text-amber-500">
                {t('helpers.upTo', { length: durationLabel(t, TEMPLATE_SPECS[k].maxMinutes) })}
              </p>
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-xl border border-border/60 bg-surface/20 p-3 text-xs sm:grid-cols-2">
        <div>
          <p className="mb-1 flex items-center gap-1 font-semibold"><Eye className="h-3.5 w-3.5" aria-hidden /> {t('helpers.theyCanSee')}</p>
          <p className="text-muted">{offered.map((s) => t(SECTION_LABEL_KEYS[s])).join(', ')}</p>
        </div>
        <div>
          <p className="mb-1 flex items-center gap-1 font-semibold"><ShieldOff className="h-3.5 w-3.5" aria-hidden /> {t('helpers.theyNeverSee')}</p>
          <p className="text-muted">
            {[...neverForThisKind.map((s) => t(SECTION_LABEL_KEYS[s])), ...NEVER_SHARED.map((n) => t(NEVER_LABEL_KEYS[n]))].join(', ')}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label={t('helpers.helperName')} required>
          {(id) => <Input id={id} name="helperName" maxLength={80} placeholder={t('helpers.helperNamePlaceholder')} autoComplete="off" />}
        </Field>
        <Field label={t('helpers.helperPhone')} hint={t('helpers.optional')}>
          {(id) => <Input id={id} name="phone" type="tel" maxLength={40} autoComplete="off" />}
        </Field>
        <Field label={t('helpers.helperEmail')} hint={t('helpers.optional')}>
          {(id) => <Input id={id} name="email" type="email" maxLength={150} autoComplete="off" />}
        </Field>
      </div>

      {caresForChildren && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t('helpers.whichChildren')}</legend>
          <div className="flex flex-wrap gap-2">
            {kids.map((k) => (
              <label key={k.id} className={cn('flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm',
                picked.has(k.id) ? 'border-brand/50 bg-brand/10' : 'border-border bg-surface/40')}>
                <input type="checkbox" checked={picked.has(k.id)} onChange={(e) => toggleKid(k.id, e.target.checked)} />
                {k.name}
              </label>
            ))}
          </div>
          {picked.size === 0 && <p className="mt-1 text-xs text-muted">{t('helpers.noChildrenPicked')}</p>}
        </fieldset>
      )}

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">{t('helpers.whatIsOnTheCard')}</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {offered.map((s) => {
            const locked = lockedOn(s);
            const dropped = CHILD_SECTIONS.has(s) && childCount === 0;
            const checked = locked || (!dropped && sections.has(s));
            return (
              <label key={s} className={cn('flex min-h-[44px] items-center gap-2 rounded-xl border border-border bg-surface/40 px-3 py-2 text-sm',
                dropped && 'cursor-not-allowed text-muted')}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={locked || dropped}
                  onChange={(e) => toggleSection(s, e.target.checked)}
                />
                <span className="min-w-0 flex-1">{t(SECTION_LABEL_KEYS[s])}</span>
                {locked && <Lock className="h-3.5 w-3.5 text-muted" aria-label={t('helpers.alwaysOn')} />}
                {!locked && spec.optional.includes(s) && <span className="text-[10px] text-muted">{t('helpers.optionalSection')}</span>}
              </label>
            );
          })}
        </div>
        {childCount > 0 && <p className="mt-1 text-xs text-muted">{t('helpers.allergiesAlwaysShown')}</p>}
        {resolved.has('access_codes') && <p className="mt-1 text-xs text-amber-500">{t('helpers.accessCodesWarning')}</p>}
      </fieldset>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Field label={t('helpers.starts')}>
            {(id) => (
              <Select id={id} value={startNow ? 'now' : 'later'} onChange={(e) => setStartNow(e.target.value === 'now')}>
                <option value="now">{t('helpers.startNow')}</option>
                <option value="later">{t('helpers.startLater')}</option>
              </Select>
            )}
          </Field>
          {!startNow && (
            <Input type="datetime-local" aria-label={t('helpers.startTime')} value={startAt} onChange={(e) => setStartAt(e.target.value)} />
          )}
        </div>
        <Field label={t('helpers.howLong')} hint={t('helpers.longestFor', { length: durationLabel(t, spec.maxMinutes), kind: t(TEMPLATE_LABEL_KEYS[template]) })}>
          {(id) => (
            <Select id={id} value={String(minutes)} onChange={(e) => setMinutes(Number(e.target.value))}>
              {lengthChoices(template).map((m) => <option key={m} value={m}>{durationLabel(t, m)}</option>)}
            </Select>
          )}
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('helpers.codeWord')} hint={t('helpers.codeWordHint')}>
          {(id) => <Input id={id} name="codeWord" maxLength={40} autoComplete="off" />}
        </Field>
        <Field label={t('helpers.noteForTheHelper')} hint={t('helpers.optional')}>
          {(id) => <Textarea id={id} name="parentNote" maxLength={1000} rows={3} placeholder={t('helpers.notePlaceholder')} />}
        </Field>
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>{t('helpers.cancel')}</Button>}
        <Button type="submit" loading={pending}>{t('helpers.createPass')}</Button>
      </div>
    </form>
  );
}
