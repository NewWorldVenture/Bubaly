'use client';
// "Paste anything" — the way across from an app with no export.
//
// A parent pastes text copied from any app (a list, a week's schedule, a school
// email). The sort runs here, in the browser, with the pure sorter
// (lib/migrate/paste.ts) against the FAMILY's clock, and shows a proposal:
// events, to-dos and grocery items, each with a box to keep or drop it, its
// title editable and its kind changeable. Nothing is saved until the parent
// presses Save; the server action re-checks every item
// (app/(app)/dashboard/migrate/paste-actions.ts).
//
// A line whose date the sorter will not guess ("12/1") comes back as a to-do
// that asks for its day; the parent can pick one, or keep it as a to-do with
// no date. Nothing is ever placed on a day the text did not name.
import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { Bot, CalendarDays, CheckSquare, ClipboardPaste, Loader2, ShoppingCart, Sparkles } from 'lucide-react';
import {
  pastedRowToSaveItem, sortPastedText, PASTE_MAX_CHARS, type PastedItem, type PastedKind, type PasteSaveItem,
} from '@/lib/migrate/paste';
import { savePastedItems, type PasteSaveResult } from '@/app/(app)/dashboard/migrate/paste-actions';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { cn } from '@/lib/utils/cn';

type Row = PastedItem & { keep: boolean; pickedDay: string };

