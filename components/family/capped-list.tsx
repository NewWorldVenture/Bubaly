'use client';

// Shared resilience helper for member (or any) chip/pill/tile rows. Large
// families (hundreds of members) must not render hundreds of DOM nodes into a
// wrapping flex/grid — it walls the layout and tanks performance. Cap the
// visible slice and offer a "+N more / Show less" toggle.

import { useState } from 'react';
import { cn } from '@/lib/utils/cn';

/** Default number of chips/tiles shown before collapsing the remainder. */
export const MEMBER_CHIP_CAP = 8;

/**
 * Returns the visible slice of `items` plus toggle state. Call at the top of a
 * component (it uses a hook). When nothing is hidden `overflow` is 0, so
 * callers can render the toggle unconditionally.
 *
 * `keep` names the items that are IN USE — the chip the page is filtered by.
 * A closed row shows those past the cap too, in their own place. Without it
 * "Show less" cut the row back to the first `cap` whatever was selected: the
 * chores board stayed filtered to a member whose chip was gone, with nothing
 * highlighted and nothing saying whose chores were listed. `overflow` is what
 * the closed row really hides, so the chip never counts an item that is shown.
 */
export function useCappedList<T>(items: T[], cap: number = MEMBER_CHIP_CAP, keep?: (item: T) => boolean) {
  const [expanded, setExpanded] = useState(false);
  const closed = items.filter((item, index) => index < cap || keep?.(item) === true);
  const shown = expanded ? items : closed;
  const overflow = items.length - closed.length;
  return { shown, overflow, expanded, toggle: () => setExpanded((v) => !v) };
}

/** Ready-made "+N more / Show less" chip; renders nothing when nothing overflows. */
export function ShowMoreChip({ overflow, expanded, onToggle, className }: {
  overflow: number; expanded: boolean; onToggle: () => void; className?: string;
}) {
  if (overflow <= 0) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        'flex items-center gap-1 rounded-xl border border-border bg-surface/40 px-3 py-2 text-sm font-medium text-muted transition hover:text-fg',
        className,
      )}
    >
      {expanded ? 'Show less' : `+${overflow} more`}
    </button>
  );
}
