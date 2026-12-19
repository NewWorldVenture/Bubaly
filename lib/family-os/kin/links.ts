// Linking two families.
//
//   A manager of family A creates an invite code (shown once, valid 7 days).
//   They pass it to the other family however they like: in person, by text.
//   A manager of family B enters it. That is B's yes, and A's yes was making
//   the code, so the link goes live with both sides' default terms.
//
// There is no directory of families and no search: a family can only be
// reached by someone it gave a code to. Either side can end the link at any
// time; `block` also refuses codes from that family later.

import { createHash, randomBytes } from 'node:crypto';
import type { Family, FamilyMember } from '../types';
import type { FamilyOsStore } from '../store';
import type { KinStore } from './store';
import { DEFAULT_KIN_SCOPES, KIN_SCOPES, type KinGrant, type KinLink, type KinScope } from './types';

export const LINK_CODE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_PENDING_CODES = 5;
export const MAX_LINKED_FAMILIES = 25;
const LABEL_MAX = 60;
// No 0/O, 1/I/L: a code read aloud or copied by hand should survive it.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export type KinDeps = {
  kin: KinStore;
  os: FamilyOsStore;
  now: () => Date;
  id: () => string;
};

export type Result<T> = ({ ok: true } & T) | { ok: false; reason: string };

export function isManager(member: FamilyMember | undefined): member is FamilyMember {
  return Boolean(member && (member.role === 'parent' || member.role === 'adult'));
}

export function managerIds(family: Family): string[] {
  return family.members.filter(isManager).map((m) => m.id);
}

/** "BUB-7KQ2-M9XA-T4PE": 12 symbols from 31, about 59 bits. */
export function mintLinkCode(): string {
  const bytes = randomBytes(12);
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return `BUB-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

/** Codes are compared case- and dash-insensitively, and only ever stored hashed. */
export function hashLinkCode(code: string): string {
  const normalized = code.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^BUB/, '');
  return createHash('sha256').update(`bubaly-kin-link:${normalized}`).digest('hex');
}

function cleanLabel(label: string): string | null {
  const value = String(label ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return value && value.length <= LABEL_MAX ? value : null;
}

export function otherSide(link: KinLink, familyId: string): string | null {
  if (link.inviterFamilyId === familyId) return link.inviteeFamilyId;
  if (link.inviteeFamilyId === familyId) return link.inviterFamilyId;
  return null;
}

async function liveLinks(deps: KinDeps, familyId: string) {
  const at = deps.now().getTime();
  return (await deps.kin.listLinks(familyId)).filter((l) => l.status === 'active'
    || (l.status === 'pending' && Date.parse(l.codeExpiresAt) > at));
}

/** The active link between two families, if any. */
export async function activeLinkBetween(deps: KinDeps, a: string, b: string): Promise<KinLink | null> {
  return (await deps.kin.listLinks(a)).find((l) => l.status === 'active' && otherSide(l, a) === b) ?? null;
}

async function audit(deps: KinDeps, familyId: string, actor: string, action: string, target: string, detail = '') {
  await deps.os.audit({ familyId, at: deps.now().toISOString(), actor, action, target, detail });
}

async function notifyManagers(deps: KinDeps, family: Family, body: string, about: string, except?: string) {
  for (const id of managerIds(family)) {
    if (id === except) continue;
    await deps.kin.insertNotice({ id: deps.id(), familyId: family.id, toMemberId: id, body, at: deps.now().toISOString(), about });
  }
}

/** Step 1: a manager of the inviting family makes a one-time code. */
export async function createLinkCode(deps: KinDeps, input: { familyId: string; byMemberId: string; label: string }): Promise<Result<{ code: string; link: KinLink; message: string }>> {
  const family = await deps.os.getFamily(input.familyId);
  if (!family) return { ok: false, reason: 'Unknown family.' };
  if (!isManager(family.members.find((m) => m.id === input.byMemberId))) {
    return { ok: false, reason: 'Only a parent or adult in the family can link it to another family.' };
  }
  const label = cleanLabel(input.label);
  if (!label) return { ok: false, reason: 'Give the other family a short name, like "Uncle Ben\'s family".' };
  const live = await liveLinks(deps, family.id);
  if (live.filter((l) => l.status === 'pending' && l.inviterFamilyId === family.id).length >= MAX_PENDING_CODES) {
    return { ok: false, reason: `You already have ${MAX_PENDING_CODES} unused link codes. Cancel one or wait for it to expire.` };
  }
  if (live.filter((l) => l.status === 'active').length >= MAX_LINKED_FAMILIES) {
    return { ok: false, reason: `A family can link with up to ${MAX_LINKED_FAMILIES} families.` };
  }
  const code = mintLinkCode();
  const at = deps.now();
  const link: KinLink = {
    id: deps.id(), inviterFamilyId: family.id, inviteeFamilyId: null, status: 'pending', codeHash: hashLinkCode(code),
    codeExpiresAt: new Date(at.getTime() + LINK_CODE_TTL_MS).toISOString(), failedAttempts: 0,
    createdByMemberId: input.byMemberId, createdAt: at.toISOString(),
  };
  await deps.kin.insertLink(link);
  await deps.kin.upsertGrant({
    linkId: link.id, familyId: family.id, label, scopes: [...DEFAULT_KIN_SCOPES], autoAnswerAvailability: true,
    updatedByMemberId: input.byMemberId, updatedAt: at.toISOString(),
  });
  await audit(deps, family.id, input.byMemberId, 'kin.code_created', link.id, label);
  return {
    ok: true, code, link,
    message: `Here's the code for ${label}: ${code}. Give it to a parent there. It works once and stops working in 7 days. Once they enter it, the two Chiefs of Staff can plan together, sharing only whether times work.`,
  };
}

