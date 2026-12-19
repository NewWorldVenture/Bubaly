// Who may change what on a member's bot, decided in one place.
//
// Every write to public.family_os_member_bots is the server's (service role,
// after this file says yes), so this is the boundary for edits. The database
// adds its own floor: a CHECK for every choice and a trigger that refuses a
// level above the role's cap or a parent's limit
// (20261218174500_every_member_gets_a_personal_bot.sql).
//
//   the member      their own bot: name, face, tone, what it helps with, its
//                   level up to their ceiling, and their consent to share busy
//                   time. An adult may also pause their own bot. A child or
//                   teen whose parent has locked their bot may change only its
//                   face.
//   a parent        every bot in the family may be paused or resumed. A child's
//                   or teen's bot is fully the parent's to set up and adjust,
//                   including the limit on its level, the lock, and busy-time
//                   sharing. Another adult's bot is theirs: a parent may pause
//                   it, not rename or re-tune it.
//   anyone else     nothing.

import type { MemberRole } from '@/lib/constants/roles';
import {
  BOT_AVATARS, BOT_COLORS, BOT_NAME_MAX, BOT_SHAPES, BOT_TONES, MAX_FOCUS_AREAS, focusAreasFor, isPermissionLevel,
  isSupervised, levelCeiling, levelRank, minLevel, type BotAvatar, type BotColor, type BotFocusArea, type BotShape,
  type BotTone, type PermissionLevel,
} from './options';

export type MemberBotRecord = {
  id: string;
  familyId: string;
  memberId: string;
  displayName: string;
  avatar: BotAvatar;
  shape: BotShape;
  color: BotColor;
  /** Storage path of a picture the member uploaded (bucket member-bot-avatars), or null. */
  imagePath: string | null;
  tone: BotTone;
  focusAreas: BotFocusArea[];
  permissionLevel: PermissionLevel;
  /** A parent's limit on a child's or teen's level. Null: the role's cap. */
  parentLimit: PermissionLevel | null;
  /** False: a parent has locked a child's or teen's bot; the member may change only its face. */
  memberCanEdit: boolean;
  paused: boolean;
  shareFreeBusy: boolean;
  /** When anyone first set the bot up. */
  personalizedAt: string | null;
  /** When the member themselves finished setting it up. Null: they are still asked to. */
  memberSetupAt: string | null;
  /** Set when the member left the family: the bot is paused, its addresses given up. */
  retiredAt: string | null;
  updatedAt: string | null;
};

export type BotChanges = {
  displayName?: string;
  avatar?: string;
  shape?: string;
  color?: string;
  /** Take the uploaded picture off; the character shows again. Uploading is its own action. */
  removeImage?: boolean;
  tone?: string;
  focusAreas?: string[];
  permissionLevel?: string;
  paused?: boolean;
  shareFreeBusy?: boolean;
  parentLimit?: string | null;
  memberCanEdit?: boolean;
  /** The setup step's last screen: records that the bot was set up (and by the member, when it is theirs). */
  finishSetup?: boolean;
};

export type Actor = { memberId: string; role: MemberRole };
export type Target = { memberId: string; role: MemberRole; isActive: boolean };

/** The columns a decision writes, by their database names. */
export type BotPatch = Partial<{
  display_name: string;
  avatar: BotAvatar;
  shape: BotShape;
  color: BotColor;
  image_path: string | null;
  tone: BotTone;
  focus_areas: BotFocusArea[];
  permission_level: PermissionLevel;
  paused: boolean;
  share_free_busy: boolean;
  permission_ceiling: PermissionLevel | null;
  member_can_edit: boolean;
  personalized_at: string;
  member_setup_at: string;
}>;

export type EditRefusal =
  | 'not_allowed' | 'retired' | 'locked' | 'bad_name' | 'bad_avatar' | 'bad_look' | 'bad_tone'
  | 'bad_focus' | 'too_many_focus' | 'bad_level' | 'above_ceiling';

export type EditDecision = { ok: true; patch: BotPatch } | { ok: false; reason: EditRefusal };

/** What this actor may touch on this target's bot. */
export function editRights(actor: Actor, target: Target, bot: Pick<MemberBotRecord, 'memberCanEdit'>) {
  const self = actor.memberId === target.memberId;
  const parent = actor.role === 'parent';
  const supervised = isSupervised(target.role);
  const parentOfSupervised = parent && supervised && !self;
  const personal = (self && (!supervised || bot.memberCanEdit)) || parentOfSupervised;
  return {
    /** Name, tone, focus areas, level. */
    personal,
    avatar: self || parentOfSupervised,
    pause: parent || (self && !supervised),
    shareFreeBusy: self || parentOfSupervised,
    parentControls: parentOfSupervised,
    any: self || parent,
  };
}

// Letters, digits, spaces and the few marks a name uses. No control or
// direction-override characters, which could make a name read as another.
const NAME = /^[\p{L}\p{N}\p{M} '’.\-&]+$/u;

export function cleanBotName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!name || name.length > BOT_NAME_MAX || !NAME.test(name)) return null;
  return name;
}

export function cleanFocusAreas(raw: unknown, role: MemberRole): BotFocusArea[] | 'bad_focus' | 'too_many_focus' {
  if (!Array.isArray(raw)) return 'bad_focus';
  const allowed = focusAreasFor(role) as readonly string[];
  const out: BotFocusArea[] = [];
  for (const area of raw) {
    if (typeof area !== 'string' || !allowed.includes(area)) return 'bad_focus';
    if (!out.includes(area as BotFocusArea)) out.push(area as BotFocusArea);
  }
  return out.length > MAX_FOCUS_AREAS ? 'too_many_focus' : out;
}

