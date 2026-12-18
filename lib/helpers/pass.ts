// lib/helpers/pass.ts — the helper pass link and its time window.
//
// The link carries a random 32-byte token. Only its SHA-256 hash is stored, so
// a database read never hands out a working link, and the link a parent shares
// is shown once, at creation (a parent who loses it makes a new one, which
// also kills the old one).
//
// Whether a pass works is decided here, on every request, from the row and the
// clock. There is no job that has to run for a pass to stop working: a pass
// whose end has passed is simply refused.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { HelperSection, HelperTemplate } from './templates';

/** A link opens this long before the pass starts, so a sitter can read up first. */
export const PREVIEW_MINUTES = 60;

export type HelperPassRow = {
  id: string;
  family_id: string;
  template: HelperTemplate;
  helper_name: string;
  covered_member_ids: string[];
  sections: HelperSection[];
  starts_at: string;
  ends_at: string;
  code_word: string | null;
  parent_note: string | null;
  revoked_at: string | null;
  ended_by_helper_at: string | null;
};

export type PassState = 'scheduled' | 'active' | 'ended' | 'revoked';

export function newPassToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashPassToken(token) };
}

export function hashPassToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** A token is 43 base64url characters; anything else is refused before a read. */
export function looksLikePassToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function tokenMatchesHash(token: string, hash: string): boolean {
  const a = Buffer.from(hashPassToken(token), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function passState(
  pass: Pick<HelperPassRow, 'starts_at' | 'ends_at' | 'revoked_at' | 'ended_by_helper_at'>,
  now: Date = new Date(),
): PassState {
  if (pass.revoked_at) return 'revoked';
  if (pass.ended_by_helper_at) return 'ended';
  const t = now.getTime();
  const start = Date.parse(pass.starts_at);
  const end = Date.parse(pass.ends_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 'ended';
  if (t >= end) return 'ended';
  if (t < start - PREVIEW_MINUTES * 60_000) return 'scheduled';
  return 'active';
}

/** Whether the helper card and the Chief of Staff answer this pass right now. */
export function passIsUsable(
  pass: Pick<HelperPassRow, 'starts_at' | 'ends_at' | 'revoked_at' | 'ended_by_helper_at'>,
  now: Date = new Date(),
): boolean {
  return passState(pass, now) === 'active';
}

/** Minutes left until the pass ends (0 once it has). */
export function minutesLeft(pass: Pick<HelperPassRow, 'ends_at'>, now: Date = new Date()): number {
  return Math.max(0, Math.floor((Date.parse(pass.ends_at) - now.getTime()) / 60_000));
}

/** The path a helper opens. Kept short so it fits a text message. */
export function passPath(token: string): string {
  return `/h/${token}`;
}
