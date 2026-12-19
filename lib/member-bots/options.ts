// What a member's own bot can be set to, and the limits each role works within.
//
// Every member of a family, children included, has their own bot (a row in
// public.family_os_member_bots, made for them by the database the moment they
// join). The member names it, picks how it sounds and what it helps with.
// Its permission level says how far it may act on its own (spec §10). A
// child's or teen's bot works inside the limits a parent sets.
//
// This file is the single list of choices. The migration
// 20261218174500_every_member_gets_a_personal_bot.sql repeats the same lists
// in its CHECK constraints and role caps; tests/member-bots-options.test.ts
// keeps the two in step.

import { PERMISSION_LEVELS, type PermissionLevel } from '@/lib/family-os/types';
import type { MemberRole } from '@/lib/constants/roles';

export { PERMISSION_LEVELS, type PermissionLevel };

/** How the bot sounds when it talks to its member. */
export const BOT_TONES = ['warm', 'cheerful', 'calm', 'direct', 'playful'] as const;
export type BotTone = (typeof BOT_TONES)[number];

/** The bot's face. A fixed set, so nothing typed in can end up on screen. */
export const BOT_AVATARS = ['🤖', '🦊', '🐻', '🦉', '🐱', '🐶', '🦄', '🐼', '🚀', '🌟', '🌈', '🎨'] as const;
export type BotAvatar = (typeof BOT_AVATARS)[number];

/**
 * The bot's character: the same rounded robot for everyone, with one of these
 * on top and in one of these colors (components/member-bots/bot-character.tsx
 * draws them). A picture the member uploads takes the character's place.
 */
export const BOT_SHAPES = ['bot', 'spark', 'orbit', 'leaf', 'crown', 'headphones'] as const;
export type BotShape = (typeof BOT_SHAPES)[number];
export const BOT_COLORS = ['violet', 'teal', 'amber', 'blue', 'pink', 'green', 'coral', 'midnight'] as const;
export type BotColor = (typeof BOT_COLORS)[number];

/** What the bot helps its member with. */
export const BOT_FOCUS_AREAS = [
  'calendar', 'reminders', 'school', 'homework', 'chores', 'activities',
  'meals', 'messages', 'shopping', 'travel', 'money', 'health',
] as const;
export type BotFocusArea = (typeof BOT_FOCUS_AREAS)[number];

export const MAX_FOCUS_AREAS = 6;
export const BOT_NAME_MAX = 40;

/** Roles whose bot works inside a parent's limits. */
export const SUPERVISED_ROLES: readonly MemberRole[] = ['teen', 'child'];
export const isSupervised = (role: string | null | undefined): boolean =>
  role === 'teen' || role === 'child';

/** Areas a child's or teen's bot may help with. Money and health stay with the parents. */
const CHILD_AREAS: readonly BotFocusArea[] = ['calendar', 'reminders', 'school', 'homework', 'chores', 'activities', 'meals', 'messages'];
const TEEN_AREAS: readonly BotFocusArea[] = [...CHILD_AREAS, 'shopping', 'travel'];

export function focusAreasFor(role: MemberRole): readonly BotFocusArea[] {
  if (role === 'child') return CHILD_AREAS;
  if (role === 'teen') return TEEN_AREAS;
  return BOT_FOCUS_AREAS;
}

export const levelRank = (level: PermissionLevel): number => PERMISSION_LEVELS.indexOf(level);
export const isPermissionLevel = (value: unknown): value is PermissionLevel =>
  typeof value === 'string' && (PERMISSION_LEVELS as readonly string[]).includes(value);

/**
 * The highest level a role's bot can ever have, whatever a parent allows.
 * A child's bot can suggest, never act; a teen's can draft. Caregivers and
 * guests help with what they are given and stop at drafts too.
 */
export const ROLE_LEVEL_CAP: Record<MemberRole, PermissionLevel> = {
  parent: 'preauthorized',
  adult: 'preauthorized',
  teen: 'draft',
  child: 'recommend',
  caregiver: 'draft',
  guest: 'recommend',
};

/** Where a new member's bot starts. Children start at the lowest level. */
export const ROLE_LEVEL_DEFAULT: Record<MemberRole, PermissionLevel> = {
  parent: 'draft',
  adult: 'draft',
  teen: 'recommend',
  child: 'observe',
  caregiver: 'observe',
  guest: 'observe',
};

/** The lower of two levels. */
export function minLevel(a: PermissionLevel, b: PermissionLevel): PermissionLevel {
  return levelRank(a) <= levelRank(b) ? a : b;
}

/**
 * The highest level this member's bot may be set to right now: the role's cap,
 * lowered further by a parent's limit for a child or teen.
 */
export function levelCeiling(role: MemberRole, parentLimit: PermissionLevel | null): PermissionLevel {
  const cap = ROLE_LEVEL_CAP[role];
  return isSupervised(role) && parentLimit ? minLevel(cap, parentLimit) : cap;
}

export function levelsUpTo(ceiling: PermissionLevel): PermissionLevel[] {
  return PERMISSION_LEVELS.filter((level) => levelRank(level) <= levelRank(ceiling));
}

/** The name a new bot gets until its member picks one: "Leo's Bubaly". */
export function defaultBotName(memberName: string): string {
  const first = memberName.trim().split(/\s+/)[0] || 'My';
  return `${first}'s Bubaly`.slice(0, BOT_NAME_MAX);
}
