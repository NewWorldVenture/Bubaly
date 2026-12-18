'use server';

import { requireUserContext } from '@/lib/supabase/auth';
import { getTranslations } from '@/lib/i18n/server';
import { createServiceClient } from '@/lib/supabase/server';
import type { MemberRole } from '@/lib/constants/roles';
import { decideBotEdit, editRights, needsOwnSetup, type BotChanges, type EditRefusal, type MemberBotRecord } from '@/lib/member-bots/policy';
import { focusAreasFor, levelCeiling, levelsUpTo, type BotFocusArea, type PermissionLevel } from '@/lib/member-bots/options';
import { listFamilyBots, readMemberBot, writeBotPatch, type FamilyMemberSummary } from '@/lib/member-bots/store';
import { logAudit } from '@/lib/server/audit';

/** What one screen needs to show and edit one member's bot. */
export type MemberBotView = {
  member: Pick<FamilyMemberSummary, 'id' | 'displayName' | 'role' | 'color'> & { hasLogin: boolean };
  bot: MemberBotRecord;
  isSelf: boolean;
  rights: ReturnType<typeof editRights>;
  /** The levels this bot may be set to now, lowest first. */
  levels: PermissionLevel[];
  /** The areas this member's role may pick. */
  focusAreas: readonly BotFocusArea[];
  /** The highest level a parent may allow, for the parental controls. */
  roleCap: PermissionLevel;
};

function view(viewer: { memberId: string; role: MemberRole }, member: FamilyMemberSummary, bot: MemberBotRecord): MemberBotView {
  return {
    member: { id: member.id, displayName: member.displayName, role: member.role, color: member.color, hasLogin: !!member.userId },
    bot,
    isSelf: viewer.memberId === member.id,
    rights: editRights(viewer, { memberId: member.id, role: member.role, isActive: member.isActive }, bot),
    levels: levelsUpTo(levelCeiling(member.role, bot.parentLimit)),
    focusAreas: focusAreasFor(member.role),
    roleCap: levelCeiling(member.role, null),
  };
}

/**
 * The family's bots as the signed-in member may see them: a parent sees every
 * member's bot, anyone else sees their own.
 */
export async function listMemberBotsAction(): Promise<
  | { ok: true; viewerMemberId: string; viewerRole: MemberRole; bots: MemberBotView[] }
  | { ok: false; error: string }
> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  const viewer = { memberId: ctx.active.member.id, role: ctx.active.role };
  try {
    const all = await listFamilyBots(createServiceClient(), ctx.active.familyId);
    const visible = all.filter(({ member }) => viewer.role === 'parent' || member.id === viewer.memberId);
    return { ok: true, viewerMemberId: viewer.memberId, viewerRole: viewer.role, bots: visible.map(({ member, bot }) => view(viewer, member, bot)) };
  } catch (error) {
    console.error('[member-bots] list failed', error);
    return { ok: false, error: t('memberBots.couldNotLoad') };
  }
}

/** One member's bot, for its editor. Only the member and a parent may open it. */
export async function getMemberBotAction(memberId: string): Promise<{ ok: true; view: MemberBotView } | { ok: false; error: string }> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  const viewer = { memberId: ctx.active.member.id, role: ctx.active.role };
  if (typeof memberId !== 'string' || !memberId) return { ok: false, error: t('memberBots.notFound') };
  if (viewer.role !== 'parent' && memberId !== viewer.memberId) return { ok: false, error: t('memberBots.notFound') };
  try {
    const found = await readMemberBot(createServiceClient(), ctx.active.familyId, memberId);
    if (!found || !found.member.isActive) return { ok: false, error: t('memberBots.notFound') };
    return { ok: true, view: view(viewer, found.member, found.bot) };
  } catch (error) {
    console.error('[member-bots] read failed', error);
    return { ok: false, error: t('memberBots.couldNotLoad') };
  }
}

/** The signed-in member's own bot, and whether they still have its setup step to do. */
export async function getMyBotAction(): Promise<{ ok: true; view: MemberBotView; needsSetup: boolean } | { ok: false }> {
  const ctx = await requireUserContext();
  const viewer = { memberId: ctx.active.member.id, role: ctx.active.role };
  try {
    const found = await readMemberBot(createServiceClient(), ctx.active.familyId, viewer.memberId);
    if (!found || !found.member.isActive) return { ok: false };
    return { ok: true, view: view(viewer, found.member, found.bot), needsSetup: needsOwnSetup(found.bot) };
  } catch (error) {
    console.error('[member-bots] own read failed', error);
    return { ok: false };
  }
}

const REFUSAL_KEYS: Record<EditRefusal, string> = {
  not_allowed: 'errors.thatChangeWasNotSaved',
  retired: 'memberBots.botRetired',
  locked: 'memberBots.lockedByParent',
  bad_name: 'memberBots.badName',
  bad_avatar: 'errors.thatChangeWasNotSaved',
  bad_tone: 'errors.thatChangeWasNotSaved',
  bad_focus: 'memberBots.badFocus',
  too_many_focus: 'memberBots.tooManyFocus',
  bad_level: 'errors.thatChangeWasNotSaved',
  above_ceiling: 'memberBots.aboveCeiling',
};

/**
 * Save changes to one member's bot. Decided by lib/member-bots/policy.ts from
 * the signed-in member and the bot's member as they stand now; written only
 * while the bot is the one the editor opened.
 */
export async function saveMemberBotAction(input: {
  memberId: string; expectedUpdatedAt?: string | null; changes: BotChanges;
}): Promise<{ ok: true; view: MemberBotView } | { ok: false; error: string; reason?: EditRefusal | 'changed' }> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  const viewer = { memberId: ctx.active.member.id, role: ctx.active.role };
  const familyId = ctx.active.familyId;
  if (!input || typeof input.memberId !== 'string' || typeof input.changes !== 'object' || !input.changes) {
    return { ok: false, error: t('errors.thatChangeWasNotSaved') };
  }
  const service = createServiceClient();
  try {
    const found = await readMemberBot(service, familyId, input.memberId);
    if (!found) return { ok: false, error: t('memberBots.notFound') };
    const decision = decideBotEdit(viewer, { memberId: found.member.id, role: found.member.role, isActive: found.member.isActive }, found.bot, input.changes, new Date());
    if (!decision.ok) return { ok: false, error: t(REFUSAL_KEYS[decision.reason]), reason: decision.reason };
    const saved = await writeBotPatch(service, found.bot, decision.patch, input.expectedUpdatedAt ?? null);
    if (saved === 'changed') return { ok: false, error: t('memberBots.changedMeanwhile'), reason: 'changed' };
    const touched = Object.keys(decision.patch);
    if (touched.length > 0) {
      // A bot's level, pause and limits are permissions: the household's record
      // says who changed what, never the bot's chosen name or face as content.
      await logAudit(service, {
        familyId, actorId: ctx.user.id, action: 'update', resource: 'family_os_member_bots', resourceId: saved.id,
        metadata: { member_id: found.member.id, fields: touched, by_self: viewer.memberId === found.member.id },
      });
    }
    return { ok: true, view: view(viewer, found.member, saved) };
  } catch (error) {
    console.error('[member-bots] save failed', error);
    return { ok: false, error: t('errors.thatChangeWasNotSaved') };
  }
}
