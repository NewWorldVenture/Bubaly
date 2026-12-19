'use client';

// A member's bot as everyone sees it: the same friendly rounded robot for
// every bot, wearing one of six toppers (BOT_SHAPES) in one of eight colors
// (BOT_COLORS), with its chosen face as a badge. When the member brings their
// own picture, the picture takes the robot's place in a rounded frame and the
// color becomes the frame's ring.
//
// The drawing is the bot studio's (components/onboarding/bot-personalization-step.tsx
// draws its character with CharacterArt too), colored through two CSS custom
// properties, --bp-tint and --bp-accent.
//
// Motion: an idle bob and a blink when `animate` is set, and a pop (or a spin)
// whenever `popKey` changes. All of it stops under prefers-reduced-motion
// (app/globals.css, the bc-* rules).

import { useId, useState, type CSSProperties } from 'react';
import type { BotColor, BotShape } from '@/lib/member-bots/options';
import { BOT_COLOR_PALETTE } from '@/lib/member-bots/studio';
import { cn } from '@/lib/utils/cn';

/**
 * The robot itself, 280 x 220, filled from --bp-tint and --bp-accent. `id`
 * keeps its gradients apart from another drawing's on the same page.
 */
export function CharacterArt({ shape, id, blink = false, className }: {
  shape: BotShape; id: string; blink?: boolean; className?: string;
}) {
  const fill = `url(#${id}-shell)`;
  return (
    <svg viewBox="0 0 280 220" fill="none" aria-hidden="true" focusable="false" className={className}>
      <defs>
        <linearGradient id={id + '-shell'} x1="0" y1="25" x2="155" y2="190" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fff" /><stop offset=".45" stopColor="var(--bp-tint)" /><stop offset="1" stopColor="var(--bp-accent)" />
        </linearGradient>
        <radialGradient id={id + '-visor'} cx=".65" cy=".24" r=".8">
          <stop stopColor="#32365b" /><stop offset="1" stopColor="#18152e" />
        </radialGradient>
      </defs>
      <ellipse cx="139" cy="199" rx="75" ry="9" fill="#08051d" opacity=".37" />
      {shape === 'orbit' && <ellipse cx="140" cy="122" rx="125" ry="45" transform="rotate(-19 140 122)" stroke="var(--bp-accent)" strokeWidth="2" opacity=".65" />}
      {shape === 'leaf' && <path d="M140 62c-4-24 12-42 37-42-2 26-15 40-37 42Zm0 0c-20 2-37-10-39-30 20 0 37 11 39 30Z" fill={fill} />}
      {shape === 'bot' && <><path d="M139 70V33" stroke="var(--bp-tint)" strokeWidth="8" strokeLinecap="round" /><circle cx="139" cy="30" r="11" fill="var(--bp-accent)" /></>}
      {shape === 'spark' && <path d="m141 10 8 19 20 8-20 8-8 20-8-20-20-8 20-8z" fill="var(--bp-accent)" />}
      {shape === 'crown' && (
        <g transform="rotate(-4 140 115)">
          <path d="M100 76 94 34l24 20 22-32 22 32 24-20-6 42z" fill="var(--bp-accent)" stroke="var(--bp-tint)" strokeWidth="3" strokeLinejoin="round" />
          <circle cx="94" cy="33" r="6" fill="var(--bp-tint)" /><circle cx="140" cy="21" r="7" fill="var(--bp-tint)" /><circle cx="186" cy="33" r="6" fill="var(--bp-tint)" />
        </g>
      )}
      {shape === 'headphones' && (
        <g transform="rotate(-4 140 115)">
          <path d="M66 98C58 22 222 22 214 98" stroke="var(--bp-accent)" strokeWidth="11" strokeLinecap="round" />
          <path d="M72 80C74 40 206 38 208 80" stroke="var(--bp-tint)" strokeWidth="3" strokeLinecap="round" opacity=".7" />
        </g>
      )}
      <rect x="46" y="97" width="26" height="43" rx="13" fill="var(--bp-accent)" transform="rotate(-13 46 97)" />
      <rect x="206" y="93" width="26" height="43" rx="13" fill="var(--bp-accent)" transform="rotate(13 206 93)" />
      <path d="M79 146c-1 24 13 41 35 42l47-1c25-1 42-19 39-44z" fill={fill} />
      <rect x="66" y="60" width="149" height="110" rx="47" fill={fill} transform="rotate(-4 140 115)" />
      <path d="M89 87c9-10 25-15 39-15" stroke="white" strokeWidth="5" opacity=".72" strokeLinecap="round" />
      <rect x="86" y="82" width="111" height="70" rx="30" fill={`url(#${id}-visor)`} transform="rotate(-4 140 115)" />
      <g className={blink ? 'bc-blink' : undefined}>
        <path d="M109 114q7-13 14-1m34-3q7-13 14-1" stroke="var(--bp-tint)" strokeWidth="5" strokeLinecap="round" />
      </g>
      <path d="M130 125q12 9 22-2" stroke="var(--bp-tint)" strokeWidth="5" strokeLinecap="round" />
      <circle cx="104" cy="126" r="4" fill="#f6a2cc" opacity=".75" /><circle cx="176" cy="121" r="4" fill="#f6a2cc" opacity=".75" />
      {shape === 'headphones' && (
        <g transform="rotate(-4 140 115)">
          <rect x="50" y="92" width="30" height="46" rx="14" fill="var(--bp-accent)" />
          <rect x="57" y="100" width="12" height="30" rx="6" fill="var(--bp-tint)" />
          <rect x="200" y="92" width="30" height="46" rx="14" fill="var(--bp-accent)" />
          <rect x="211" y="100" width="12" height="30" rx="6" fill="var(--bp-tint)" />
        </g>
      )}
      {shape === 'orbit' && <path d="M245 83c15-2 22 0 23 7 4 20-47 51-115 70S26 185 21 165" stroke="var(--bp-accent)" strokeWidth="4" strokeLinecap="round" />}
      {shape === 'headphones'
        ? <><path d="M248 46V24l12-4v20" stroke="var(--bp-accent)" strokeWidth="3" strokeLinejoin="round" /><circle cx="244" cy="46" r="5" fill="var(--bp-accent)" /><circle cx="256" cy="42" r="5" fill="var(--bp-accent)" /></>
        : <circle cx="233" cy="60" r="5" fill="var(--bp-tint)" />}
      <path d="m36 59 4 9 9 4-9 4-4 9-4-9-9-4 9-4z" fill="var(--bp-accent)" />
    </svg>
  );
}

