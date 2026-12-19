import { Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

const SIZES = {
  sm: { box: 'h-7 w-7', icon: 'h-3.5 w-3.5' },
  md: { box: 'h-9 w-9', icon: 'h-4 w-4' },
  lg: { box: 'h-12 w-12', icon: 'h-5 w-5' },
} as const;

/**
 * Bubaly's small avatar: the same glowing orb as the assistant hero
 * (`.ai-orb` in app/globals.css). Decorative; whatever holds it carries the name.
 * `still` drops the breathing and the rings, for chrome that is always on screen
 * (a sidebar or tab bar that pulses on every page is noise, not calm).
 */
export function BubalyMark({ size = 'md', still = false, className }: { size?: keyof typeof SIZES; still?: boolean; className?: string }) {
  const s = SIZES[size];
  return (
    <span aria-hidden className={cn('ai-orb shrink-0', s.box, still && '[animation:none] before:hidden after:hidden', className)}>
      <Sparkles className={cn(s.icon, 'text-brand-text')} />
    </span>
  );
}