/** Step 2: a manager of the other family enters the code. Their entering it is their family's yes. */
export async function redeemLinkCode(deps: KinDeps, input: { familyId: string; byMemberId: string; code: string; label: string }): Promise<Result<{ link: KinLink; message: string }>> {
  const family = await deps.os.getFamily(input.familyId);
  if (!family) return { ok: false, reason: 'Unknown family.' };
  if (!isManager(family.members.find((m) => m.id === input.byMemberId))) {
    return { ok: false, reason: 'Only a parent or adult in the family can link it to another family.' };
  }
  const label = cleanLabel(input.label);
  if (!label) return { ok: false, reason: 'Give the other family a short name, like "Grandma and Grandpa".' };
  // One message for every bad code, so a guess learns nothing about which codes exist.
  const unusable = { ok: false as const, reason: "That code doesn't work. Check it with the family who gave it to you, or ask them for a new one." };
  const pending = await deps.kin.findPendingLinkByCodeHash(hashLinkCode(String(input.code ?? '')));
  if (!pending) return unusable;
  const at = deps.now();
  if (Date.parse(pending.codeExpiresAt) <= at.getTime()) {
    await deps.kin.updateLink(pending.id, 'pending', { status: 'expired', endedAt: at.toISOString() });
    return unusable;
  }
  if (pending.inviterFamilyId === family.id) return { ok: false, reason: 'That code is one your own family made. Give it to the other family.' };
  const inviterLinks = await deps.kin.listLinks(pending.inviterFamilyId);
  if (inviterLinks.some((l) => l.status === 'blocked' && otherSide(l, pending.inviterFamilyId) === family.id)) return unusable;
  if (await activeLinkBetween(deps, family.id, pending.inviterFamilyId)) {
    return { ok: false, reason: 'Your families are already linked.' };
  }
  if ((await liveLinks(deps, family.id)).filter((l) => l.status === 'active').length >= MAX_LINKED_FAMILIES) {
    return { ok: false, reason: `A family can link with up to ${MAX_LINKED_FAMILIES} families.` };
  }
  const link = await deps.kin.updateLink(pending.id, 'pending', {
    status: 'active', inviteeFamilyId: family.id, acceptedByMemberId: input.byMemberId, acceptedAt: at.toISOString(),
  });
  if (!link) return unusable;
  await deps.kin.upsertGrant({
    linkId: link.id, familyId: family.id, label, scopes: [...DEFAULT_KIN_SCOPES], autoAnswerAvailability: true,
    updatedByMemberId: input.byMemberId, updatedAt: at.toISOString(),
  });
  const inviter = await deps.os.getFamily(link.inviterFamilyId);
  const inviterGrant = await deps.kin.getGrant(link.inviterFamilyId, link.id);
  await audit(deps, family.id, input.byMemberId, 'kin.linked', link.id, label);
  await audit(deps, link.inviterFamilyId, 'bubaly', 'kin.linked', link.id, inviterGrant?.label ?? '');
  if (inviter) await notifyManagers(deps, inviter, `${family.name} entered your code. Your families are linked now, and you can change what you share with them any time.`, link.id);
  await notifyManagers(deps, family, `You're linked with ${inviter?.name ?? 'the other family'}.`, link.id, input.byMemberId);
  return {
    ok: true, link,
    message: `You're linked with ${inviter?.name ?? 'the other family'}. By default their Chief of Staff can ask whether times work for your family and send you invitations, and I'll ask you before anything else is shared.`,
  };
}

