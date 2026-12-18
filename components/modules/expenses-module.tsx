'use client';

import { useMemo, useState } from 'react';
import { Split, Plus, Trash2, Check, ArrowRight, Scale, Loader2 } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { useAction } from '@/lib/hooks/use-action';
import { createClient } from '@/lib/supabase/client';
import { readAllByIdAsQuery } from '@/lib/supabase/read-all';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { AiInsight } from '@/components/ai/ai-insight';
import { Avatar } from '@/components/ui/avatar';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { useFormat } from '@/components/i18n/use-format';
import {
  usd as usdIn, splitEvenly, memberBalances, settlementSuggestions, summarizeSplits,
  type SplitLike, type ShareLike,
} from '@/lib/finance/splits';
import type { Tables } from '@/lib/database.types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { categoryLabel } from '@/lib/finance/category-label';
import { todayInZone } from '@/lib/schedule/zoned';
import { isManager } from '@/lib/constants/roles';

type SplitRow = Tables<'expense_splits'>;
type Share = Tables<'expense_split_shares'>;

/** A real ceiling for each read: past it the read fails, never a smaller balance. */
const SPLIT_ROWS_MAX = 50_000;
const CATEGORIES = ['Groceries', 'Dining', 'Travel', 'Utilities', 'Entertainment', 'Household', 'Gifts', 'Other'];
const blank = (tz: string) => ({ description: '', amount: '', category: 'Groceries', paid_by: '', spent_on: todayInZone(tz), participants: [] as string[] });

