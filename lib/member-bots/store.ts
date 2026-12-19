// Reads and writes of members' bots (public.family_os_member_bots).
//
// The client handed in is the SERVICE client: members only read this table
// (20261218150000), and lib/member-bots/policy.ts has already said yes to the
// edit. Every query still names the family, and every row read is checked
// against it, so a guessed id from another household is never returned.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { MemberRole } from '@/lib/constants/roles';
import { ROLE_ORDER } from '@/lib/constants/roles';
import { settleAll } from '@/lib/supabase/settle';
import {
  BOT_AVATARS, BOT_COLORS, BOT_FOCUS_AREAS, BOT_SHAPES, BOT_TONES, ROLE_LEVEL_DEFAULT, defaultBotName, isPermissionLevel,
  type BotAvatar, type BotColor, type BotFocusArea, type BotShape, type BotTone,
} from './options';
import { BOT_IMAGE_BUCKET, isBotImagePath } from './image';
import type { BotPatch, MemberBotRecord } from './policy';

type Db = SupabaseClient;
type Row = Record<string, unknown>;

export const BOT_COLUMNS = [
  'id', 'family_id', 'member_id', 'display_name', 'avatar', 'shape', 'color', 'image_path', 'tone', 'focus_areas', 'permission_level',
  'permission_ceiling', 'member_can_edit', 'paused', 'share_free_busy', 'personalized_at', 'member_setup_at',
  'retired_at', 'updated_at',
].join(', ');

