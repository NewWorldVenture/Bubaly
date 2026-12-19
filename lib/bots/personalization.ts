/** UI-only customization for an already assigned runtime bot. No provisioning. */
export const SYMBOLS = ['spark', 'orbit', 'leaf', 'bot'] as const;
export const PALETTES = {
  violet: { background: '#eee8ff', foreground: '#4c287e' },
  teal: { background: '#d9f2eb', foreground: '#145b4b' },
  amber: { background: '#fff0cf', foreground: '#694507' },
  blue: { background: '#e1eeff', foreground: '#204e7c' },
} as const;
export type SymbolChoice = typeof SYMBOLS[number];
export type PaletteChoice = keyof typeof PALETTES;
export type Personalization = Readonly<{
  version: 1;
  name: string;
  symbol: SymbolChoice;
  palette: PaletteChoice;
}>;
export const DEFAULT_PERSONALIZATION: Personalization = Object.freeze({
  version: 1, name: 'Bubaly Bot', symbol: 'spark', palette: 'violet',
});

/** Resolve on the server; scopeKey resets UI state, never grants authority.
 * Rotate it for every auth/session/account or authority-adapter change. */
export type BotTarget = Readonly<{
  scopeKey: string;
  runtimeBotId: string;
  revision: string;
  profile: Personalization;
}>;
export type SaveRequest = Readonly<{
  scopeKey: string;
  runtimeBotId: string;
  expectedRevision: string;
  attemptId: string;
  profile: Personalization;
}>;
export type SaveOutcome =
  | Readonly<{ kind: 'confirmed'; revision: string; profile: Personalization }>
  | Readonly<{ kind: 'rejected' | 'conflict' | 'unknown' }>;
export type PersistencePort = Readonly<{
  mode: 'fixture' | 'runtime';
  /** Must authenticate ownership, update only this bot conditionally, and
   * return fresh matching readback. No create/upsert fallback. Throws are unknown. */
  save: (request: SaveRequest) => Promise<unknown>;
}>;

const record = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x);
const exact = (x: Record<string, unknown>, keys: string[]) =>
  Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const opaque = (x: unknown): x is string =>
  typeof x === 'string' && x.length > 0 && x.length <= 256 &&
  x === x.trim() && !/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(x);

/** Draft normalization only. Stored readback must already be normalized. */
export function normalizePersonalization(value: unknown): Personalization | null {
  if (!record(value) || !exact(value, ['version', 'name', 'symbol', 'palette']) ||
      value.version !== 1 || typeof value.name !== 'string' ||
      /[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(value.name) ||
      !SYMBOLS.includes(value.symbol as SymbolChoice) ||
      typeof value.palette !== 'string' || !Object.hasOwn(PALETTES, value.palette)) return null;
  const name = value.name.trim();
  if ([...name].length < 1 || [...name].length > 32) return null;
  return Object.freeze({
    version: 1, name, symbol: value.symbol as SymbolChoice,
    palette: value.palette as PaletteChoice,
  });
}
export function sameProfile(a: Personalization, b: Personalization): boolean {
  return a.version === b.version && a.name === b.name &&
    a.symbol === b.symbol && a.palette === b.palette;
}
export function validTarget(target: BotTarget | null): target is BotTarget {
  if (!target || !opaque(target.scopeKey) || !opaque(target.runtimeBotId) ||
      !opaque(target.revision)) return false;
  const profile = normalizePersonalization(target.profile);
  return profile !== null && sameProfile(profile, target.profile);
}
export function targetKey(target: BotTarget | null): string {
  return JSON.stringify(target ? [target.scopeKey, target.runtimeBotId, target.revision] : null);
}
/** UI evidence check only: this is not service authentication or authorization. */
export function checkSaveOutcome(request: SaveRequest, raw: unknown): SaveOutcome {
  if (!record(raw) || raw.scopeKey !== request.scopeKey ||
      raw.runtimeBotId !== request.runtimeBotId || raw.attemptId !== request.attemptId)
    return { kind: 'unknown' };
  if ((raw.kind === 'rejected' || raw.kind === 'conflict') &&
      exact(raw, ['kind', 'scopeKey', 'runtimeBotId', 'attemptId']))
    return { kind: raw.kind };
  if (raw.kind !== 'confirmed' ||
      !exact(raw, ['kind', 'scopeKey', 'runtimeBotId', 'attemptId', 'revision', 'profile']) ||
      !opaque(raw.revision)) return { kind: 'unknown' };
  const profile = normalizePersonalization(raw.profile);
  if (!profile || !sameProfile(profile, raw.profile as Personalization) ||
      !sameProfile(profile, request.profile)) return { kind: 'unknown' };
  return { kind: 'confirmed', revision: raw.revision, profile };
}
