'use client';

// The bot studio: where a member's own bot is named, given a look and tuned.
//
// Every member of a family has a bot ("Leo's Bubaly") that reports to the
// family's Chief of Staff. Who may change what on it is decided on the server
// (lib/member-bots/policy.ts, editRights); `view.rights` is that same answer,
// so this screen only shows a control the save would accept. The server still
// decides every save: a control shown here is a convenience, not the boundary.
//
// At the top is a live stage: the bot itself (components/member-bots/bot-character.tsx)
// saying hello in the tone picked, with "Surprise me" to shuffle its name,
// look and tone. Below it, the choices: a name, a character (one of six
// toppers), a color, a face, or the member's own picture
// (components/member-bots/picture-studio.tsx), then its tone, what it helps
// with and how much it may do on its own.
//
// Two modes:
//   setup  a short stepped flow, like a game: one choice per screen, progress
//          dots, and a little party at the end before it goes on to `next`.
//          For a bot's first set-up, by its member or by a parent for a child
//          or teen with no login of their own. Its last step saves every field
//          the viewer may set, with finishSetup, so the bot is recorded as set up.
//   edit   one form. Save sends only the fields that changed, so it never puts
//          back what someone else changed meanwhile; the save is also refused
//          outright if the bot changed since this screen loaded it
//          (expectedUpdatedAt), and the screen offers a reload.
// A picture saves on its own, the moment it is cropped, in both modes; so does
// taking it off, and so does pause.

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronLeft, ChevronRight, Lightbulb, Lock, PartyPopper, Pause, Play, ShieldCheck, Undo2, Wand2 } from 'lucide-react';
import { saveMemberBotAction, type MemberBotView } from '@/app/(app)/family/bot-actions';
import type { BotChanges } from '@/lib/member-bots/policy';
import {
  BOT_AVATARS, BOT_COLORS, BOT_NAME_MAX, BOT_SHAPES, BOT_TONES, MAX_FOCUS_AREAS, levelCeiling, levelsUpTo, minLevel,
  type BotAvatar, type BotColor, type BotFocusArea, type BotShape, type BotTone, type PermissionLevel,
} from '@/lib/member-bots/options';
import {
  BOT_COLOR_PALETTE, parseNameIdeas, pickNameIdea, surpriseLook, type StudioLook,
} from '@/lib/member-bots/studio';
import { BotCharacter } from '@/components/member-bots/bot-character';
import { PictureStudio } from '@/components/member-bots/picture-studio';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';
import { Input, Field, Select } from '@/components/ui/input';
import { useMediaQuery } from '@/lib/hooks/use-media-query';
import { cn } from '@/lib/utils/cn';
import { firstName } from '@/lib/utils/format';

type Mode = 'edit' | 'setup';
type Step = 'name' | 'look' | 'voice' | 'helps' | 'level';

/** What the form holds while it is being edited. */
type Draft = {
  displayName: string;
  avatar: BotAvatar;
  shape: BotShape;
  color: BotColor;
  tone: BotTone;
  focusAreas: BotFocusArea[];
  permissionLevel: PermissionLevel;
  paused: boolean;
  shareFreeBusy: boolean;
  /** The parent's limit as the select shows it: the role's cap stands for "no extra limit". */
  limit: PermissionLevel;
  memberCanEdit: boolean;
};

const TONE_ICONS: Record<BotTone, string> = { warm: '🤗', cheerful: '😄', calm: '😌', direct: '🎯', playful: '🤪' };
const FOCUS_ICONS: Record<BotFocusArea, string> = {
  calendar: '📅', reminders: '⏰', school: '🏫', homework: '✏️', chores: '🧹', activities: '⚽',
  meals: '🍽️', messages: '💬', shopping: '🛒', travel: '✈️', money: '💰', health: '🩺',
};
const LEVEL_ICONS: Record<PermissionLevel, string> = {
  observe: '👀', recommend: '💡', draft: '📝', execute_with_approval: '👍', preauthorized: '🚀',
};
/** Where the sparkles fly when "Surprise me" is pressed. */
const SPARKS = Array.from({ length: 8 }, (_, i) => {
  const angle = (i / 8) * Math.PI * 2;
  return { x: Math.round(Math.cos(angle) * 96), y: Math.round(Math.sin(angle) * 84) };
});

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
    shape: view.bot.shape,
    color: view.bot.color,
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
const lookOf = (d: Draft): StudioLook => ({ displayName: d.displayName, shape: d.shape, color: d.color, avatar: d.avatar, tone: d.tone });

