'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

export type FAQ = { q: string; a: string };

export function FAQAccordion({ items }: { items: FAQ[] }) {
  const [open, setOpen] = useState<number | null>(0);
  // A page can hold two of these (/security has its own FAQ above the
  // Knowledge Center), so the ids a question and its answer name each other by
  // are per list.
  const listId = useId();
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      {items.map((item, i) => {
        const isOpen = open === i;
        const questionId = `${listId}-question-${i}`;
        const answerId = `${listId}-answer-${i}`;
        return (
          <div key={item.q} className="glass-card overflow-hidden p-0">
            {/* Both pages that mount this put it under an h2, so the questions
                are the h3s of that section. */}
            <h3>
              <button
                id={questionId}
                className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left focus-ring"
                onClick={() => setOpen(isOpen ? null : i)}
                aria-expanded={isOpen}
                aria-controls={answerId}
              >
                <span className="font-medium">{item.q}</span>
                <ChevronDown
                  className={cn('h-5 w-5 shrink-0 text-muted transition-transform', isOpen && 'rotate-180')}
                />
              </button>
            </h3>
            {/* A closed answer is hidden, not left out. MarketingAeoSection
                hands these same items to the FAQPage structured data, whose
                rule is "the same Q&A rendered on the page"; rendering only the
                open answer sent the first one and left the rest in the schema
                alone. */}
            <div
              id={answerId}
              role="region"
              aria-labelledby={questionId}
              hidden={!isOpen}
              className="border-t border-border px-5 py-4 text-sm text-muted animate-fade-in"
            >
              {item.a}
            </div>
          </div>
        );
      })}
    </div>
  );
}