/** Change what this family shares with one linked family. Only this family's managers can, and only their own side. */
export async function updateGrant(deps: KinDeps, input: {
  familyId: string; byMemberId: string; linkId: string; scopes?: KinScope[]; autoAnswerAvailability?: boolean; label?: string;
}): Promise<Result<{ grant: KinGrant }>> {
  const family = await deps.os.getFamily(input.familyId);
  if (!family || !isManager(family.members.find((m) => m.id === input.byMemberId))) {
    return { ok: false, reason: 'Only a parent or adult in the family can change what it shares.' };
  }
  const current = await deps.kin.getGrant(family.id, input.linkId);
  if (!current) return { ok: false, reason: 'That link was not found.' };
  const scopes = input.scopes ?? current.scopes;
  if (!scopes.every((s) => (KIN_SCOPES as readonly string[]).includes(s))) return { ok: false, reason: 'Unknown sharing setting.' };
  const label = input.label === undefined ? current.label : cleanLabel(input.label);
  if (!label) return { ok: false, reason: 'The name is too long or empty.' };
  const grant: KinGrant = {
    ...current, scopes: [...new Set(scopes)], label,
    autoAnswerAvailability: input.autoAnswerAvailability ?? current.autoAnswerAvailability,
    updatedByMemberId: input.byMemberId, updatedAt: deps.now().toISOString(),
  };
  await deps.kin.upsertGrant(grant);
  await audit(deps, family.id, input.byMemberId, 'kin.grant_changed', input.linkId, grant.scopes.join(','));
  return { ok: true, grant };
}

/** End a link from either side. `block` also refuses this family's codes later. Takes effect on the next message. */
export async function endLink(deps: KinDeps, input: { familyId: string; byMemberId: string; linkId: string; block?: boolean }): Promise<Result<{ message: string }>> {
  const family = await deps.os.getFamily(input.familyId);
  if (!family || !isManager(family.members.find((m) => m.id === input.byMemberId))) {
    return { ok: false, reason: 'Only a parent or adult in the family can end a link.' };
  }
  let link: KinLink | null;
  try {
    link = await deps.kin.getLink(family.id, input.linkId);
  } catch {
    return { ok: false, reason: 'That link was not found.' };
  }
  if (!link || (link.status !== 'active' && link.status !== 'pending')) return { ok: false, reason: 'That link has already ended.' };
  const at = deps.now().toISOString();
  const ended = await deps.kin.updateLink(link.id, link.status, {
    status: input.block ? 'blocked' : 'revoked', endedByFamilyId: family.id, endedAt: at,
  });
  if (!ended) return { ok: false, reason: 'That link changed just now. Try again.' };
  await audit(deps, family.id, input.byMemberId, input.block ? 'kin.blocked' : 'kin.revoked', link.id);
  const other = otherSide(link, family.id);
  // Care check-in permissions ride on the link, so they end with it, on both sides.
  for (const side of [family.id, other]) {
    if (!side) continue;
    for (const g of await deps.kin.listCareGrants(side)) {
      if (g.linkId === link.id && !g.revokedAt) await deps.kin.saveCareGrant({ ...g, revokedAt: at });
    }
  }
  if (other) {
    await audit(deps, other, 'bubaly', 'kin.ended_by_other_side', link.id);
    const otherFamily = await deps.os.getFamily(other);
    if (otherFamily) await notifyManagers(deps, otherFamily, `${family.name} ended the link between your families. Nothing more is shared either way.`, link.id);
  }
  return { ok: true, message: 'Done. Your Chief of Staff no longer shares anything with that family, and theirs can no longer ask yours anything.' };
}