export function ExpensesModule() {
  const { fmtDate } = useFormat();
  const tr = useTranslations();
  // Money follows the reader; the currency stays the money's own.
  const locale = useLocale();
  const usd = (cents: number) => usdIn(cents, locale.code);
  const { familyId, userId, members, family, role, selfMember } = useApp();
  // 0481 refuses a caregiver every share write: expense_split_shares_insert,
  // _update and _delete all exclude 'caregiver'. A split a caregiver started was
  // rolled back with an RLS error, and a settle came back "not saved", on every
  // try. So the screen offers a caregiver only reading the household's splits:
  // no Split, no Settle, no Trash. (Whether a caregiver should settle a share
  // they owe or paid is the owner's call on that policy.)
  const writesShares = role !== 'caregiver';
  // Deleting a split is a share delete too: its shares go with it
  // (expense_split_shares.split_id is ON DELETE CASCADE). 0481 lets a share be
  // deleted only by a manager or by the member who created its split
  // (expense_split_shares_delete), but still lets any member but a guest
  // delete the split itself, so the cascade did for a caregiver, a teen or a
  // child what 0481 refuses them directly. The Trash follows the share rule.
  // (Narrowing expense_splits to match is the owner's SQL.)
  const removesSplit = (sp: SplitRow) => writesShares && (isManager(role) || sp.created_by === userId);
  // Settling is a share update, and 0481's expense_split_shares_update lets a
  // member who is not a manager settle only their own share, or a share of a
  // split they created or paid. A teen or a child was offered the toggle on
  // every share, and one on anyone else's came back "not saved" on every try.
  // The toggle follows that rule; any other share reads as it does for a
  // caregiver.
  const settlesShare = (sp: SplitRow, s: Share) => writesShares && (isManager(role)
    || s.member_id === selfMember?.id || sp.created_by === userId || sp.paid_by === selfMember?.id);
  const { success, error: toastError } = useToast();
  const { run, isPending } = useAction({ onError: (e) => toastError(describeDbError(e)) });
  const [saving, setSaving] = useState(false);
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const memberName = (id: string | null) => (id ? memberById.get(id)?.display_name ?? 'Member' : '—');

  // Both reads are SUMMED into "Settle up" and "Outstanding", so both are read
  // whole. One unpaged select each came back as at most 1,000 rows (PostgREST's
  // db-max-rows, no signal): past that an arbitrary subset of shares was summed,
  // and a share whose split had dropped off the splits read had no payer, so an
  // old unsettled debt left "Settle up" while still counting in "Outstanding".
  // Paged on the id, not offsets, so a share settled between two pages is not
  // read twice (readAllById); past the ceiling the read fails and the module
  // shows its error state instead of transfers built on part of the ledger.
  const { data: splits, loading: splitsLoading, error: splitsError, refresh: refreshSplits } = useRealtimeQuery<SplitRow>({
    table: 'expense_splits', familyId, deps: [familyId],
    fetcher: (sb) => readAllByIdAsQuery<SplitRow>((after, limit) => {
      let q = sb.from('expense_splits').select('*').eq('family_id', familyId);
      if (after) q = q.gt('id', after);
      return q.order('id').limit(limit);
    }, { max: SPLIT_ROWS_MAX }),
  });
  const { data: shares, loading: sharesLoading, error: sharesError, refresh: refreshShares } = useRealtimeQuery<Share>({
    table: 'expense_split_shares', familyId, deps: [familyId],
    fetcher: (sb) => readAllByIdAsQuery<Share>((after, limit) => {
      let q = sb.from('expense_split_shares').select('*').eq('family_id', familyId);
      if (after) q = q.gt('id', after);
      return q.order('id').limit(limit);
    }, { max: SPLIT_ROWS_MAX }),
  });

  const loading = splitsLoading || sharesLoading;
  const error = splitsError || sharesError;
  const refresh = () => { void refreshSplits(); void refreshShares(); };
  // Neither table is in the realtime publication (lib/realtime/published-tables.ts),
  // so no event ever brings this page's own write back: a saved split, a
  // settle and a delete each re-read what they changed, or the screen kept
  // showing the ledger as it was until a reload.
  const reread = () => Promise.all([refreshSplits(), refreshShares()]);

  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);

  // Read in id order; listed newest spend first, as the read used to order them.
  const allSplits = useMemo(
    () => [...(splits ?? [])].sort((a, b) => b.spent_on.localeCompare(a.spent_on) || b.id.localeCompare(a.id)),
    [splits],
  );
  const allShares = useMemo(() => shares ?? [], [shares]);
  const sharesBySplit = useMemo(() => {
    const m = new Map<string, Share[]>();
    for (const s of allShares) { const a = m.get(s.split_id) ?? []; a.push(s); m.set(s.split_id, a); }
    return m;
  }, [allShares]);

  const net = useMemo(
    () => memberBalances(allSplits as SplitLike[], allShares as ShareLike[]),
    [allSplits, allShares],
  );
  const transfers = useMemo(() => settlementSuggestions(net), [net]);
  const summary = useMemo(() => summarizeSplits(allSplits as SplitLike[], allShares as ShareLike[]), [allSplits, allShares]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!form || !form.description.trim()) return toastError(tr('expensesModule.addADescription'));
    if (form.description.trim().length > 120) return toastError(tr('validation.descriptionTooLong', { max: 120 }));
    const parsed = parseFloat(form.amount || '0');
    if (!Number.isFinite(parsed) || parsed <= 0) return toastError(tr('expensesModule.enterAValidAmountGreater'));
    const totalCents = Math.round(parsed * 100);
    const participants = form.participants.length ? form.participants : members.map((m) => m.id);
    if (participants.length === 0) return toastError(tr('expensesModule.addAFamilyMemberFirst'));

    setSaving(true);
    const supabase = createClient();
    try {
      const { data: split, error } = await supabase.from('expense_splits').insert({
        family_id: familyId,
        description: form.description.trim(),
        total_cents: totalCents,
        category: form.category,
        paid_by: form.paid_by || null,
        spent_on: form.spent_on,
        created_by: userId,
      }).select('id').single();
      if (error || !split) { toastError(describeDbError(error)); return; }

      const shareMap = splitEvenly(totalCents, participants);
      const rows = [...shareMap.entries()].map(([member_id, share_cents]) => ({
        family_id: familyId, split_id: split.id, member_id, share_cents,
        settled: member_id === form.paid_by, // payer's own share starts settled
      }));
      const { error: sErr } = await supabase.from('expense_split_shares').insert(rows);
      if (sErr) {
        // Roll back the orphaned split so we never leave a parent without shares.
        // The delete's result is read, because that sentence is a promise this
        // code could not keep: a refused rollback leaves exactly the split with
        // no shares it says never happens, and said nothing.
        // A refused rollback is also no error and zero rows, which is the same
        // orphan and said nothing either. Audit C1-S9-82.
        const { data: rolledBack, error: rollbackError } = await supabase.from('expense_splits').delete().eq('id', split.id).eq('family_id', familyId).select('id');
        if (rollbackError) console.error('[expenses] split rollback failed; a split without shares remains', { splitId: split.id, error: rollbackError });
        else if (wroteNoRows(rolledBack)) console.error('[expenses] split rollback matched no row; a split without shares remains', { splitId: split.id });
        toastError(describeDbError(sErr));
        return;
      }
      success(tr('expensesModule.expenseSplit'));
      setForm(null);
      await reread();
    } catch (err) {
      toastError(describeDbError(err));
    } finally {
      setSaving(false);
    }
  }

  function toggleSettled(s: Share) {
    return run(`settle:${s.id}`, async () => {
      // Under RLS a refused row comes back with no error and zero rows. Audit C1-S9-82.
      const { data: toggled, error } = await createClient().from('expense_split_shares')
        .update({ settled: !s.settled, settled_at: !s.settled ? new Date().toISOString() : null })
        .eq('id', s.id).eq('family_id', familyId).select('id');
      if (error) throw error;
      if (wroteNoRows(toggled)) { toastError(tr('errors.thatChangeWasNotSaved')); return; }
      await refreshShares();
    });
  }

  function removeSplit(id: string) {
    if (!confirm(tr('expensesModule.deleteThisExpenseAndIts'))) return;
    return run(`remove:${id}`, async () => {
      const { data: removed, error } = await createClient().from('expense_splits').delete().eq('id', id).eq('family_id', familyId).select('id');
      if (error) throw error;
      if (wroteNoRows(removed)) { toastError(tr('errors.thatChangeWasNotSaved')); return; }
      success(tr('expensesModule.deleted'));
      // Its shares go with it (ON DELETE CASCADE), so both lists are re-read.
      await reread();
    });
  }

  function toggleParticipant(id: string) {
    if (!form) return;
    const has = form.participants.includes(id);
    setForm({ ...form, participants: has ? form.participants.filter((x) => x !== id) : [...form.participants, id] });
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={tr('expensesModule.couldNotLoadSharedExpenses')} onRetry={refresh} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-base font-semibold"><Split className="h-4 w-4 text-brand-text" /> {tr('expenses.expenseSplitting')}</h1>
        <div className="flex items-center gap-2">
          <AiInsight kind="expenses" />
          {writesShares && <Button onClick={() => setForm(blank(family?.timezone ?? 'UTC'))}><Plus className="h-4 w-4" /> {tr('expenses.splitAnExpense')}</Button>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-surface/40 p-4"><p className="text-xs text-muted">{tr('expenses.expenses')}</p><p className="text-xl font-bold">{summary.count}</p></div>
        <div className="rounded-2xl border border-border bg-surface/40 p-4"><p className="text-xs text-muted">{tr('expenses.totalSplit')}</p><p className="text-xl font-bold">{usd(summary.totalCents)}</p></div>
        <div className="rounded-2xl border border-border bg-surface/40 p-4"><p className="text-xs text-muted">{tr('expenses.outstanding')}</p><p className="text-xl font-bold">{usd(summary.unsettledCents)}</p></div>
      </div>

      {/* Settle up */}
      {transfers.length > 0 && (
        <div className="rounded-2xl border border-brand/20 bg-brand/5 p-4">
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold"><Scale className="h-4 w-4 text-brand-text" /> {tr('expenses.settleUp')}</p>
          <ul className="space-y-1 text-sm">
            {transfers.map((t, i) => (
              <li key={i} className="flex items-center gap-2">
                <Avatar name={memberName(t.from)} size={22} /> <span className="font-medium">{memberName(t.from)}</span>
                <ArrowRight className="h-3.5 w-3.5 text-muted" />
                <Avatar name={memberName(t.to)} size={22} /> <span className="font-medium">{memberName(t.to)}</span>
                <span className="ml-auto font-semibold">{usd(t.cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Splits */}
      <div className="space-y-2">
        {allSplits.length === 0 ? (
          <EmptyState icon={Split} title={tr('expenses.noSharedExpensesYet')} description={tr('expensesModule.splitABillOrPurchase')} />
        ) : allSplits.map((sp) => {
          const sh = sharesBySplit.get(sp.id) ?? [];
          return (
            <div key={sp.id} className="rounded-xl border border-border bg-surface/40 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">{sp.description} <span className="text-muted">· {usd(sp.total_cents)}</span></p>
                  <p className="text-xs text-muted">{categoryLabel(tr, sp.category)} {tr('expenses.paidBy')} {memberName(sp.paid_by)} · {fmtDate(sp.spent_on)}</p>
                </div>
                {removesSplit(sp) && (
                  <button onClick={() => removeSplit(sp.id)} disabled={isPending(`remove:${sp.id}`)} className="text-muted transition hover:text-danger disabled:opacity-50" aria-label={tr('expenses.delete')}>
                    {isPending(`remove:${sp.id}`) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  </button>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {sh.map((s) => !settlesShare(sp, s) ? (
                  <span key={s.id} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${s.settled ? 'bg-success/15 text-success' : 'bg-border/40 text-muted'}`}>
                    {s.settled && <Check className="h-3 w-3" />} {memberName(s.member_id)} {usd(s.share_cents)}
                  </span>
                ) : (
                  <button
                    key={s.id}
                    onClick={() => toggleSettled(s)}
                    disabled={isPending(`settle:${s.id}`)}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs transition disabled:opacity-60 ${s.settled ? 'bg-success/15 text-success' : 'bg-border/40 text-muted hover:bg-border/70'}`}
                    title={s.settled ? tr('dialogTitle.settledClickToUnsettle') : tr('dialogTitle.markSettled')}
                  >
                    {isPending(`settle:${s.id}`) ? <Loader2 className="h-3 w-3 animate-spin" /> : s.settled && <Check className="h-3 w-3" />} {memberName(s.member_id)} {usd(s.share_cents)}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {form && (
        <Modal open onClose={() => setForm(null)} title={tr('expenses.splitAnExpense')}>
          <form onSubmit={save} className="space-y-3">
            <Field label={tr('expenses.description')}>{(id) => <Input id={id} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={tr('expenses.dinnerGroceries')} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('expenses.amount')}>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" min="0" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}</Field>
              <Field label={tr('expenses.date')}>{(id) => <Input id={id} type="date" value={form.spent_on} onChange={(e) => setForm({ ...form, spent_on: e.target.value })} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('expenses.category')}>{(id) => <Select id={id} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(tr, c)}</option>)}</Select>}</Field>
              <Field label={tr('expenses.paidBy')}>{(id) => <Select id={id} value={form.paid_by} onChange={(e) => setForm({ ...form, paid_by: e.target.value })}><option value="">{tr('expenses.select')}</option>{members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select>}</Field>
            </div>
            <Field label={tr('expenses.splitBetweenDefaultEveryone')}>
              {() => (
                <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                  {members.map((m) => {
                    const on = form.participants.includes(m.id);
                    return (
                      <button type="button" key={m.id} onClick={() => toggleParticipant(m.id)}
                        className={`rounded-full px-2.5 py-1 text-xs ${on ? 'bg-brand text-white' : 'bg-border/40 text-muted hover:bg-border/70'}`}>
                        {m.display_name}
                      </button>
                    );
                  })}
                </div>
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>{tr('expenses.cancel')}</Button>
              <Button type="submit" loading={saving}>{tr('expenses.splitIt')}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