/**
 * The changes to send. `all` (the setup's last step) sends every field the
 * viewer may set, so the bot is saved as the member saw it; otherwise only the
 * fields that differ from the bot as loaded. Pause and the picture are never
 * part of either: each saves on its own.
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
  if (rights.avatar) {
    if (all || draft.avatar !== bot.avatar) changes.avatar = draft.avatar;
    if (all || draft.shape !== bot.shape) changes.shape = draft.shape;
    if (all || draft.color !== bot.color) changes.color = draft.color;
  }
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
  const [removing, setRemoving] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [nameError, setNameError] = useState<string | null>(null);
  // "Surprise me": how many times it was pressed (replays the sparkle), what
  // to put back on Undo, and the line read out to a screen reader.
  const [bump, setBump] = useState(0);
  const [justSurprised, setJustSurprised] = useState(false);
  const [undoLook, setUndoLook] = useState<StudioLook | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [celebrating, setCelebrating] = useState<MemberBotView | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const movedStep = useRef(false);
  const finished = useRef(false);
  const wide = useMediaQuery('(min-width: 640px)');
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  const { rights, member, bot } = view;
  const name = firstName(member.displayName);
  const botName = cleanName(draft.displayName) || bot.displayName;
  const retired = !!bot.retiredAt;
  const lockedSelf = view.isSelf && !rights.personal;
  const nameIdeas = useMemo(() => parseNameIdeas(t('memberBots.studio.nameIdeas')), [t]);

  // A parent moving the limit sees the levels it leaves straight away; the
  // server works the ceiling out the same way (levelCeiling) when it saves.
  const levels: PermissionLevel[] = rights.parentControls
    ? levelsUpTo(levelCeiling(member.role, draft.limit))
    : view.levels;
  const limitOptions = useMemo(() => levelsUpTo(view.roleCap), [view.roleCap]);
  // A child's or teen's own screen says when a parent's limit hides levels.
  const cappedByParent = !rights.parentControls && view.levels.length < levelsUpTo(view.roleCap).length;

  const steps: Step[] = [];
  if (rights.personal) steps.push('name');
  if (rights.avatar) steps.push('look');
  if (rights.personal) steps.push('voice', 'helps');
  if (rights.personal || rights.shareFreeBusy || rights.parentControls) steps.push('level');
  const step = steps[Math.min(stepIndex, steps.length - 1)];

  const pending = changesFrom(view, draft, false);
  const dirty = Object.keys(pending).length > 0;

  // Moving to another step puts the reader at its title (and scrolls it into view).
  useEffect(() => {
    if (!movedStep.current) return;
    movedStep.current = false;
    stepHeadingRef.current?.focus();
  }, [stepIndex]);

  // The party lasts a moment, then the setup goes on to wherever it leads.
  useEffect(() => {
    if (!celebrating || !onDone) return;
    const timer = window.setTimeout(() => {
      if (finished.current) return;
      finished.current = true;
      onDone(celebrating);
    }, reducedMotion ? 1800 : 3200);
    return () => window.clearTimeout(timer);
  }, [celebrating, onDone, reducedMotion]);

  /** Go on from the party now. Once only, whether pressed or timed. */
  function finish(saved: MemberBotView) {
    if (finished.current) return;
    finished.current = true;
    onDone?.(saved);
  }

  function goToStep(index: number) {
    movedStep.current = true;
    setStepIndex(Math.max(0, Math.min(steps.length - 1, index)));
  }

  function update(patch: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...patch }));
    setJustSurprised(false);
    setUndoLook(null);
  }

  function surprise() {
    const before = lookOf(draft);
    const next = surpriseLook(before, { look: rights.avatar, personal: rights.personal, nameIdeas });
    setDraft((d) => ({ ...d, ...next }));
    setUndoLook(before);
    setJustSurprised(true);
    setBump((b) => b + 1);
    if (nameError && cleanName(next.displayName)) setNameError(null);
    setAnnouncement(t('memberBots.studio.surpriseAnnounce', {
      botName: cleanName(next.displayName) || bot.displayName,
      shape: t(`memberBots.shape.${next.shape}`),
      color: t(`memberBots.color.${next.color}`),
    }));
  }

  function undoSurprise() {
    if (!undoLook) return;
    const back = undoLook;
    setDraft((d) => ({ ...d, ...back }));
    setUndoLook(null);
    setJustSurprised(false);
    setAnnouncement(t('memberBots.studio.undone'));
  }

  function suggestName() {
    const idea = pickNameIdea(nameIdeas, draft.displayName);
    if (!idea) return;
    update({ displayName: idea });
    setNameError(null);
    setAnnouncement(t('memberBots.studio.newName', { botName: idea }));
  }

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
    setUndoLook(null);
    success(t('memberBots.saved'));
    onDone?.(saved);
  }

  async function finishSetup() {
    if (!checkName()) { goToStep(Math.max(0, steps.indexOf('name'))); return; }
    setSaving(true);
    const saved = await send({ ...changesFrom(view, draft, true), finishSetup: true });
    setSaving(false);
    if (!saved) return;
    setDraft(draftOf(saved));
    success(t('memberBots.setupDone', { botName: saved.bot.displayName }));
    setCelebrating(saved);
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

  async function removePicture(): Promise<boolean> {
    setRemoving(true);
    const saved = await send({ removeImage: true });
    setRemoving(false);
    if (!saved) return false;
    success(t('memberBots.studio.photo.removed'));
    return true;
  }

  // ── Pieces ────────────────────────────────────────────────────────────────

  const palette = BOT_COLOR_PALETTE[draft.color];
  const stageVars = { '--bc-tint': palette.tint, '--bc-accent': palette.accent, '--bc-deep': palette.deep } as CSSProperties;
  const characterLabel = view.imageUrl
    ? t('memberBots.studio.pictureLabel', { botName })
    : t('memberBots.studio.characterLabel', { botName, shape: t(`memberBots.shape.${draft.shape}`), color: t(`memberBots.color.${draft.color}`) });
  const canSurprise = !retired && (rights.avatar || rights.personal);

  // The stage keeps its own dark colors whatever the app's theme
  // (`dark keep-dark-palette`), so its white text always reads.
  const stage = (
    <div className="dark keep-dark-palette bc-stage rounded-3xl px-4 pb-5 pt-4 sm:px-6" style={stageVars}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="bc-stage-text text-xs font-bold uppercase tracking-wide">{t('memberBots.studio.livePreview')}</p>
        <div className="flex items-center gap-2">
          {bot.paused && !retired && <StatusPill tone="amber">{t('memberBots.status.paused')}</StatusPill>}
          {retired && <StatusPill tone="muted">{t('memberBots.status.retired')}</StatusPill>}
        </div>
      </div>
      <div className="relative mx-auto mt-2 grid place-items-center">
        {bump > 0 && (
          <span key={bump} className="pointer-events-none absolute inset-0" aria-hidden>
            {SPARKS.map((s, i) => (
              <span key={i} className="bc-spark left-1/2 top-1/2"
                style={{ '--bc-dx': `${s.x}px`, '--bc-dy': `${s.y}px`, animationDelay: `${i * 30}ms` } as CSSProperties}>✦</span>
            ))}
          </span>
        )}
        <BotCharacter shape={draft.shape} color={draft.color} face={draft.avatar} imageUrl={view.imageUrl}
          size={wide ? 176 : 136} framed={false} animate={!retired && !bot.paused}
          popKey={`${bump}:${draft.shape}:${draft.color}:${draft.avatar}`} popStyle={justSurprised ? 'spin' : 'pop'}
          label={characterLabel} />
      </div>
      {!retired && (
        <p key={draft.tone} className="bc-bubble mx-auto mt-4 max-w-xs px-4 py-2.5 text-center text-sm font-medium">
          {t(`memberBots.toneGreeting.${draft.tone}`, { botName, name })}
        </p>
      )}
      <p className="bc-stage-text mt-3 truncate text-center text-2xl font-bold sm:text-3xl"><bdi>{botName}</bdi></p>
      <p className="bc-stage-text mt-1 text-center text-xs">
        {t('memberBots.botFor', { name: member.displayName })} · {t('memberBots.reportsToChief')}
      </p>
      {canSurprise && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button type="button" onClick={surprise} disabled={saving}
            className="bc-stage-button inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 text-sm font-bold transition active:scale-95 disabled:cursor-not-allowed">
            <Wand2 className="h-4 w-4" aria-hidden /> {t('memberBots.studio.surpriseMe')}
          </button>
          {undoLook && (
            <button type="button" onClick={undoSurprise}
              className="bc-stage-ghost inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-sm font-semibold transition active:scale-95">
              <Undo2 className="h-4 w-4" aria-hidden /> {t('memberBots.studio.undo')}
            </button>
          )}
        </div>
      )}
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>
    </div>
  );

  const lockedNote = lockedSelf && (
    <p className="flex items-start gap-2 rounded-xl border border-border bg-surface/40 p-3 text-sm text-muted">
      <Lock className="mt-0.5 h-4 w-4 shrink-0" /> {t('memberBots.lockedNote')}
    </p>
  );

  const nameSection = rights.personal && (
    <div className="space-y-2">
      <Field label={t('memberBots.section.name')} hint={t('memberBots.nameHint', { max: BOT_NAME_MAX })} error={nameError ?? undefined} required>
        {(id) => (
          <Input id={id} value={draft.displayName} maxLength={BOT_NAME_MAX} autoComplete="off"
            onChange={(e) => { update({ displayName: e.target.value }); if (nameError) setNameError(null); }}
            placeholder={t('memberBots.namePlaceholder')} />
        )}
      </Field>
      {nameIdeas.length > 0 && (
        <Button type="button" variant="ghost" size="sm" onClick={suggestName}>
          <Lightbulb className="h-4 w-4" aria-hidden /> {t('memberBots.studio.nameIdea')}
        </Button>
      )}
    </div>
  );

  const lookSection = rights.avatar && (
    <div className="space-y-5">
      <PictureStudio view={view} background={palette.tint} disabled={saving || pausing} removing={removing}
        onUploaded={(next) => setView(next)} onRemove={removePicture} />
      {view.imageUrl && <p className="text-xs text-muted">{t('memberBots.studio.pictureShowsInstead')}</p>}
      <TileGroup label={t('memberBots.studio.section.shape')} value={draft.shape} options={BOT_SHAPES}
        columns="grid-cols-3 sm:grid-cols-6" onChange={(shape) => update({ shape })}
        render={(shape) => ({
          text: t(`memberBots.shape.${shape}`),
          visual: <BotCharacter shape={shape} color={draft.color} size={56} />,
        })} />
      <TileGroup label={t('memberBots.studio.section.color')} value={draft.color} options={BOT_COLORS}
        columns="grid-cols-4 sm:grid-cols-8" onChange={(color) => update({ color })}
        render={(color) => {
          const p = BOT_COLOR_PALETTE[color];
          return {
            text: t(`memberBots.color.${color}`),
            visual: <span className="bc-swatch block h-9 w-9 rounded-full" aria-hidden
              style={{ '--bc-tint': p.tint, '--bc-accent': p.accent, '--bc-deep': p.deep } as CSSProperties} />,
          };
        }} />
      <TileGroup label={t('memberBots.section.face')} value={draft.avatar} options={BOT_AVATARS}
        columns="grid-cols-4 sm:grid-cols-6 lg:grid-cols-12" onChange={(avatar) => update({ avatar })}
        render={(avatar) => ({
          text: t('memberBots.faceOption', { avatar }),
          hideText: true,
          visual: <span className="text-3xl leading-none" aria-hidden>{avatar}</span>,
        })} />
    </div>
  );

  const toneSection = rights.personal && (
    <CardGroup label={t('memberBots.section.tone')} value={draft.tone} options={BOT_TONES}
      columns="grid-cols-1 sm:grid-cols-2" onChange={(tone) => update({ tone })}
      render={(tone) => ({ icon: TONE_ICONS[tone], title: t(`memberBots.tone.${tone}`), description: t(`memberBots.toneHint.${tone}`) })} />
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
              className={cn('inline-flex min-h-[44px] items-center gap-1.5 rounded-full border-2 px-3.5 py-1.5 text-sm font-medium transition active:scale-95 focus-ring disabled:cursor-not-allowed disabled:opacity-40',
                on ? 'border-brand bg-brand/15 text-brand-text' : 'border-border bg-surface/20 text-fg hover:bg-elevated')}>
              <span aria-hidden>{FOCUS_ICONS[area]}</span> {t(`memberBots.focus.${area}`)}
              {on && <Check className="h-3.5 w-3.5" aria-hidden />}
            </button>
          );
        })}
      </div>
    </Group>
  );

  const levelSection = (
    rights.personal ? (
      <CardGroup label={t('memberBots.section.level')} hint={cappedByParent ? t('memberBots.levelCappedByParent') : undefined}
        value={draft.permissionLevel} options={levels} columns="grid-cols-1" onChange={(level) => update({ permissionLevel: level })}
        render={(level) => ({ icon: LEVEL_ICONS[level], title: t(`memberBots.level.${level}`), description: t(`memberBots.levelHint.${level}`) })} />
    ) : (
      // Shown, not offered: the level is a parent's choice on a locked bot,
      // and another adult's own choice on theirs.
      <Group label={t('memberBots.section.level')} hint={cappedByParent ? t('memberBots.levelCappedByParent') : undefined}>
        <div className="flex items-start gap-3 rounded-2xl border border-border bg-surface/20 p-3">
          <span className="text-2xl leading-none" aria-hidden>{LEVEL_ICONS[bot.permissionLevel]}</span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold">{t(`memberBots.level.${bot.permissionLevel}`)}</span>
            <span className="mt-0.5 block text-xs text-muted">{t(`memberBots.levelHint.${bot.permissionLevel}`)}</span>
          </span>
        </div>
      </Group>
    )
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
        {stage}
        <p className="text-sm text-muted">{t('memberBots.retiredNote', { name })}</p>
      </div>
    );
  }

  if (celebrating) {
    const done = celebrating.bot;
    const donePalette = BOT_COLOR_PALETTE[done.color];
    return (
      <div className="space-y-5 text-center">
        {!reducedMotion && <Confetti />}
        <div className="dark keep-dark-palette bc-stage rounded-3xl px-4 py-8"
          style={{ '--bc-tint': donePalette.tint, '--bc-accent': donePalette.accent, '--bc-deep': donePalette.deep } as CSSProperties}>
          <div className="grid place-items-center">
            <BotCharacter shape={done.shape} color={done.color} face={done.avatar} imageUrl={celebrating.imageUrl}
              size={wide ? 200 : 160} framed={false} animate popKey="party" popStyle="spin"
              label={celebrating.imageUrl
                ? t('memberBots.studio.pictureLabel', { botName: done.displayName })
                : t('memberBots.studio.characterLabel', { botName: done.displayName, shape: t(`memberBots.shape.${done.shape}`), color: t(`memberBots.color.${done.color}`) })} />
          </div>
          <p className="bc-bubble mx-auto mt-5 max-w-xs px-4 py-2.5 text-sm font-medium">
            {t(`memberBots.toneGreeting.${done.tone}`, { botName: done.displayName, name })}
          </p>
        </div>
        <div className="space-y-2">
          <h2 className="flex items-center justify-center gap-2 text-2xl font-bold">
            <PartyPopper className="h-6 w-6 text-brand-text" aria-hidden />
            <span>{t('memberBots.studio.celebrateTitle', { botName: done.displayName })}</span>
          </h2>
          <p className="text-sm text-muted">{t('memberBots.studio.celebrateBody')}</p>
        </div>
        {onDone && (
          <Button type="button" size="lg" onClick={() => finish(celebrating)}>
            {t('memberBots.studio.letsGo')} <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        )}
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
          {stage}
          <p className="text-sm text-muted">{t('memberBots.theySetUpTheirOwn', { name })}</p>
          <div className="flex justify-end">
            <Button type="button" onClick={() => onDone?.(view)}>{t('memberBots.continue')} <ChevronRight className="h-4 w-4" aria-hidden /></Button>
          </div>
        </div>
      );
    }
    const last = stepIndex >= steps.length - 1;
    const hint = step === 'helps' ? null : t(`memberBots.studio.stepHint.${step}`);
    return (
      <form className="space-y-5" onSubmit={(e) => {
        e.preventDefault();
        if (last) void finishSetup();
        else if (step !== 'name' || checkName()) goToStep(stepIndex + 1);
      }}>
        {stage}
        <div className="space-y-3">
          <ol className="flex items-center gap-1.5" aria-label={t('memberBots.stepOf', { n: stepIndex + 1, total: steps.length })}>
            {steps.map((s, i) => {
              const done = i < stepIndex;
              const current = i === stepIndex;
              const title = t(`memberBots.studio.step.${s}`);
              const dot = (
                <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 text-sm font-bold transition',
                  done ? 'border-brand bg-brand text-brand-fg'
                    : current ? 'scale-110 border-brand bg-brand/15 text-brand-text'
                      : 'border-border bg-surface/20 text-muted')} aria-hidden>
                  {done ? <Check className="h-4 w-4" /> : i + 1}
                </span>
              );
              return (
                <li key={s} className={cn('flex items-center gap-1.5', i < steps.length - 1 && 'flex-1')} aria-current={current ? 'step' : undefined}>
                  {done ? (
                    <button type="button" onClick={() => goToStep(i)} disabled={saving} className="rounded-full focus-ring"
                      aria-label={t('memberBots.studio.backToStep', { title })}>{dot}</button>
                  ) : (
                    <>{dot}<span className="sr-only">{title}</span></>
                  )}
                  {i < steps.length - 1 && <span className={cn('h-1 flex-1 rounded-full transition', done ? 'bg-brand' : 'bg-elevated')} aria-hidden />}
                </li>
              );
            })}
          </ol>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('memberBots.stepOf', { n: stepIndex + 1, total: steps.length })}</p>
            <h2 ref={stepHeadingRef} tabIndex={-1} className="mt-1 text-xl font-bold">{t(`memberBots.studio.step.${step}`)}</h2>
            {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
          </div>
        </div>
        {step === 'name' && <div className="space-y-5">{nameSection}</div>}
        {step === 'look' && <div className="space-y-5">{stepIndex === 0 && lockedNote}{lookSection}</div>}
        {step === 'voice' && <div className="space-y-5">{toneSection}</div>}
        {step === 'helps' && <div className="space-y-5">{focusSection}</div>}
        {step === 'level' && <div className="space-y-5">{stepIndex === 0 && lockedNote}{levelSection}{parentSection}{shareSection}</div>}
        <div className="flex items-center justify-between gap-2">
          {stepIndex > 0
            ? <Button type="button" variant="secondary" onClick={() => goToStep(stepIndex - 1)} disabled={saving}><ChevronLeft className="h-4 w-4" aria-hidden /> {t('memberBots.back')}</Button>
            : <span />}
          {last
            ? <Button type="submit" size="lg" loading={saving} disabled={saving}><PartyPopper className="h-4 w-4" aria-hidden /> {t('memberBots.studio.finishCta')}</Button>
            : <Button type="submit">{t('memberBots.next')} <ChevronRight className="h-4 w-4" aria-hidden /></Button>}
        </div>
      </form>
    );
  }

  const editable = rights.personal || rights.avatar || rights.shareFreeBusy || rights.parentControls;
  return (
    <div className="space-y-5">
      {stage}
      {pauseSection}
      {!editable && <p className="text-sm text-muted">{t('memberBots.theirsToChange', { name })}</p>}
      {editable && (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void saveForm(); }}>
          {lockedNote}
          {(nameSection || lookSection) && (
            <Panel title={nameSection ? t('memberBots.studio.panel.look') : t('memberBots.studio.panel.lookOnly')}>{nameSection}{lookSection}</Panel>
          )}
          {(toneSection || focusSection) && (
            <Panel title={t('memberBots.studio.panel.personality')}>{toneSection}{focusSection}</Panel>
          )}
          <Panel title={t('memberBots.studio.panel.powers')}>{levelSection}{shareSection}</Panel>
          {parentSection}
          <div className="flex items-center justify-end gap-3">
            {dirty && <p className="text-xs text-muted" role="status">{t('memberBots.studio.unsaved')}</p>}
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

/** A titled card holding a few of the form's groups. */
function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section className="space-y-5 rounded-2xl border border-border bg-surface/40 p-4 sm:p-5" aria-labelledby={id}>
      <h3 id={id} className="text-base font-bold">{title}</h3>
      {children}
    </section>
  );
}

