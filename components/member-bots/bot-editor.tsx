'use client';

// The screen where a member's own bot is named, given a face and tuned.
//
// Every member of a family has a bot ("Leo's Bubaly") that reports to the
// family's Chief of Staff. Who may change what on it is decided on the server
// (lib/member-bots/policy.ts, editRights); `view.rights` is that same answer,
// so this screen only shows a control the save would accept. The server still
// decides every save: a control shown here is a convenience, not the boundary.
//
// Two modes:
//   setup  a short stepped flow for a bot's first set-up (by its member, or by a
//          parent for a child or teen with no login of their own). Its last
//          step saves every field the viewer may set, with finishSetup, so the
//          bot is recorded as set up.
//   edit   one form. Save sends only the fields that changed, so it never puts
//          back what someone else changed meanwhile; the save is also refused
//          outright if the bot changed since this screen loaded it
//          (expectedUpdatedAt), and the screen offers a reload.

import { useId, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronLeft, ChevronRight, Lock, Pause, Play, ShieldCheck } from 'lucide-react';
import { saveMemberBotAction, type MemberBotView } from '@/app/(app)/family/bot-actions';
import type { BotChanges } from '@/lib/member-bots/policy';
import {
  BOT_AVATARS, BOT_NAME_MAX, BOT_TONES, MAX_FOCUS_AREAS, levelCeiling, levelsUpTo, minLevel,
  type BotAvatar, type BotFocusArea, type BotTone, type PermissionLevel,
} from '@/lib/member-bots/options';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';
import { Input, Field, Select } from '@/components/ui/input';
import { cn } from '@/lib/utils/cn';
import { firstName } from '@/lib/utils/format';

type Mode = 'edit' | 'setup';
type Step = 'identity' | 'personality' | 'level';

/** What the form holds while it is being edited. */
type Draft = {
  displayName: string;
  avatar: BotAvatar;
  tone: BotTone;
  focusAreas: BotFocusArea[];
  permissionLevel: PermissionLevel;
  paused: boolean;
  shareFreeBusy: boolean;
  /** The parent's limit as the select shows it: the role's cap stands for "no extra limit". */
  limit: PermissionLevel;
  memberCanEdit: boolean;
};

/** The limit a parent has set, read as a level the select can show. */
function savedLimit(view: MemberBotView): PermissionLevel {
  return minLevel(view.bot.parentLimit ?? view.roleCap, view.roleCap);
}

/**
 * The bot's areas this member's role may still pick. A child who was a teen
 * may have "shopping" left over; it is not shown, and the next save of the
 * areas drops it (the server would refuse it as bad_focus).
 */
function allowedAreas(view: MemberBotView): BotFocusArea[] {
  return view.bot.focusAreas.filter((area) => view.focusAreas.includes(area));
}

function draftOf(view: MemberBotView): Draft {
  const top = view.levels[view.levels.length - 1] ?? 'observe';
  return {
    displayName: view.bot.displayName,
    avatar: view.bot.avatar,
    tone: view.bot.tone,
    focusAreas: allowedAreas(view),
    permissionLevel: minLevel(view.bot.permissionLevel, top),
    paused: view.bot.paused,
    shareFreeBusy: view.bot.shareFreeBusy,
    limit: savedLimit(view),
    memberCanEdit: view.bot.memberCanEdit,
  };
}

const cleanName = (raw: string) => raw.replace(/\s+/g, ' ').trim();
const sameAreas = (a: readonly string[], b: readonly string[]) => [...a].sort().join(',') === [...b].sort().join(',');

/**
 * The changes to send. `all` (the setup's last step) sends every field the
 * viewer may set, so the bot is saved as the member saw it; otherwise only the
 * fields that differ from the bot as loaded. Pause is never part of either: it
 * saves on its own the moment it is pressed.
 */
