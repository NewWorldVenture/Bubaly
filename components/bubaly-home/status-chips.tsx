'use client';

// Phones: the sections around the conversation live one tap away. A row of
// chips under the greeting (scrolling sideways inside its own row) opens each
// section in an accessible bottom sheet (components/ui/modal: focus-trapped,
// Escape to close, focus back on the chip).
import { useEffect, useState } from 'react';
import { Modal } from '@/components/ui/modal';
import { cn } from '@/lib/utils/cn';
import { BUBALY_HOME_CLOSE_SHEETS_EVENT } from './ask';

export type StatusChipSection = {
  key: string;
  label: string;
  /** Shown as a badge; null when the section could not be read (no number on a guess). */
  count: number | null;
  /** 'attention' tints the chip while its count is above zero. */
  tone?: 'attention' | 'neutral';
  content: React.ReactNode;
};

export function StatusChips({ sections, label }: { sections: StatusChipSection[]; label: string }) {
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const close = () => setOpen(null);
    window.addEventListener(BUBALY_HOME_CLOSE_SHEETS_EVENT, close);
    return () => window.removeEventListener(BUBALY_HOME_CLOSE_SHEETS_EVENT, close);
  }, []);

  const current = sections.find((s) => s.key === open) ?? null;

  return (
    <>
      <div role="group" aria-label={label} className="-mx-3 overflow-x-auto px-3 no-scrollbar sm:-mx-5 sm:px-5">
        <div className="flex w-max gap-2 pb-1">
          {sections.map((s) => {
            const hot = s.tone === 'attention' && (s.count ?? 0) > 0;
            return (
              <button
                key={s.key}
                type="button"
                aria-haspopup="dialog"
                onClick={() => setOpen(s.key)}
                className={cn(
                  'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition focus-ring active:scale-[0.98]',
                  hot ? 'border-amber-500/40 bg-amber-500/10 text-fg' : 'border-border bg-surface/60 text-fg hover:bg-elevated',
                )}
              >
                {s.label}
                {s.count !== null && (
                  <span className={cn('min-w-6 rounded-full px-1.5 py-0.5 text-xs tabular-nums',
                    hot ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300' : 'bg-elevated text-muted')}>
                    {s.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      <Modal open={current !== null} onClose={() => setOpen(null)} title={current?.label ?? ''}>
        {current?.content}
      </Modal>
    </>
  );
}
