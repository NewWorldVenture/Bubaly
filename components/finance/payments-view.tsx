'use client';

import { useMemo, useState } from 'react';
import { History, Search, ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { PageHeader } from '@/components/app/page-header';
import { SkeletonList, EmptyState, ErrorState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import { usd as usdIn, fmtDueDate as fmtDueDateIn } from '@/lib/finance/hub';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { readsHouseholdMoney, transactionsInScope } from '@/lib/finance/household-money';
import { periodWindow } from '@/lib/finance/budget-periods';
import { readAllByIdAsQuery } from '@/lib/supabase/read-all';

type Txn = Tables<'transactions'>;
/** The columns the "this month" tiles are summed from. */
type MonthTxn = Pick<Txn, 'id' | 'type' | 'amount' | 'member_id' | 'date'>;
/** A real ceiling: a month past it is a failed read, never a smaller total. */
const MONTH_TXN_MAX = 50_000;
/** The list's length: the newest transactions, by date. */
const LIST_LIMIT = 500;
const FILTERS = ['all', 'income', 'expense', 'transfer'] as const;

export function PaymentsView() {
  const locale = useLocale();
  const clock = useFamilyClock();
  const { fmtDate } = useFormat();
  const tr = useTranslations();
  // Money and dates follow the reader; the currency stays the money's own.
  const usd = (amount: number) => usdIn(amount, locale.code);
  const fmtDueDate = (iso: string) => fmtDueDateIn(iso, locale.code);
  const { familyId, role, selfMember } = useApp();
  // The held 0514: a parent or adult reads every transaction; anyone else the
  // ones tagged to them, narrowed before the limit so the household's newer
  // spending does not crowd theirs out. With no member record of their own
  // there is nothing of theirs to read.
  const seesAll = readsHouseholdMoney(role);
  const selfId = selfMember?.id ?? null;

  // The FAMILY's month (TIME-003), both ends.
  const thisMonth = periodWindow('monthly', clock.todayKey());
  // The TILES: every transaction dated in the family's month, read whole. They
  // were summed from the list below, the newest 500 by date, where next month's
  // scheduled rows come first: past 500, "Out · this month", the net and the
  // count were part of the month, and Finances said otherwise. Bounded at both
  // ends, narrowed to a member's own as the list is, and paged on the id, so a
  // row written between pages is not counted twice. Past the ceiling the read
  // fails and the page shows its error, not a smaller total.
  const { data: monthRows, loading: monthLoading, error: monthError, stale: monthStale, refresh: refreshMonth } = useRealtimeQuery<MonthTxn>({
    table: 'transactions', familyId, deps: [familyId, role, selfId, thisMonth.from, thisMonth.to],
    fetcher: (sb) => {
      if (!seesAll && !selfId) return Promise.resolve({ data: [] as MonthTxn[], error: null });
      return readAllByIdAsQuery<MonthTxn>((after, limit) => {
        let query = sb.from('transactions').select('id, type, amount, member_id, date')
          .eq('family_id', familyId).gte('date', thisMonth.from).lte('date', thisMonth.to);
        if (!seesAll) query = query.eq('member_id', selfId!);
        if (after) query = query.gt('id', after);
        return query.order('id').limit(limit);
      }, { max: MONTH_TXN_MAX });
    },
  });
  // The LIST: the newest transactions, as the page lists them. Nothing is summed from it.
  const { data: rows, loading, error: readError, stale, refresh } = useRealtimeQuery<Txn>({
    table: 'transactions', familyId, deps: [familyId, role, selfId],
    fetcher: (sb) => {
      if (!seesAll && !selfId) return Promise.resolve({ data: [] as Txn[], error: null });
      const query = sb.from('transactions').select('*').eq('family_id', familyId);
      return (seesAll ? query : query.eq('member_id', selfId!)).order('date', { ascending: false }).limit(LIST_LIMIT);
    },
  });

  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const txns = useMemo(() => transactionsInScope(rows ?? [], role, selfId), [rows, role, selfId]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return txns.filter((t) =>
      (filter === 'all' || t.type === filter) &&
      // The merchant is the name a row shows, so the search finds a row by it too.
      (!s || t.name.toLowerCase().includes(s) || (t.merchant?.toLowerCase().includes(s) ?? false)
        || (t.category?.toLowerCase().includes(s) ?? false)),
    );
  }, [txns, q, filter]);

  const byMonth = useMemo(() => {
    const m = new Map<string, Txn[]>();
    for (const t of filtered) {
      const key = t.date.slice(0, 7);
      const a = m.get(key) ?? []; a.push(t); m.set(key, a);
    }
    return [...m.entries()];
  }, [filtered]);

  // This-month summary from the whole month's read (not the filtered view), so
  // the tiles stay stable while searching.
  const summary = useMemo(() => {
    let income = 0, expense = 0, count = 0;
    for (const t of transactionsInScope(monthRows ?? [], role, selfId)) {
      count++;
      const amt = Math.abs(Number(t.amount));
      if (t.type === 'income') income += amt; else if (t.type === 'expense') expense += amt;
    }
    return { income, expense, net: income - expense, count };
  }, [monthRows, role, selfId]);
  // Either read failing is the page's error: the tiles never stand on part of the month.
  const failed = readError || monthError;

  const monthTotal = (items: Pick<Txn, 'type' | 'amount'>[]) =>
    items.reduce((s, t) => s + (t.type === 'income' ? 1 : -1) * Math.abs(Number(t.amount)), 0);
  // A month heading's total is the month's only when the list holds the month
  // whole. The list is the newest LIST_LIMIT by date, so once it is full its
  // oldest month may be cut short, and summing it gave part of that month as
  // its total (the current month's, beside tiles that said otherwise). This
  // month, unsearched and unfiltered, is totalled from the month's own read,
  // as the tiles are; a month the full list may have cut short shows none.
  const listFull = (rows?.length ?? 0) >= LIST_LIMIT;
  const currentMonth = thisMonth.from.slice(0, 7);
  const unfiltered = !q.trim() && filter === 'all';
  const headingTotal = (month: string, items: Txn[], index: number): number | null => {
    if (month === currentMonth && unfiltered) return monthTotal(transactionsInScope(monthRows ?? [], role, selfId));
    if (listFull && index === byMonth.length - 1) return null;
    return monthTotal(items);
  };

  return (
    <div className="module-page">
      <PageHeader title={tr('payments.paymentHistory')} description={tr('paymentsView.everyTransactionAcrossYourFamily')} />
      {!seesAll && <p className="text-xs text-muted">{tr('householdMoney.onlyYourOwnSpending')}</p>}

      {/* This month at a glance */}
      {/* A +$0.00 is a statement about this family's money, so the whole grid
          waits for a verified read rather than stating a figure it does not
          have. One gate, here — no second placeholder inside the tiles, which
          this gate would make unreachable anyway. */}
      {!loading && !stale && !monthLoading && !monthStale && !failed && <div className="grid-stats">
        {[
          { label: 'In · this month', value: `+${usd(summary.income)}`, icon: '📥', color: 'text-emerald-400' },
          { label: 'Out · this month', value: `-${usd(summary.expense)}`, icon: '📤', color: 'text-fg' },
          { label: 'Net', value: `${summary.net < 0 ? '-' : '+'}${usd(Math.abs(summary.net))}`, icon: '⚖️', color: summary.net < 0 ? 'text-rose-400' : 'text-emerald-400' },
          { label: 'Transactions', value: summary.count, icon: '🧾', color: 'text-brand-text' },
        ].map((s) => (
          <div key={s.label} className="stat-card">
            <span className="text-2xl">{s.icon}</span>
            <div>
              <div className={cn('text-xl font-bold tabular-nums', s.color)}>{s.value}</div>
              <div className="text-[11px] text-muted">{s.label}</div>
            </div>
          </div>
        ))}
      </div>}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-1">
          {FILTERS.map((f) => (
            <button key={f} onClick={() => setFilter(f)}
              className={cn('rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition', filter === f ? 'bg-brand/15 text-brand-text' : 'text-muted hover:bg-elevated hover:text-fg')}>{f}</button>
          ))}
        </div>
        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('payments.searchPayments')}
            className="h-10 w-full rounded-xl border border-border bg-surface/60 pl-9 pr-3 text-sm outline-none focus:border-brand" />
        </div>
      </div>

      {failed ? (
        <ErrorState message={tr('paymentsView.couldNotLoadPayments')} onRetry={() => { void refresh(); void refreshMonth(); }} />
      ) : loading || stale ? <SkeletonList /> : filtered.length === 0 ? (
        <EmptyState icon={History} title={tr('payments.noPayments')} description={q || filter !== 'all' ? 'No transactions match your filters.' : 'Transactions will appear here as they are added.'} />
      ) : (
        <div className="space-y-5">
          {byMonth.map(([month, items], index) => {
            const total = headingTotal(month, items, index);
            return (
            <section key={month}>
              <h2 className="mb-2 flex items-baseline justify-between text-sm font-bold uppercase tracking-wide text-muted">
                <span>{fmtDate(`${month}-01`, 'MMMM yyyy')}</span>
                {total !== null && (
                  <span className={cn('text-xs font-bold normal-case tabular-nums', total < 0 ? 'text-muted' : 'text-emerald-400')}>
                    {total < 0 ? '-' : '+'}{usd(Math.abs(total))}
                  </span>
                )}
              </h2>
              <div className="space-y-1.5">
                {items.map((t) => {
                  const income = t.type === 'income';
                  return (
                    <div key={t.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface/40 px-3 py-2.5">
                      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-lg', income ? 'bg-emerald-500/15 text-emerald-400' : 'bg-elevated text-muted')}>
                        {income ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{t.merchant || t.name}</p>
                        <p className="truncate text-xs text-muted">{fmtDueDate(t.date)}{t.category ? ` · ${t.category}` : ''} · <span className="capitalize">{t.status}</span></p>
                      </div>
                      <p className={cn('text-sm font-bold tabular-nums', income ? 'text-emerald-400' : 'text-fg')}>{income ? '+' : '-'}{usd(Math.abs(Number(t.amount)))}</p>
                    </div>
                  );
                })}
              </div>
            </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
