// lib/helpers/token.ts — making and checking a helper pass link token.
//
// Server only: node:crypto cannot go into a browser bundle, which is why this
// is split from ./pass.ts (the parent's pass list imports that one).

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function newPassToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashPassToken(token) };
}

export function hashPassToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function tokenMatchesHash(token: string, hash: string): boolean {
  const a = Buffer.from(hashPassToken(token), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
