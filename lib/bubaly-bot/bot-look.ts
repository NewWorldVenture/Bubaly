// A member bot's look (shape + colour) as one short string, so a server page can
// hand it to a client component without passing the whole Bot Studio profile.
// Pure, safe in the browser and on the server.
import { PALETTES, SYMBOLS, type PaletteChoice, type SymbolChoice } from '@/lib/bots/personalization';

export type BotLook = Readonly<{ symbol: SymbolChoice; palette: PaletteChoice }>;

/** "orbit:teal" for { symbol: 'orbit', palette: 'teal' }. */
export function botAvatarKey(look: BotLook): string {
  return `${look.symbol}:${look.palette}`;
}

/** The look an avatar key names, or null for anything Bot Studio does not offer. */
export function parseBotAvatarKey(value: string | null | undefined): BotLook | null {
  if (typeof value !== 'string') return null;
  const [symbol, palette, extra] = value.split(':');
  if (extra !== undefined || !SYMBOLS.includes(symbol as SymbolChoice) || !Object.hasOwn(PALETTES, palette ?? '')) return null;
  return { symbol: symbol as SymbolChoice, palette: palette as PaletteChoice };
}