export class MemberBotStoreError extends Error {
  constructor(what: string) { super(`Member bots could not ${what}.`); }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

export function toRecord(row: Row): MemberBotRecord {
  const avatar = str(row.avatar);
  const tone = str(row.tone);
  const level = row.permission_level;
  const ceiling = row.permission_ceiling;
  return {
    id: str(row.id),
    familyId: str(row.family_id),
    memberId: str(row.member_id),
    displayName: str(row.display_name),
    avatar: ((BOT_AVATARS as readonly string[]).includes(avatar) ? avatar : '🤖') as BotAvatar,
    shape: ((BOT_SHAPES as readonly string[]).includes(str(row.shape)) ? str(row.shape) : 'bot') as BotShape,
    color: ((BOT_COLORS as readonly string[]).includes(str(row.color)) ? str(row.color) : 'violet') as BotColor,
    imagePath: isBotImagePath(row.image_path, str(row.family_id), str(row.member_id)) ? String(row.image_path) : null,
    tone: ((BOT_TONES as readonly string[]).includes(tone) ? tone : 'warm') as BotTone,
    focusAreas: (Array.isArray(row.focus_areas) ? row.focus_areas : [])
      .filter((a): a is BotFocusArea => typeof a === 'string' && (BOT_FOCUS_AREAS as readonly string[]).includes(a)),
    permissionLevel: isPermissionLevel(level) ? level : 'observe',
    parentLimit: isPermissionLevel(ceiling) ? ceiling : null,
    memberCanEdit: row.member_can_edit !== false,
    paused: row.paused === true,
    shareFreeBusy: row.share_free_busy === true,
    personalizedAt: strOrNull(row.personalized_at),
    memberSetupAt: strOrNull(row.member_setup_at),
    retiredAt: strOrNull(row.retired_at),
    updatedAt: strOrNull(row.updated_at),
  };
}

export type FamilyMemberSummary = {
  id: string; familyId: string; displayName: string; role: MemberRole; userId: string | null;
  color: string | null; isActive: boolean;
};

function toMember(row: Row): FamilyMemberSummary | null {
  const role = str(row.role);
  if (!(ROLE_ORDER as string[]).includes(role)) return null;
  return {
    id: str(row.id), familyId: str(row.family_id), displayName: str(row.display_name) || 'Someone',
    role: role as MemberRole, userId: strOrNull(row.user_id), color: strOrNull(row.color), isActive: row.is_active === true,
  };
}

/**
 * Every active member of the family with their bot. A member who has no bot
 * yet (the database's trigger warned instead of making one) gets it here, so
 * no member is ever listed without one.
 */
export async function listFamilyBots(db: Db, familyId: string): Promise<Array<{ member: FamilyMemberSummary; bot: MemberBotRecord }>> {
  // Settled, so a read that never completed is answered as the error below
  // rather than rejecting the pair.
  const [members, bots] = await settleAll([
    db.from('family_members').select('id, family_id, display_name, role, user_id, color, is_active')
      .eq('family_id', familyId).eq('is_active', true).order('created_at'),
    db.from('family_os_member_bots').select(BOT_COLUMNS).eq('family_id', familyId),
  ]);
  if (members.error) throw new MemberBotStoreError('read the family');
  if (bots.error) throw new MemberBotStoreError('read the bots');
  const byMember = new Map<string, MemberBotRecord>();
  for (const row of (bots.data ?? []) as unknown as Row[]) {
    if (str(row.family_id) === familyId) byMember.set(str(row.member_id), toRecord(row));
  }
  const out: Array<{ member: FamilyMemberSummary; bot: MemberBotRecord }> = [];
  for (const row of (members.data ?? []) as Row[]) {
    const member = toMember(row);
    if (!member || member.familyId !== familyId) continue;
    const bot = byMember.get(member.id) ?? await ensureMemberBot(db, member);
    out.push({ member, bot });
  }
  return out;
}

/** The member's bot, made with their role's defaults if it does not exist yet. */
export async function ensureMemberBot(db: Db, member: Pick<FamilyMemberSummary, 'id' | 'familyId' | 'displayName' | 'role'>): Promise<MemberBotRecord> {
  const existing = await db.from('family_os_member_bots').select(BOT_COLUMNS)
    .eq('family_id', member.familyId).eq('member_id', member.id).maybeSingle();
  if (existing.error) throw new MemberBotStoreError('read the bot');
  if (existing.data) return toRecord(existing.data as unknown as Row);
  const made = await db.from('family_os_member_bots').upsert({
    family_id: member.familyId, member_id: member.id,
    display_name: defaultBotName(member.displayName), permission_level: ROLE_LEVEL_DEFAULT[member.role],
  }, { onConflict: 'member_id', ignoreDuplicates: true }).select(BOT_COLUMNS);
  if (made.error) throw new MemberBotStoreError('make the bot');
  const row = ((made.data ?? []) as unknown as Row[])[0];
  if (row) return toRecord(row);
  // Another request made it between the read and the write.
  const again = await db.from('family_os_member_bots').select(BOT_COLUMNS)
    .eq('family_id', member.familyId).eq('member_id', member.id).maybeSingle();
  if (again.error || !again.data) throw new MemberBotStoreError('make the bot');
  return toRecord(again.data as unknown as Row);
}

/** One member and their bot, or null when the member is not in this family. */
export async function readMemberBot(db: Db, familyId: string, memberId: string): Promise<{ member: FamilyMemberSummary; bot: MemberBotRecord } | null> {
  const member = await db.from('family_members').select('id, family_id, display_name, role, user_id, color, is_active')
    .eq('family_id', familyId).eq('id', memberId).maybeSingle();
  if (member.error) throw new MemberBotStoreError('read the member');
  const summary = member.data ? toMember(member.data as Row) : null;
  if (!summary || summary.familyId !== familyId) return null;
  if (!summary.isActive) {
    const bot = await db.from('family_os_member_bots').select(BOT_COLUMNS).eq('family_id', familyId).eq('member_id', memberId).maybeSingle();
    if (bot.error) throw new MemberBotStoreError('read the bot');
    return bot.data ? { member: summary, bot: toRecord(bot.data as unknown as Row) } : null;
  }
  return { member: summary, bot: await ensureMemberBot(db, summary) };
}

/**
 * Write a decided patch, only while the bot is the one the editor opened
 * (`expectedUpdatedAt`) and still not retired. 'changed' means nothing was
 * written because someone else got there first.
 */
export async function writeBotPatch(db: Db, bot: MemberBotRecord, patch: BotPatch, expectedUpdatedAt: string | null): Promise<MemberBotRecord | 'changed'> {
  if (Object.keys(patch).length === 0) return bot;
  let query = db.from('family_os_member_bots').update(patch)
    .eq('id', bot.id).eq('family_id', bot.familyId).is('retired_at', null);
  if (expectedUpdatedAt) query = query.eq('updated_at', expectedUpdatedAt);
  const { data, error } = await query.select(BOT_COLUMNS);
  if (error) throw new MemberBotStoreError('save the bot');
  const row = ((data ?? []) as unknown as Row[])[0];
  return row ? toRecord(row) : 'changed';
}

/**
 * Retire the bot of a member who left: paused, marked retired, no busy-time
 * sharing. The database does this itself when the member row goes inactive;
 * this is the same step from the app, so a removal never depends on the
 * trigger alone. Releasing the bot's addresses is the trigger's (it knows
 * whether member_bot_identities exists). Returns whether the bot is retired.
 */
export async function retireMemberBot(db: Db, familyId: string, memberId: string, now = new Date()): Promise<boolean> {
  const { data, error } = await db.from('family_os_member_bots').select('id, retired_at, image_path')
    .eq('family_id', familyId).eq('member_id', memberId).maybeSingle();
  if (error) return false;
  if (!data) return true; // no bot, nothing left acting for them
  const imagePath = (data as Row).image_path;
  if ((data as Row).retired_at) {
    await removeBotImage(db, familyId, memberId, imagePath);
    return true;
  }
  const done = await db.from('family_os_member_bots')
    .update({ paused: true, retired_at: now.toISOString(), share_free_busy: false, image_path: null })
    .eq('family_id', familyId).eq('member_id', memberId).select('id');
  const retired = !done.error && (done.data ?? []).length > 0;
  if (retired) await removeBotImage(db, familyId, memberId, imagePath);
  return retired;
}

/**
 * Delete a stored bot picture. Best effort, and always after the bot row has
 * stopped naming it: the bucket is private with no member policies, and a link
 * is only ever signed for the path a bot row names, so a picture left behind
 * opens for nobody. A failed delete never blocks the step that asked for it.
 * Paths that are not this member's are never touched.
 */
export async function removeBotImage(db: Db, familyId: string, memberId: string, path: unknown): Promise<void> {
  if (!isBotImagePath(path, familyId, memberId)) return;
  try {
    await db.storage.from(BOT_IMAGE_BUCKET).remove([String(path)]);
  } catch {
    // left for the family to see only; nothing else to do here
  }
}