/** A labelled group of controls. A fieldset, so the label is announced with each choice. */
function Group({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  const hintId = useId();
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={hint ? hintId : undefined}>
      <legend className="text-sm font-medium text-fg">{label}</legend>
      {hint && <p id={hintId} className="text-xs text-muted">{hint}</p>}
      {children}
    </fieldset>
  );
}

const TILE = cn(
  'flex h-full flex-col items-center justify-center gap-1.5 rounded-2xl border-2 p-2 text-center transition',
  'border-border bg-surface/20 hover:bg-elevated active:scale-95',
  'peer-checked:border-brand peer-checked:bg-brand/15',
  'peer-focus-visible:ring-2 peer-focus-visible:ring-brand peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-bg',
);

/**
 * A grid of tiles to pick one from: native radio buttons under the hood, so
 * the group is one tab stop, the arrow keys move between choices, and a screen
 * reader hears "radio button, 3 of 8, checked".
 */
function TileGroup<T extends string>({ label, hint, value, options, columns, onChange, render }: {
  label: string; hint?: string; value: T; options: readonly T[]; columns: string;
  onChange: (next: T) => void;
  render: (option: T) => { visual: React.ReactNode; text: string; hideText?: boolean };
}) {
  const name = useId();
  return (
    <Group label={label} hint={hint}>
      <div className={cn('grid gap-2', columns)}>
        {options.map((option) => {
          const { visual, text, hideText } = render(option);
          return (
            <label key={option} className="relative block min-w-0 cursor-pointer">
              <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} className="peer sr-only" />
              <span className={cn(TILE, hideText ? 'aspect-square' : 'py-3')}>
                {visual}
                <span className={hideText ? 'sr-only' : 'block w-full truncate text-xs font-semibold'}>{text}</span>
              </span>
              <span className="absolute right-1 top-1 hidden h-5 w-5 place-items-center rounded-full bg-brand text-brand-fg peer-checked:grid" aria-hidden>
                <Check className="h-3 w-3" />
              </span>
            </label>
          );
        })}
      </div>
    </Group>
  );
}