const KIND_ICON: Record<PastedKind, typeof CalendarDays> = { event: CalendarDays, task: CheckSquare, grocery: ShoppingCart };
const KIND_LABEL: Record<PastedKind, string> = {
  event: 'migratePaste.kindEvent', task: 'migratePaste.kindTask', grocery: 'migratePaste.kindGrocery',
};
export function PasteAnything({ familyId, timeZone, open: openByDefault = false }: { familyId: string; timeZone: string; open?: boolean }) {
  const tr = useTranslations();
  const { fmtDate, fmtDateTime } = useFormat();
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [result, setResult] = useState<PasteSaveResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function sort() {
    setError(null); setResult(null);
    const items = sortPastedText(text, new Date(), timeZone);
    if (items.length === 0) { setRows(null); setError(tr('migratePaste.nothingFound')); return; }
    setRows(items.map((item) => ({ ...item, keep: item.confident && !item.needsDate, pickedDay: '' })));
  }

  const update = (id: string, patch: Partial<Row>) =>
    setRows((list) => list?.map((r) => (r.id === id ? { ...r, ...patch } : r)) ?? null);

  const toSave = useMemo(() => (rows ?? []).filter((r) => r.keep).map((r) => pastedRowToSaveItem(r)), [rows]);
  const blocked = toSave.some((item) => item === null);
  const count = toSave.length;

  function save() {
    if (count === 0 || blocked) return;
    start(async () => {
      setError(null);
      const res = await savePastedItems({ familyId, items: toSave as PasteSaveItem[] });
      if (!res.ok) { setError(res.error); return; }
      setResult(res);
      setRows(null);
      setText('');
    });
  }

  const counts = (rows ?? []).reduce<Record<PastedKind, number>>((acc, r) => { acc[r.kind] += 1; return acc; }, { event: 0, task: 0, grocery: 0 });

  return (
    <section id="paste-anything" aria-labelledby="paste-anything-title" className="scroll-mt-24 rounded-2xl border border-brand/30 bg-brand/5 p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-text"><Bot className="h-5 w-5" aria-hidden /></span>
        <div className="min-w-0">
          <h2 id="paste-anything-title" className="font-semibold">{tr('migratePaste.title')}</h2>
          <p className="mt-0.5 text-sm text-muted">{tr('migratePaste.intro')}</p>
        </div>
      </div>

      {result && result.ok && (
        <div role="status" className="mt-4 rounded-xl border border-emerald-400/30 bg-emerald-500/5 p-3 text-sm">
          <p className="font-medium">{tr('migratePaste.savedCount', { count: result.added })}</p>
          {result.already > 0 && <p className="text-xs text-muted">{tr('migratePaste.alreadyCount', { count: result.already })}</p>}
          {result.failed > 0 && (
            <ul className="mt-1 space-y-0.5 text-xs text-danger">
              {result.results.filter((r) => r.status === 'failed').map((r) => <li key={r.index}>{r.title}: {r.error}</li>)}
            </ul>
          )}
          <div className="mt-2 flex flex-wrap gap-3 text-xs font-medium text-brand-text">
            <Link href="/dashboard/calendar">{tr('migratePaste.openCalendar')}</Link>
            <Link href="/dashboard/todos">{tr('migratePaste.openTodos')}</Link>
            <Link href="/dashboard/grocery">{tr('migratePaste.openGroceries')}</Link>
          </div>
        </div>
      )}

      <div className="mt-4 space-y-3">
        <label className="block">
          <span className="sr-only">{tr('migratePaste.boxLabel')}</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, PASTE_MAX_CHARS))}
            rows={openByDefault ? 8 : 5}
            placeholder={tr('migratePaste.placeholder')}
            className="w-full rounded-xl border border-border bg-bg p-3 text-sm outline-none focus:border-brand"
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={sort} disabled={!text.trim()} className="btn-cta">
            <Sparkles className="h-4 w-4" aria-hidden /> {tr('migratePaste.sortIt')}
          </button>
          <p className="flex items-center gap-1.5 text-xs text-muted"><ClipboardPaste className="h-3.5 w-3.5" aria-hidden /> {tr('migratePaste.nothingSavedYet')}</p>
        </div>
      </div>

      {error && <p className="mt-3 rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger" role="alert">{error}</p>}

      {rows && rows.length > 0 && (
        <div className="mt-4 space-y-3">
          <p className="text-sm font-medium">
            {tr('migratePaste.foundSummary', { events: counts.event, tasks: counts.task, groceries: counts.grocery })}
          </p>
          <ul className="max-h-[28rem] space-y-1.5 overflow-y-auto">
            {rows.map((row) => {
              const Icon = KIND_ICON[row.kind];
              const needsDay = row.keep && pastedRowToSaveItem(row) === null;
              return (
                <li key={row.id} className={cn('rounded-xl bg-white/5 px-3 py-2 text-xs', !row.keep && 'text-muted')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      checked={row.keep}
                      onChange={(e) => update(row.id, { keep: e.target.checked })}
                      aria-label={tr('migratePaste.keepItem', { title: row.title })}
                    />
                    <Icon className="h-4 w-4 shrink-0 text-brand-text" aria-hidden />
                    <input
                      value={row.title}
                      onChange={(e) => update(row.id, { title: e.target.value })}
                      aria-label={tr('migratePaste.itemTitle')}
                      className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium outline-none focus:border-brand"
                    />
                    <select
                      value={row.kind}
                      onChange={(e) => update(row.id, { kind: e.target.value as PastedKind })}
                      aria-label={tr('migratePaste.itemKind')}
                      className="shrink-0 rounded-lg border border-border bg-bg px-2 py-1 text-xs outline-none focus:border-brand"
                    >
                      {(['event', 'task', 'grocery'] as const).map((k) => <option key={k} value={k}>{tr(KIND_LABEL[k])}</option>)}
                    </select>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 pl-6 text-[11px] text-muted">
                    {row.kind === 'event' && row.startsAt && !row.pickedDay && <span>{fmtDateTime(row.startsAt)}</span>}
                    {row.kind !== 'grocery' && !row.startsAt && row.day && !row.pickedDay && <span>{fmtDate(row.day, 'EEE, MMM d')}</span>}
                    {row.kind === 'grocery' && row.quantity && <span>{tr('migratePaste.quantity', { quantity: row.quantity })}</span>}
                    {row.yearGuessed && <span className="text-amber-600">{tr('migratePaste.checkTheYear')}</span>}
                    {row.needsDate && <span className="text-amber-600">{tr('migratePaste.dateNotRead')}</span>}
                    {row.kind !== 'grocery' && (row.needsDate || needsDay || (row.kind === 'event' && !row.day && !row.startsAt)) && (
                      <label className="inline-flex items-center gap-1">
                        {tr('migratePaste.whichDay')}
                        <input
                          type="date"
                          value={row.pickedDay}
                          onChange={(e) => update(row.id, { pickedDay: e.target.value })}
                          className="rounded-md border border-border bg-bg px-1.5 py-0.5 text-[11px]"
                        />
                      </label>
                    )}
                    {needsDay && <span className="text-danger">{tr('migratePaste.eventNeedsDay')}</span>}
                    {row.intentHref && <Link href={row.intentHref} className="font-medium text-brand-text">{tr('migratePaste.botCanPlanThis')}</Link>}
                    {row.line !== row.title && <span className="truncate" title={row.line}>{tr('migratePaste.fromLine', { line: row.line })}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={save} disabled={pending || count === 0 || blocked} className="btn-cta w-full justify-center">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <CheckSquare className="h-4 w-4" aria-hidden />} {tr('migratePaste.saveCount', { count })}
          </button>
        </div>
      )}
    </section>
  );
}
