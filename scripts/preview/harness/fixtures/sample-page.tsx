// A stand-in page for screens that show the signed-in frame around "any page"
// (the Ask Bubaly sheet, the shell). Plain markup in the app's tokens with the
// Rivera family's FIXTURE week; it is not one of the app's real pages.
import { CalendarDays } from 'lucide-react';
import { PageHeader } from '@/components/app/page-header';

const week = [
  { day: 'Sat, Dec 19', rows: [['9:00 AM', 'Sam’s soccer game', 'Riverside Park'], ['12:30 PM', 'Grandma’s birthday lunch', 'Home'], ['5:30 PM', 'Leo’s piano recital', 'Maple Hall']] },
  { day: 'Sun, Dec 20', rows: [['10:00 AM', 'Family brunch', 'Home'], ['4:00 PM', 'Leo’s playdate with Ava', 'Ava’s house']] },
  { day: 'Mon, Dec 21', rows: [['8:15 AM', 'School drop-off', 'Lincoln Elementary'], ['6:00 PM', 'Sam’s practice', 'Riverside Park']] },
];

export function SamplePage() {
  return (
    <div className="mx-auto w-full max-w-4xl">
      <PageHeader title="Calendar" description="This week for the Rivera family" />
      <div className="space-y-4">
        {week.map((d) => (
          <section key={d.day} className="rounded-2xl border border-border bg-surface/40 p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted">
              <CalendarDays className="h-4 w-4 text-brand-text" aria-hidden /> {d.day}
            </h2>
            <ul className="divide-y divide-border">
              {d.rows.map(([time, title, where]) => (
                <li key={title} className="flex items-baseline gap-3 py-2.5">
                  <span className="w-20 shrink-0 text-xs font-semibold tabular-nums text-brand-text">{time}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{title}</span>
                    <span className="block truncate text-xs text-muted">{where}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
