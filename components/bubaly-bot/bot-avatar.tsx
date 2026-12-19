// A member bot's face: Bot Studio's shape drawn in its colour pair. No hooks and
// no i18n import, so a server page and a client card draw the same avatar.
import type { CSSProperties } from 'react';
import { BotSymbol } from '@/components/bots/bot-symbol';
import { PALETTES } from '@/lib/bots/personalization';
import type { BotLook } from '@/lib/bubaly-bot/bot-look';

export function BotAvatar({ look, size = 48, className = '' }: { look: BotLook; size?: number; className?: string }) {
  const palette = PALETTES[look.palette];
  const style: CSSProperties = { width: size, height: size, background: palette.background, color: palette.foreground };
  return <span aria-hidden="true" style={style}
    className={`inline-grid shrink-0 place-items-center rounded-full shadow-sm ring-1 ring-black/5 ${className}`}>
    <BotSymbol value={look.symbol} size={Math.round(size * 0.6)} />
  </span>;
}