function changesFrom(view: MemberBotView, draft: Draft, all: boolean): BotChanges {
  const { bot, rights } = view;
  const changes: BotChanges = {};
  if (rights.personal) {
    const name = cleanName(draft.displayName);
    if (all || name !== bot.displayName) changes.displayName = name;
    if (all || draft.tone !== bot.tone) changes.tone = draft.tone;
    // Compared with the areas the form opened with, so an untouched list is
    // never re-sent. One that still carries an area the role lost goes back
    // without it the first time the member changes their areas.
    if (all || !sameAreas(draft.focusAreas, allowedAreas(view))) changes.focusAreas = draft.focusAreas;
    if (all || draft.permissionLevel !== bot.permissionLevel) changes.permissionLevel = draft.permissionLevel;
  }
  if (rights.avatar && (all || draft.avatar !== bot.avatar)) changes.avatar = draft.avatar;
  if (rights.shareFreeBusy && (all || draft.shareFreeBusy !== bot.shareFreeBusy)) changes.shareFreeBusy = draft.shareFreeBusy;
  if (rights.parentControls) {
    // The role's cap is stored as null ("no extra limit"), so a later change to
    // what the role allows still reaches this bot.
    if (all || draft.limit !== savedLimit(view)) changes.parentLimit = draft.limit === view.roleCap ? null : draft.limit;
    if (all || draft.memberCanEdit !== bot.memberCanEdit) changes.memberCanEdit = draft.memberCanEdit;
  }
  return changes;
}