/**
 * Decide one edit. Returns only the columns that change, or why nothing may.
 * `now` is passed in so the decision is a pure function of its inputs.
 */
export function decideBotEdit(actor: Actor, target: Target, bot: MemberBotRecord, changes: BotChanges, now: Date): EditDecision {
  if (!target.isActive || bot.retiredAt) return { ok: false, reason: 'retired' };
  const rights = editRights(actor, target, bot);
  if (!rights.any) return { ok: false, reason: 'not_allowed' };
  const self = actor.memberId === target.memberId;
  const patch: BotPatch = {};
  const has = (key: keyof BotChanges) => Object.hasOwn(changes, key) && changes[key] !== undefined;
  const personalKeys: (keyof BotChanges)[] = ['displayName', 'tone', 'focusAreas', 'permissionLevel'];

  if (personalKeys.some(has) && !rights.personal) {
    // A locked child's bot reads as locked to the child; anything else is simply not theirs.
    return { ok: false, reason: self && isSupervised(target.role) ? 'locked' : 'not_allowed' };
  }
  // The look (face, character, color, picture) goes with the face: a locked
  // child keeps choosing how their bot looks.
  if ((has('avatar') || has('shape') || has('color') || changes.removeImage === true) && !rights.avatar) {
    return { ok: false, reason: 'not_allowed' };
  }
  if (has('paused') && !rights.pause) return { ok: false, reason: 'not_allowed' };
  if (has('shareFreeBusy') && !rights.shareFreeBusy) return { ok: false, reason: 'not_allowed' };
  if ((has('parentLimit') || has('memberCanEdit')) && !rights.parentControls) return { ok: false, reason: 'not_allowed' };

  if (has('displayName')) {
    const name = cleanBotName(changes.displayName);
    if (!name) return { ok: false, reason: 'bad_name' };
    if (name !== bot.displayName) patch.display_name = name;
  }
  if (has('avatar')) {
    if (!(BOT_AVATARS as readonly string[]).includes(String(changes.avatar))) return { ok: false, reason: 'bad_avatar' };
    if (changes.avatar !== bot.avatar) patch.avatar = changes.avatar as BotAvatar;
  }
  if (has('shape')) {
    if (!(BOT_SHAPES as readonly string[]).includes(String(changes.shape))) return { ok: false, reason: 'bad_look' };
    if (changes.shape !== bot.shape) patch.shape = changes.shape as BotShape;
  }
  if (has('color')) {
    if (!(BOT_COLORS as readonly string[]).includes(String(changes.color))) return { ok: false, reason: 'bad_look' };
    if (changes.color !== bot.color) patch.color = changes.color as BotColor;
  }
  if (changes.removeImage === true && bot.imagePath) patch.image_path = null;
  if (has('tone')) {
    if (!(BOT_TONES as readonly string[]).includes(String(changes.tone))) return { ok: false, reason: 'bad_tone' };
    if (changes.tone !== bot.tone) patch.tone = changes.tone as BotTone;
  }
  if (has('focusAreas')) {
    const areas = cleanFocusAreas(changes.focusAreas, target.role);
    if (typeof areas === 'string') return { ok: false, reason: areas };
    if (areas.join(',') !== bot.focusAreas.join(',')) patch.focus_areas = areas;
  }

  // The parent's limit first, because the level is checked against it.
  let limit = bot.parentLimit;
  if (Object.hasOwn(changes, 'parentLimit') && changes.parentLimit !== undefined) {
    const next = changes.parentLimit;
    if (next !== null && !isPermissionLevel(next)) return { ok: false, reason: 'bad_level' };
    if (next !== bot.parentLimit) patch.permission_ceiling = next;
    limit = next;
  }
  if (has('memberCanEdit') && changes.memberCanEdit !== bot.memberCanEdit) patch.member_can_edit = changes.memberCanEdit === true;

  const ceiling = levelCeiling(target.role, limit);
  if (has('permissionLevel')) {
    if (!isPermissionLevel(changes.permissionLevel)) return { ok: false, reason: 'bad_level' };
    if (levelRank(changes.permissionLevel) > levelRank(ceiling)) return { ok: false, reason: 'above_ceiling' };
    if (changes.permissionLevel !== bot.permissionLevel) patch.permission_level = changes.permissionLevel;
  } else if (levelRank(bot.permissionLevel) > levelRank(ceiling)) {
    // A parent lowered the limit below where the bot is: it comes down with it.
    patch.permission_level = minLevel(bot.permissionLevel, ceiling);
  }

  if (has('paused') && changes.paused !== bot.paused) patch.paused = changes.paused === true;
  if (has('shareFreeBusy') && changes.shareFreeBusy !== bot.shareFreeBusy) patch.share_free_busy = changes.shareFreeBusy === true;

  if (changes.finishSetup === true) {
    const stamp = now.toISOString();
    if (!bot.personalizedAt) patch.personalized_at = stamp;
    if (self && !bot.memberSetupAt) patch.member_setup_at = stamp;
  }
  return { ok: true, patch };
}

/** True while the signed-in member still has their own bot setup step to do. */
export function needsOwnSetup(bot: Pick<MemberBotRecord, 'memberSetupAt' | 'retiredAt'> | null): boolean {
  return !!bot && !bot.retiredAt && !bot.memberSetupAt;
}