export type BotCharacterProps = {
  shape: BotShape;
  color: BotColor;
  /** The bot's chosen face (one of BOT_AVATARS), shown as a badge. */
  face?: string | null;
  /** A signed link to the member's own picture. Shown instead of the robot. */
  imageUrl?: string | null;
  /** Width and height in CSS pixels. */
  size?: number;
  /** Idle bob and blink. */
  animate?: boolean;
  /** Change it to replay a little pop (or spin) once. */
  popKey?: string | number;
  popStyle?: 'pop' | 'spin';
  /** The robot on its own colored tile (true) or loose, for a stage that is already colored. */
  framed?: boolean;
  /** The accessible name. Without one the character is decoration. */
  label?: string;
  className?: string;
};

export function BotCharacter({
  shape, color, face, imageUrl, size = 96, animate = false, popKey, popStyle = 'pop', framed = true, label, className,
}: BotCharacterProps) {
  const id = useId();
  // A signed link expires; a picture that will not load falls back to the robot.
  const [broken, setBroken] = useState<string | null>(null);
  const palette = BOT_COLOR_PALETTE[color] ?? BOT_COLOR_PALETTE.violet;
  const vars = {
    '--bp-tint': palette.tint, '--bp-accent': palette.accent,
    '--bc-tint': palette.tint, '--bc-accent': palette.accent, '--bc-deep': palette.deep,
    width: size, height: size,
  } as CSSProperties;
  const showPicture = !!imageUrl && broken !== imageUrl;
  const ring = Math.max(2, Math.round(size * 0.035));
  const badgeSize = Math.round(size * 0.38);

  return (
    <span role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}
      className={cn('relative inline-block shrink-0 select-none', className)} style={vars}>
      <span key={popKey ?? 'still'} className={cn('block h-full w-full', popKey !== undefined && (popStyle === 'spin' ? 'bc-spin' : 'bc-pop'))}>
        <span className={cn('block h-full w-full', animate && 'bc-bob')}>
          {showPicture ? (
            <span className="block h-full w-full overflow-hidden rounded-[28%]"
              style={{ boxShadow: `0 0 0 ${ring}px ${palette.accent}, 0 8px 20px rgb(0 0 0 / 0.25)` }}>
              {/* A short-lived signed link to a private bucket; next/image would cache it past its expiry. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageUrl} alt="" draggable={false} className="h-full w-full object-cover"
                onError={() => setBroken(imageUrl)} />
            </span>
          ) : (
            <span className={cn('grid h-full w-full place-items-center', framed && 'bc-frame overflow-hidden rounded-[28%]')}>
              <CharacterArt shape={shape} id={id} blink={animate} className={framed ? 'block h-auto w-[94%]' : 'block h-auto w-full'} />
            </span>
          )}
        </span>
      </span>
      {face && size >= 44 && (
        <span className="bc-badge absolute -bottom-1 -right-1 grid place-items-center rounded-full leading-none"
          style={{ width: badgeSize, height: badgeSize, fontSize: Math.round(badgeSize * 0.58) }}>
          {face}
        </span>
      )}
    </span>
  );
}
