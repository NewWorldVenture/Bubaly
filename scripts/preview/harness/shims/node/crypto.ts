// Stand-in for node:crypto in the preview bundle. randomUUID and randomBytes use
// the browser's Web Crypto. createHash/createHmac give a deterministic
// PLACEHOLDER digest (FNV-1a, not a cryptographic hash): some modules hash a
// constant at load time, and a preview only needs them to load. Everything
// else fails only if called.
import { serverOnly } from './server-only';

export function randomUUID(): string {
  return globalThis.crypto.randomUUID();
}

export function randomBytes(size: number) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(size));
  return Object.assign(bytes, {
    toString: (encoding?: string) => (encoding === 'hex' || encoding === undefined
      ? Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
      : btoa(String.fromCharCode(...bytes))),
  });
}

function placeholderHasher(seed: string) {
  let text = seed;
  const hasher = {
    update(chunk: string | Uint8Array) {
      text += typeof chunk === 'string' ? chunk : Array.from(chunk, (b) => String.fromCharCode(b)).join('');
      return hasher;
    },
    digest(encoding?: string) {
      let out = '';
      for (let round = 0; round < 8; round += 1) {
        let h = 0x811c9dc5 ^ round;
        for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
        out += (h >>> 0).toString(16).padStart(8, '0');
      }
      return encoding === 'base64' || encoding === 'base64url' ? btoa(out) : out;
    },
  };
  return hasher;
}

export function createHash(algorithm: string) { return placeholderHasher(`hash:${algorithm}:`); }
export function createHmac(algorithm: string, key: string | Uint8Array) {
  return placeholderHasher(`hmac:${algorithm}:${typeof key === 'string' ? key : key.length}:`);
}
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}
export const sign = serverOnly('crypto.sign');
export const createPrivateKey = serverOnly('crypto.createPrivateKey');
export const createCipheriv = serverOnly('crypto.createCipheriv');
export const createDecipheriv = serverOnly('crypto.createDecipheriv');
export const createVerify = serverOnly('crypto.createVerify');
export const X509Certificate = serverOnly('crypto.X509Certificate');
export type KeyObject = unknown;

export default { randomUUID, randomBytes, createHash, createHmac, timingSafeEqual, sign, createPrivateKey, createCipheriv, createDecipheriv, createVerify, X509Certificate };