export function BotEditor({ initial, mode, onDone }: {
  initial: MemberBotView;
  mode: Mode;
  onDone?: (view: MemberBotView) => void;
}) {
  const t = useTranslations();
  const { success, error: toastError } = useToast();
  const [view, setView] = useState<MemberBotView>(initial);
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const [saving, setSaving] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [nameError, setNameError] = useState<string | null>(null);

  const { rights, member, bot } = view;
  const name = firstName(member.displayName);
  const botName = cleanName(draft.displayName) || bot.displayName;
  const retired = !!bot.retiredAt;
  const lockedSelf = view.isSelf && !rights.personal;

  // A parent moving the limit sees the levels it leaves straight away; the
  // server works the ceiling out the same way (levelCeiling) when it saves.
  const levels: PermissionLevel[] = rights.parentControls
    ? levelsUpTo(levelCeiling(member.role, draft.limit))
    : view.levels;
  const limitOptions = useMemo(() => levelsUpTo(view.roleCap), [view.roleCap]);
  // A child's or teen's own screen says when a parent's limit hides levels.
  const cappedByParent = !rights.parentControls && view.levels.length < levelsUpTo(view.roleCap).length;

  const steps: Step[] = [];
  if (rights.personal || rights.avatar) steps.push('identity');
  if (rights.personal) steps.push('personality');
  if (rights.personal || rights.shareFreeBusy || rights.parentControls) steps.push('level');
  const step = steps[Math.min(stepIndex, steps.length - 1)];

  const pending = changesFrom(view, draft, false);
  const dirty = Object.keys(pending).length > 0;

  function update(patch: Partial<Draft>) { setDraft((d) => ({ ...d, ...patch })); }

  function setLimit(next: PermissionLevel) {
    // Lowering the limit below the bot's level brings the level down with it,
    // as the server does when only the limit is sent.
    setDraft((d) => ({ ...d, limit: next, permissionLevel: minLevel(d.permissionLevel, levelCeiling(member.role, next)) }));
  }

  function toggleArea(area: BotFocusArea) {
    setDraft((d) => {
      if (d.focusAreas.includes(area)) return { ...d, focusAreas: d.focusAreas.filter((a) => a !== area) };
      if (d.focusAreas.length >= MAX_FOCUS_AREAS) return d;
      return { ...d, focusAreas: [...d.focusAreas, area] };
    });
  }

  /** True when the name may go to the server; says why not otherwise. */
  function checkName(): boolean {
    if (!rights.personal || cleanName(draft.displayName)) { setNameError(null); return true; }
    setNameError(t('memberBots.nameRequired'));
    return false;
  }

  async function send(changes: BotChanges): Promise<MemberBotView | null> {
    const res = await saveMemberBotAction({ memberId: member.id, expectedUpdatedAt: bot.updatedAt, changes }).catch(() => null);
    if (!res) { toastError(t('errors.thatChangeWasNotSaved')); return null; }
    if (!res.ok) {
      // Someone else saved this bot since the screen loaded it: nothing was
      // written, and only a fresh copy can be saved over.
      if (res.reason === 'changed') toastError(res.error, { label: t('memberBots.reload'), onClick: () => window.location.reload() });
      else toastError(res.error);
      return null;
    }
    setView(res.view);
    return res.view;
  }

  async function saveForm() {
    if (!checkName() || !dirty) return;
    setSaving(true);
    const saved = await send(pending);
    setSaving(false);
    if (!saved) return;
    setDraft(draftOf(saved));
    success(t('memberBots.saved'));
    onDone?.(saved);
  }

  async function finishSetup() {
    if (!checkName()) { setStepIndex(Math.max(0, steps.indexOf('identity'))); return; }
    setSaving(true);
    const saved = await send({ ...changesFrom(view, draft, true), finishSetup: true });
    setSaving(false);
    if (!saved) return;
    setDraft(draftOf(saved));
    success(t('memberBots.setupDone', { botName: saved.bot.displayName }));
    onDone?.(saved);
  }

  async function togglePause() {
    setPausing(true);
    const saved = await send({ paused: !bot.paused });
    setPausing(false);
    if (!saved) return;
    // Only the pause is taken from the saved bot: anything else typed into the
    // form and not saved yet stays as it was.
    setDraft((d) => ({ ...d, paused: saved.bot.paused }));
    success(saved.bot.paused ? t('memberBots.pausedToast', { botName: saved.bot.displayName }) : t('memberBots.resumedToast', { botName: saved.bot.displayName }));
  }

  // ── Pieces ────────────────────────────────────────────────────────────────

  const preview = (
    <div className="flex items-center gap-4 rounded-2xl border border-border bg-surface/40 p-4">
      <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-brand/10 text-4xl" aria-hidden>{draft.avatar}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-lg font-bold">{botName}</p>
        <p className="truncate text-xs text-muted">{t('memberBots.botFor', { name: member.displayName })}</p>
        <p className="mt-1 text-xs text-muted">{t('memberBots.reportsToChief')}</p>
      </div>
      {bot.paused && !retired && <StatusPill tone="amber">{t('memberBots.status.paused')}</StatusPill>}
      {retired && <StatusPill tone="muted">{t('memberBots.status.retired')}</StatusPill>}
    </div>
  );

  const lockedNote = lockedSelf && (
    <p className="flex items-start gap-2 rounded-xl border border-border bg-surface/40 p-3 text-sm text-muted">
      <Lock className="mt-0.5 h-4 w-4 shrink-0" /> {t('memberBots.lockedNote')}
    </p>
  );

  const nameSection = rights.personal && (
    <Field label={t('memberBots.section.name')} hint={t('memberBots.nameHint', { max: BOT_NAME_MAX })} error={nameError ?? undefined} required>
      {(id) => (
        <Input id={id} value={draft.displayName} maxLength={BOT_NAME_MAX}
          onChange={(e) => { update({ displayName: e.target.value }); if (nameError) setNameError(null); }}
          placeholder={t('memberBots.namePlaceholder')} />
      )}
    </Field>
  );

  const faceSection = rights.avatar && (
    <Group label={t('memberBots.section.face')}>
      <div className="grid grid-cols-6 gap-2 sm:grid-cols-12">
        {BOT_AVATARS.map((avatar) => (
          <button key={avatar} type="button" aria-pressed={draft.avatar === avatar} aria-label={t('memberBots.faceOption', { avatar })}
            onClick={() => update({ avatar })}
            className={cn('grid aspect-square place-items-center rounded-xl border text-2xl transition focus-ring',
              draft.avatar === avatar ? 'border-brand bg-brand/15' : 'border-border bg-surface/20 hover:bg-elevated')}>
            {avatar}
          </button>
        ))}
      </div>
    </Group>
  );

  const toneSection = rights.personal && (
    <Group label={t('memberBots.section.tone')}>
      <div className="grid gap-2 sm:grid-cols-2">
        {BOT_TONES.map((tone) => (
          <ChoiceButton key={tone} pressed={draft.tone === tone} onClick={() => update({ tone })}
            title={t(`memberBots.tone.${tone}`)} description={t(`memberBots.toneHint.${tone}`)} />
        ))}
      </div>
    </Group>
  );

  const focusSection = rights.personal && (
    <Group label={t('memberBots.section.focus')}
      hint={t('memberBots.focusCount', { count: draft.focusAreas.length, max: MAX_FOCUS_AREAS })}>
      <div className="flex flex-wrap gap-2">
        {view.focusAreas.map((area) => {
          const on = draft.focusAreas.includes(area);
          const full = !on && draft.focusAreas.length >= MAX_FOCUS_AREAS;
          return (
            <button key={area} type="button" aria-pressed={on} disabled={full} onClick={() => toggleArea(area)}
              className={cn('inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-sm font-medium transition focus-ring disabled:cursor-not-allowed disabled:opacity-40',
                on ? 'border-brand bg-brand/15 text-brand-text' : 'border-border bg-surface/20 text-fg hover:bg-elevated')}>
              {on && <Check className="h-3.5 w-3.5" aria-hidden />} {t(`memberBots.focus.${area}`)}
            </button>
          );
        })}
      </div>
    </Group>
  );

  const levelSection = (
    <Group label={t('memberBots.section.level')} hint={cappedByParent ? t('memberBots.levelCappedByParent') : undefined}>
      {rights.personal ? (
        <div className="grid gap-2">
          {levels.map((level) => (
            <ChoiceButton key={level} pressed={draft.permissionLevel === level} onClick={() => update({ permissionLevel: level })}
              title={t(`memberBots.level.${level}`)} description={t(`memberBots.levelHint.${level}`)} />
          ))}
        </div>
      ) : (
        // Shown, not offered: the level is a parent's choice on a locked bot,
        // and another adult's own choice on theirs.
        <div className="rounded-xl border border-border bg-surface/20 p-3">
          <p className="text-sm font-semibold">{t(`memberBots.level.${bot.permissionLevel}`)}</p>
          <p className="mt-0.5 text-xs text-muted">{t(`memberBots.levelHint.${bot.permissionLevel}`)}</p>
        </div>
      )}
    </Group>
  );

  const shareSection = rights.shareFreeBusy && (
    <Toggle checked={draft.shareFreeBusy} onChange={(v) => update({ shareFreeBusy: v })}
      label={view.isSelf ? t('memberBots.shareFreeBusySelf') : t('memberBots.shareFreeBusyOther', { name })}
      hint={t('memberBots.shareFreeBusyHint')} />
  );

  const parentSection = rights.parentControls && (
    <section className="space-y-4 rounded-2xl border border-border bg-surface/40 p-4">
      <div className="flex items-start gap-2">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden />
        <div>
          <h3 className="text-sm font-semibold">{t('memberBots.parentControls')}</h3>
          <p className="mt-0.5 text-xs text-muted">{t('memberBots.parentControlsHint', { name })}</p>
        </div>
      </div>
      <Field label={t('memberBots.highestLevel')}>
        {(id) => (
          <Select id={id} value={draft.limit} onChange={(e) => {
            const next = limitOptions.find((level) => level === e.target.value);
            if (next) setLimit(next);
          }}>
            {limitOptions.map((level) => <option key={level} value={level}>{t(`memberBots.level.${level}`)}</option>)}
          </Select>
        )}
      </Field>
      <Toggle checked={draft.memberCanEdit} onChange={(v) => update({ memberCanEdit: v })}
        label={t('memberBots.letMemberEdit', { name })} hint={t('memberBots.letMemberEditHint', { name })} />
    </section>
  );

  const pauseSection = rights.pause && mode === 'edit' && (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface/40 p-4">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold">{t('memberBots.section.status')}</h3>
        <p className="mt-0.5 text-xs text-muted">
          {bot.paused ? t('memberBots.pausedNote', { botName: bot.displayName }) : t('memberBots.activeNote', { botName: bot.displayName })}
        </p>
      </div>
      <Button type="button" variant="secondary" size="sm" loading={pausing} disabled={pausing || saving} onClick={togglePause}>
        {bot.paused ? <><Play className="h-4 w-4" aria-hidden /> {t('memberBots.resume')}</> : <><Pause className="h-4 w-4" aria-hidden /> {t('memberBots.pause')}</>}
      </Button>
    </section>
  );

  // ── Screens ───────────────────────────────────────────────────────────────

  if (retired) {
    return (
      <div className="space-y-4">
        {preview}
        <p className="text-sm text-muted">{t('memberBots.retiredNote', { name })}</p>
      </div>
    );
  }

  // Nothing this viewer may set up: another adult's bot is theirs to set up,
  // and a parent may only pause it.
  const nothingToSetUp = !rights.personal && !rights.avatar && !rights.shareFreeBusy && !rights.parentControls;

  if (mode === 'setup') {
    if (nothingToSetUp || steps.length === 0) {
      return (
        <div className="space-y-4">
          {preview}
          <p className="text-sm text-muted">{t('memberBots.theySetUpTheirOwn', { name })}</p>
          <div className="flex justify-end">
            <Button type="button" onClick={() => onDone?.(view)}>{t('memberBots.continue')} <ChevronRight className="h-4 w-4" aria-hidden /></Button>
          </div>
        </div>
      );
    }
    const last = stepIndex >= steps.length - 1;
    return (
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (last) void finishSetup(); else if (step !== 'identity' || checkName()) setStepIndex((i) => i + 1); }}>
        {preview}
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('memberBots.stepOf', { n: stepIndex + 1, total: steps.length })}</p>
          <h2 className="mt-1 text-lg font-bold">{t(`memberBots.stepTitle.${step}`)}</h2>
          <div className="mt-2 flex gap-1.5" aria-hidden>
            {steps.map((s, i) => <span key={s} className={cn('h-1.5 flex-1 rounded-full', i <= stepIndex ? 'bg-brand' : 'bg-elevated')} />)}
          </div>
        </div>
        {step === 'identity' && <div className="space-y-5">{lockedNote}{nameSection}{faceSection}</div>}
        {step === 'personality' && <div className="space-y-5">{toneSection}{focusSection}</div>}
        {step === 'level' && <div className="space-y-5">{levelSection}{parentSection}{shareSection}</div>}
        <div className="flex items-center justify-between gap-2">
          {stepIndex > 0
            ? <Button type="button" variant="secondary" onClick={() => setStepIndex((i) => Math.max(0, i - 1))} disabled={saving}><ChevronLeft className="h-4 w-4" aria-hidden /> {t('memberBots.back')}</Button>
            : <span />}
          {last
            ? <Button type="submit" loading={saving} disabled={saving}><Check className="h-4 w-4" aria-hidden /> {t('memberBots.finish')}</Button>
            : <Button type="submit">{t('memberBots.next')} <ChevronRight className="h-4 w-4" aria-hidden /></Button>}
        </div>
      </form>
    );
  }

  const editable = rights.personal || rights.avatar || rights.shareFreeBusy || rights.parentControls;
  return (
    <div className="space-y-5">
      {preview}
      {pauseSection}
      {!editable && <p className="text-sm text-muted">{t('memberBots.theirsToChange', { name })}</p>}
      {editable && (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void saveForm(); }}>
          {lockedNote}
          {nameSection}
          {faceSection}
          {toneSection}
          {focusSection}
          {levelSection}
          {parentSection}
          {shareSection}
          <div className="flex justify-end">
            <Button type="submit" loading={saving} disabled={saving || pausing || !dirty}>{t('memberBots.save')}</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * BotEditor for a server page: finishing the setup goes on to `next`, which
 * the page has already checked is a path on this site (safeInternalRedirect).
 */
export function BotEditorScreen({ initial, mode, next }: { initial: MemberBotView; mode: Mode; next: string }) {
  const router = useRouter();
  return (
    <BotEditor initial={initial} mode={mode}
      onDone={mode === 'setup' ? () => { router.push(next); router.refresh(); } : undefined} />
  );
}

// ── Small parts ─────────────────────────────────────────────────────────────

/** A labelled group of buttons. A fieldset, so the label is announced with each choice. */
function Group({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  const hintId = useId();
  return (
    <fieldset className="space-y-2" aria-describedby={hint ? hintId : undefined}>
      <legend className="text-sm font-medium text-fg">{label}</legend>
      {hint && <p id={hintId} className="text-xs text-muted">{hint}</p>}
      {children}
    </fieldset>
  );
}

function ChoiceButton({ pressed, onClick, title, description }: {
  pressed: boolean; onClick: () => void; title: string; description: string;
}) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={cn('flex w-full items-start gap-3 rounded-xl border p-3 text-left transition focus-ring',
        pressed ? 'border-brand bg-brand/10' : 'border-border bg-surface/20 hover:bg-elevated')}>
      <span className={cn('mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border',
        pressed ? 'border-brand bg-brand text-brand-fg' : 'border-border')} aria-hidden>
        {pressed && <Check className="h-3 w-3" />}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="mt-0.5 block text-xs text-muted">{description}</span>
      </span>
    </button>
  );
}

function Toggle({ checked, onChange, label, hint }: {
  checked: boolean; onChange: (next: boolean) => void; label: string; hint?: string;
}) {
  const labelId = useId();
  const hintId = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p id={labelId} className="text-sm font-medium">{label}</p>
        {hint && <p id={hintId} className="mt-0.5 text-xs text-muted">{hint}</p>}
      </div>
      <button type="button" role="switch" aria-checked={checked} aria-labelledby={labelId}
        aria-describedby={hint ? hintId : undefined} onClick={() => onChange(!checked)}
        className={cn('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition focus-ring',
          checked ? 'border-brand bg-brand' : 'border-border bg-elevated')}>
        <span className={cn('inline-block h-5 w-5 rounded-full bg-white shadow transition', checked ? 'translate-x-5' : 'translate-x-0.5')} />
      </button>
    </div>
  );
}

function StatusPill({ tone, children }: { tone: 'amber' | 'muted'; children: React.ReactNode }) {
  return (
    <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold',
      tone === 'amber' ? 'bg-amber-500/15 text-amber-400' : 'bg-elevated text-muted')}>
      {children}
    </span>
  );
}
