// Pure helpers for a member bot's own address and its lifecycle. Client-safe.
//
// The family's Chief of Staff keeps the family address, `smith@bubaly.com`.
// Each member's bot gets `smith+dan@bubaly.com`. A family can never claim a
// local-part with a `+` (address.ts), so a member address can never collide
// with a family address, and mail to an unknown member address is dropped
// rather than handed to the family's shared inbox.

import { BUBALY_DOMAIN } from './address';

const TAG_MAX = 20;
const TAG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A member's tag from their display name: `Dan O'Neil` → `dan-oneil`. */
export function memberTag(displayName: string): string {
  const tag = displayName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, TAG_MAX)
    .replace(/-+$/g, '');
  return tag || 'member';
}

/** The tag with a number when the plain one is taken: `dan`, `dan-2`, `dan-3`. */
export function numberedTag(tag: string, attempt: number): string {
  if (attempt <= 1) return tag;
  const suffix = `-${attempt}`;
  return `${tag.slice(0, TAG_MAX - suffix.length).replace(/-+$/g, '')}${suffix}`;
}

export function memberEmailAddress(familyLocal: string, tag: string): string {
  return `${familyLocal.toLowerCase()}+${tag}@${BUBALY_DOMAIN}`;
}

/**
 * The first member-bot recipient in a raw "To" header, lowercased, or null.
 * Only an exact `<family>+<tag>@bubaly.com` counts.
 */
export function parseMemberRecipient(toHeader: string | null | undefined):
  { address: string; familyLocal: string; tag: string } | null {
  if (!toHeader) return null;
  const re = new RegExp(`(?<![a-z0-9._+-])([a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)\\+([a-z0-9-]{1,${TAG_MAX}})@${BUBALY_DOMAIN.replace('.', '\\.')}(?![a-z0-9-]|\\.[a-z0-9])`, 'i');
  const match = toHeader.match(re);
  if (!match) return null;
  const familyLocal = match[1].toLowerCase();
  const tag = match[2].toLowerCase();
  if (!TAG_RE.test(tag)) return null;
  return { address: memberEmailAddress(familyLocal, tag), familyLocal, tag };
}

/** Where a member bot's address or number stands. Only `active` works. */
export const IDENTITY_STATUSES = ['demo', 'requested', 'provisioning', 'active', 'failed', 'released'] as const;
export type IdentityStatus = (typeof IDENTITY_STATUSES)[number];
export type IdentityKind = 'email' | 'phone';

const NEXT: Record<IdentityStatus, readonly IdentityStatus[]> = {
  demo: ['released'],
  requested: ['provisioning', 'failed', 'released'],
  provisioning: ['active', 'failed', 'released'],
  active: ['released'],
  failed: ['released'],
  released: [],
};

/** Whether an identity may move from one status to another. Nothing reaches
 * `active` except from `provisioning`, which only a provider's confirmation does. */
export function canMove(from: IdentityStatus, to: IdentityStatus): boolean {
  return NEXT[from].includes(to);
}

/** Statuses that hold the member's one slot for this kind. */
export function holdsSlot(status: IdentityStatus): boolean {
  return status === 'demo' || status === 'requested' || status === 'provisioning' || status === 'active';
}