/** Like TileGroup, as wider cards with a line of explanation each. */
function CardGroup<T extends string>({ label, hint, value, options, columns, onChange, render }: {
  label: string; hint?: string; value: T; options: readonly T[]; columns: string;
  onChange: (next: T) => void;
  render: (option: T) => { icon: string; title: string; description: string };
}) {
  const name = useId();
  return (
    <Group label={label} hint={hint}>
      <div className={cn('grid gap-2', columns)}>
        {options.map((option) => {
          const { icon, title, description } = render(option);
          return (
            <label key={option} className="relative block min-w-0 cursor-pointer">
              <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} className="peer sr-only" />
              <span className={cn(
                'flex h-full items-start gap-3 rounded-2xl border-2 p-3 text-left transition',
                'border-border bg-surface/20 hover:bg-elevated active:scale-[0.98]',
                'peer-checked:border-brand peer-checked:bg-brand/10',
                'peer-focus-visible:ring-2 peer-focus-visible:ring-brand peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-bg',
              )}>
                <span className="text-2xl leading-none" aria-hidden>{icon}</span>
                <span className="min-w-0 pr-6">
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="mt-0.5 block text-xs text-muted">{description}</span>
                </span>
              </span>
              <span className="absolute right-2.5 top-2.5 hidden h-5 w-5 place-items-center rounded-full bg-brand text-brand-fg peer-checked:grid" aria-hidden>
                <Check className="h-3 w-3" />
              </span>
            </label>
          );
        })}
      </div>
    </Group>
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

/** Paper confetti for the end of the setup. CSS only; hidden under reduced motion (app/globals.css). */
function Confetti() {
  const pieces = useMemo(() => {
    const colors = BOT_COLORS.flatMap((c) => [BOT_COLOR_PALETTE[c].accent, BOT_COLOR_PALETTE[c].tint]);
    return Array.from({ length: 42 }, (_, i) => ({
      left: `${Math.round(Math.random() * 100)}%`,
      color: colors[i % colors.length],
      delay: `${Math.round(Math.random() * 700)}ms`,
      time: `${(2 + Math.random() * 1.4).toFixed(2)}s`,
      drift: `${Math.round((Math.random() - 0.5) * 160)}px`,
      turn: `${Math.round(360 + Math.random() * 720)}deg`,
      round: i % 3 === 0,
    }));
  }, []);
  return (
    <div className="bc-confetti" aria-hidden>
      {pieces.map((p, i) => (
        <span key={i} className="bc-confetti-piece"
          style={{
            left: p.left, background: p.color, borderRadius: p.round ? '50%' : undefined,
            '--bc-delay': p.delay, '--bc-time': p.time, '--bc-drift': p.drift, '--bc-turn': p.turn,
          } as CSSProperties} />
      ))}
    </div>
  );
}
