'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Gift, Plus, Pencil, Trash2, Coins, Trophy, Check, X, Clock,
  Sparkles, History,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { readAllByIdAsQuery } from '@/lib/supabase/read-all';
import { describeDbError } from '@/lib/supabase/errors';
import { isManager } from '@/lib/constants/roles';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { cn } from '@/lib/utils/cn';
import {
  computeBalances, canAfford, REDEMPTION_STATUS_LABELS,
  type AssignmentLike, type RedemptionLike,
} from '@/lib/rewards/points';
import type { Tables, RedemptionStatus } from '@/lib/database.types';
import { requestRedemptionAction, decideRedemptionAction, type RedemptionDecision } from '@/app/(app)/dashboard/rewards/actions';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useConfirm } from '@/components/ui/confirm';

type Reward = Tables<'rewards'>;
type Redemption = Tables<'reward_redemptions'>;
type Assignment = Tables<'chore_assignments'>;

const STATUS_STYLES: Record<RedemptionStatus, string> = {
  requested: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  approved: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  fulfilled: 'text-blue-300 bg-blue-500/10 border-blue-500/30',
  rejected: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
};

const blankReward = { id: '', title: '', description: '', cost_points: 100 };

/**
 * The ledger is read whole, to a ceiling that is an error rather than a cut.
 * Balances are sums, and a sum over a prefix is a wrong number presented as a
 * right one: one unpaged select stopped at db-max-rows (1,000) in no particular
 * order, so a family past a thousand approved chores saw balances short of what
 * 0439's guard sums — "Not enough points" on a reward the database would
 * allow, and Approve disabled for the parent.
 */
const LEDGER_MAX = 50_000;

export function RewardsModule() {
  const t = useTranslations();
  const askConfirm = useConfirm();
  const { familyId, userId, members, selfMember, role } = useApp();
  const { success, error: toastError } = useToast();
  const canManage = isManager(role);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(blankReward);
  const [busy, setBusy] = useState<string | null>(null);
  const pendingWrite = useRef(false);
  const [readbackBlocked, setReadbackBlocked] = useState(false);
  const deferredCompletion = useRef<(() => void) | null>(null);
  const formEpoch = useRef(0);
  const renderedFormEpoch = formEpoch.current;
  const mounted = useRef(true);
  const saving = busy === 'catalog';
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const { data: rewards, loading, error, stale, refreshAndConfirm: confirmRewards } = useRealtimeQuery<Reward>({
    table: 'rewards', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('rewards').select('*').eq('family_id', familyId).order('cost_points'),
  });
  const { data: assignments, loading: assignmentsLoading, error: assignmentsError, stale: assignmentsStale, refreshAndConfirm: confirmAssignments } = useRealtimeQuery<Assignment>({
    table: 'chore_assignments', familyId, deps: [familyId],
    // Paged on the id, not on offsets: the balances below are SUMS, and an
    // offset read repeats a row when one is written between its pages (see
    // readAllById). A chore approved mid-read counted an old one twice.
    fetcher: (sb) => readAllByIdAsQuery<Assignment>((after, limit) => {
      let q = sb.from('chore_assignments').select('*').eq('family_id', familyId).eq('status', 'approved');
      if (after) q = q.gt('id', after);
      return q.order('id').limit(limit);
    }, { max: LEDGER_MAX }),
  });
  const { data: redemptions, loading: redemptionsLoading, error: redemptionsError, stale: redemptionsStale, refreshAndConfirm: confirmRedemptions } = useRealtimeQuery<Redemption>({
    table: 'reward_redemptions', familyId, deps: [familyId],
    // The same: a new request, which spends nothing, landing between two pages
    // made an old approved redemption subtract a second time. Read in id order,
    // shown newest first below.
    fetcher: (sb) => readAllByIdAsQuery<Redemption>((after, limit) => {
      let q = sb.from('reward_redemptions').select('*').eq('family_id', familyId);
      if (after) q = q.gt('id', after);
      return q.order('id').limit(limit);
    }, { max: LEDGER_MAX }),
  });

  const memberName = (id: string | null) => members.find((m) => m.id === id)?.display_name ?? null;

  const balances = useMemo(() => computeBalances(
    members.map((m) => m.id),
    (assignments ?? []).map<AssignmentLike>((a) => ({ member_id: a.member_id, status: a.status, points_awarded: a.points_awarded })),
    (redemptions ?? []).map<RedemptionLike>((r) => ({ member_id: r.member_id, cost_points: r.cost_points, status: r.status })),
  ), [members, assignments, redemptions]);
  const balanceByMember = useMemo(() => new Map(balances.map((b) => [b.memberId, b])), [balances]);
  const selfBalance = selfMember ? balanceByMember.get(selfMember.id) : undefined;

  const newestFirst = useMemo(() => [...(redemptions ?? [])]
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || b.id.localeCompare(a.id)), [redemptions]);
  const pending = useMemo(() => newestFirst.filter((r) => r.status === 'requested'), [newestFirst]);
  const history = useMemo(() => newestFirst.filter((r) => r.status !== 'requested').slice(0, 12), [newestFirst]);

  const sortedBalances = useMemo(() => [...balances].sort((a, b) => b.available - a.available), [balances]);
  const readError = error || assignmentsError || redemptionsError;
  const verified = !readbackBlocked && !readError && !loading && !assignmentsLoading && !redemptionsLoading
    && !stale && !assignmentsStale && !redemptionsStale;
  // A queued callback must use the current read status and ledger, including
  // after a failed refresh has removed its original button from the screen.
  const current = useRef({ verified, rewards, redemptions, balanceByMember });
  current.current = { verified, rewards, redemptions, balanceByMember };
  const canWrite = () => mounted.current && current.current.verified && !pendingWrite.current;
  const refreshRewards = async () => (await confirmRewards()).ok;
  const refreshLedger = async () => (await Promise.all([confirmAssignments(), confirmRedemptions()])).every(result => result.ok);
  const retry = async () => {
    if (!mounted.current || pendingWrite.current) return;
    pendingWrite.current = true;
    setBusy('readback');
    try {
      const confirmed = (await Promise.all([confirmRewards(), confirmAssignments(), confirmRedemptions()])).every(result => result.ok);
      if (!mounted.current) return;
      setReadbackBlocked(!confirmed);
      if (confirmed) {
        const complete = deferredCompletion.current;
        deferredCompletion.current = null;
        complete?.();
      }
    } finally {
      pendingWrite.current = false;
      if (mounted.current) setBusy(null);
    }
  };

  async function mutate(id: string, write: () => PromiseLike<{ error: unknown }>, refresh: () => Promise<boolean>, message: string, complete?: () => void) {
    if (!canWrite()) return;
    pendingWrite.current = true;
    setBusy(id);
    try {
      const { error: err } = await write();
      if (err) throw err;
      if (!mounted.current) return;
      // Rewards and redemptions are not published through Realtime. Keep
      // conflicting actions disabled until their required reads have settled.
      const confirmed = await refresh();
      if (!mounted.current) return;
      setReadbackBlocked(!confirmed);
      const finish = () => { success(message); complete?.(); };
      if (confirmed) finish();
      else deferredCompletion.current = finish;
    } catch (err) {
      if (mounted.current) toastError(describeDbError(err));
    } finally {
      pendingWrite.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  // ── Reward CRUD ───────────────────────────────────────────
  function openNew() { if (!canManage || !canWrite()) return; formEpoch.current += 1; setForm(blankReward); setModalOpen(true); }
  function openEdit(r: Reward) { if (!canManage || !canWrite()) return; formEpoch.current += 1; setForm({ id: r.id, title: r.title, description: r.description ?? '', cost_points: r.cost_points }); setModalOpen(true); }
  function retireForm() { formEpoch.current += 1; setModalOpen(false); }
  function closeModal() { if (!pendingWrite.current) retireForm(); }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage || !canWrite() || !modalOpen || formEpoch.current !== renderedFormEpoch) return;
    if (!form.title.trim()) { toastError(t('rewardsModule.titleIsRequired')); return; }
    if (form.cost_points < 0) { toastError(t('rewardsModule.costMustBe0Or')); return; }
    const fields = { title: form.title.trim(), description: form.description.trim() || null, cost_points: Math.round(form.cost_points) };
    await mutate('catalog', () => form.id
      ? createClient().from('rewards').update(fields).eq('id', form.id).eq('family_id', familyId).select('id').single()
      : createClient().from('rewards').insert({ ...fields, family_id: familyId, created_by: userId }).select('id').single(),
    refreshRewards, form.id ? 'Reward updated' : 'Reward added', retireForm);
  }

  async function remove(r: Reward) {
    if (!canManage || !canWrite()) return;
    if (!(await askConfirm({ title: t('confirm.deleteNamed', { name: r.title }), body: t('confirm.cannotBeUndone') }))) return;
    await mutate(r.id, () => createClient().from('rewards').delete().eq('id', r.id).eq('family_id', familyId).select('id').single(), refreshRewards, t('rewardsModule.rewardDeleted'));
  }

  // ── Redemption flow ───────────────────────────────────────
  // Through the server action, which resolves the role from the session and
  // reads the title and cost from the reward. This used to insert directly and
  // let the CLIENT decide `status`, `decided_by` and `cost_points` — so anyone
  // who could edit the request could grant themselves a reward at any price.
  async function requestReward(r: Reward, forMemberId: string) {
    if (!canWrite() || (!canManage && forMemberId !== selfMember?.id)) return;
    const reward = current.current.rewards.find(row => row.id === r.id);
    if (!reward || !canAfford(current.current.balanceByMember.get(forMemberId), reward.cost_points)) return;
    const instant = canManage && forMemberId === selfMember?.id;
    await mutate(reward.id, async () => {
      const result = await requestRedemptionAction({ rewardId: reward.id, forMemberId });
      return { error: result.ok ? null : new Error(result.error) };
    }, refreshLedger, instant ? 'Reward redeemed' : 'Redemption requested');
  }

  async function decide(red: Redemption, status: RedemptionDecision) {
    if (!canManage || !canWrite()) return;
    const redemption = current.current.redemptions.find(row => row.id === red.id);
    if (!redemption) return;
    if (status === 'fulfilled' ? redemption.status !== 'approved'
      : redemption.status !== 'requested' || (status !== 'approved' && status !== 'rejected')) return;
    if (status === 'approved' && !canAfford(current.current.balanceByMember.get(redemption.member_id), redemption.cost_points)) return;
    await mutate(redemption.id, async () => {
      const result = await decideRedemptionAction({ id: redemption.id, decision: status });
      return { error: result.ok ? null : new Error(result.error) };
    }, refreshLedger, status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Marked fulfilled');
  }

  if (readError || readbackBlocked) return <ErrorState message={readError || t('rewardsModule.dataUnavailable')} onRetry={retry} />;
  if (!verified) return <SkeletonList count={5} />;

  return (
    <div>
      <PageHeader
        title={t('rewards.rewardsAllowance')}
        description={t('rewardsModule.turnChorePointsIntoRewards')}
        action={
          <div className="flex items-center gap-2">
            <AiInsight kind="rewards" iconOnly />
            {canManage && <Button onClick={openNew} disabled={busy !== null} className="gap-1.5"><Plus className="h-4 w-4" /> {t('rewards.addReward')}</Button>}
          </div>
        }
      />

      {/* Balances leaderboard */}
      <div className="rounded-2xl bg-surface/50 border border-border p-5 mb-6">
        <h2 className="text-sm font-semibold text-fg uppercase tracking-wider mb-4 flex items-center gap-2">
          <Trophy className="h-4 w-4 text-amber-400" /> {t('rewards.pointsLeaderboard')}
        </h2>
        {sortedBalances.length === 0 ? (
          <p className="text-muted text-sm">{t('rewards.noFamilyMembersYet')}</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {sortedBalances.map((b, i) => {
              const m = members.find((mm) => mm.id === b.memberId);
              if (!m) return null;
              return (
                <div key={b.memberId} className={cn('rounded-xl border p-4 text-center', i === 0 && b.available > 0 ? 'border-amber-500/40 bg-amber-500/[0.04]' : 'border-border bg-surface/40')}>
                  <div className="flex justify-center mb-2 relative">
                    <Avatar name={m.display_name} size={40} />
                    {i === 0 && b.available > 0 && <Trophy className="h-4 w-4 text-amber-400 absolute -top-1 -right-1" />}
                  </div>
                  <div className="text-sm font-medium text-fg truncate">{m.display_name}</div>
                  <div className="mt-1 text-2xl font-bold text-amber-400 tabular-nums flex items-center justify-center gap-1">
                    <Coins className="h-4 w-4" />{b.available}
                  </div>
                  <div className="text-[11px] text-muted mt-0.5">{b.earned} {t('rewards.earned')} {b.spent} spent</div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Pending approvals (managers) */}
      {canManage && pending.length > 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5 mb-6">
          <h2 className="text-sm font-semibold text-amber-400 uppercase tracking-wider mb-4 flex items-center gap-2">
            <Clock className="h-4 w-4" /> {t('rewards.pendingApprovals')}{pending.length})
          </h2>
          <div className="space-y-2">
            {pending.map((red) => {
              const bal = balanceByMember.get(red.member_id);
              const affordable = canAfford(bal, red.cost_points);
              return (
                <div key={red.id} className="flex items-center gap-3 rounded-xl bg-surface/50 border border-border px-3 py-2.5">
                  <Avatar name={memberName(red.member_id) ?? '?'} size={28} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-fg truncate">{memberName(red.member_id)} wants {red.reward_title}</div>
                    <div className="text-xs text-muted">
                      {red.cost_points} {t('rewards.pts')} {affordable ? `${bal?.available} available` : <span className="text-rose-400">{t('rewards.notEnoughPoints')}{bal?.available ?? 0})</span>}
                    </div>
                  </div>
                  <button onClick={() => decide(red, 'approved')} disabled={busy !== null || !affordable}
                    className="inline-flex h-8 px-3 items-center justify-center gap-1 rounded-lg border border-emerald-500/50 text-emerald-300 text-xs font-medium hover:bg-emerald-500/10 disabled:opacity-40 coarse:min-h-11">
                    <Check className="h-3.5 w-3.5" /> {t('rewards.approve')}
                  </button>
                  <button onClick={() => decide(red, 'rejected')} disabled={busy !== null}
                    className="inline-flex h-8 px-3 items-center justify-center gap-1 rounded-lg border border-rose-500/50 text-rose-300 text-xs font-medium hover:bg-rose-500/10 disabled:opacity-40 coarse:min-h-11">
                    <X className="h-3.5 w-3.5" /> {t('rewards.reject')}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Rewards catalog */}
      <h2 className="text-sm font-semibold text-fg uppercase tracking-wider mb-3 flex items-center gap-2">
        <Gift className="h-4 w-4 text-brand-text" /> {t('rewards.rewardsCatalog')}
      </h2>
      {(rewards ?? []).length === 0 ? (
        <EmptyState icon={Gift} title={t('rewards.noRewardsYet')}
          description={canManage ? t('uiText.addRewardsKidsCanRedeemWithThe') : t('uiText.noRewardsHaveBeenAddedYet')}
          action={canManage && <Button onClick={openNew} disabled={busy !== null} className="gap-1.5"><Plus className="h-4 w-4" /> {t('rewards.addReward')}</Button>} />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {(rewards ?? []).map((r) => {
            const affordableForSelf = canAfford(selfBalance, r.cost_points);
            return (
              <div key={r.id} className="rounded-2xl border border-border bg-surface/50 p-5 flex flex-col">
                <div className="flex items-start justify-between gap-2">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand/10 text-brand-text flex-shrink-0">
                    <Gift className="h-5 w-5" />
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-1">
                      <button onClick={() => openEdit(r)} disabled={busy !== null} aria-label={t('rewards.edit')} className="p-1.5 rounded-lg text-muted hover:text-fg hover:bg-elevated"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => remove(r)} disabled={busy !== null} aria-label={t('rewards.delete')} className="p-1.5 rounded-lg text-muted hover:text-rose-400 hover:bg-elevated"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  )}
                </div>
                <div className="mt-3 font-semibold text-fg">{r.title}</div>
                {r.description && <p className="mt-1 text-sm text-muted flex-1">{r.description}</p>}
                <div className="mt-3 flex items-center gap-1.5 text-amber-400 font-bold">
                  <Coins className="h-4 w-4" /> {r.cost_points} pts
                </div>
                <div className="mt-3">
                  {selfMember && (selfMember.role === 'child' || selfMember.role === 'teen') ? (
                    <Button onClick={() => requestReward(r, selfMember.id)} disabled={busy !== null || !affordableForSelf}
                      variant={affordableForSelf ? 'primary' : 'outline'} className="w-full gap-1.5">
                      <Sparkles className="h-4 w-4" /> {affordableForSelf ? 'Redeem' : 'Not enough points'}
                    </Button>
                  ) : canManage ? (
                    <RedeemForMember reward={r} onRedeem={requestReward} members={members} balanceByMember={balanceByMember} busy={busy !== null} />
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* History */}
      {history.length > 0 && (
        <div className="mt-8">
          <h2 className="text-sm font-semibold text-fg uppercase tracking-wider mb-3 flex items-center gap-2">
            <History className="h-4 w-4 text-muted" /> {t('rewards.recentRedemptions')}
          </h2>
          <div className="space-y-1.5">
            {history.map((red) => (
              <div key={red.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface/40 px-3 py-2 text-sm">
                <Avatar name={memberName(red.member_id) ?? '?'} size={22} />
                <span className="text-fg/90 truncate">{memberName(red.member_id)} · {red.reward_title}</span>
                <span className="text-muted ml-auto tabular-nums">{red.cost_points} pts</span>
                <span className={cn('text-[10px] uppercase tracking-wide rounded border px-1.5 py-0.5', STATUS_STYLES[red.status])}>
                  {REDEMPTION_STATUS_LABELS[red.status]}
                </span>
                {canManage && red.status === 'approved' && (
                  <button onClick={() => decide(red, 'fulfilled')} disabled={busy !== null}
                    className="text-xs font-medium text-blue-300 hover:underline">{t('rewards.markFulfilled')}</button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Reward modal */}
      <Modal open={modalOpen} onClose={closeModal} title={form.id ? t('dialogTitle.editReward') : t('dialogTitle.addReward')}>
        <form onSubmit={save} className="space-y-4">
          <Field label={t('rewards.reward')} required>
            {(id) => <Input id={id} value={form.title} disabled={saving} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder={t('rewards.eGMovieNightPick')} autoFocus />}
          </Field>
          <Field label={t('rewards.description')}>
            {(id) => <Textarea id={id} value={form.description} disabled={saving} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder={t('rewards.whatDoesThisRewardInclude')} />}
          </Field>
          <Field label={t('rewards.costPoints')} required>
            {(id) => <Input id={id} type="number" min={0} step={5} value={form.cost_points} disabled={saving} onChange={(e) => setForm((f) => ({ ...f, cost_points: Number(e.target.value) }))} />}
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" disabled={saving} onClick={closeModal}>{t('rewards.cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save changes' : 'Add reward'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/** Manager control to redeem a reward on behalf of a child/teen. */
function RedeemForMember({ reward, onRedeem, members, balanceByMember, busy }: {
  reward: Reward;
  onRedeem: (r: Reward, memberId: string) => void;
  members: Tables<'family_members'>[];
  balanceByMember: Map<string, { available: number }>;
  busy: boolean;
}) {
  const t = useTranslations();
  const kids = members.filter((m) => m.role === 'child' || m.role === 'teen');
  const [memberId, setMemberId] = useState<string>(kids[0]?.id ?? '');
  if (kids.length === 0) return null;
  const bal = balanceByMember.get(memberId);
  const affordable = !!bal && bal.available >= reward.cost_points;
  return (
    <div className="flex gap-2">
      <select aria-label={t('fieldName.familyMember')} value={memberId} onChange={(e) => setMemberId(e.target.value)}
        className="h-9 flex-1 min-w-0 rounded-lg bg-surface/60 border border-border px-2 text-sm text-fg focus-ring">
        {kids.map((k) => <option key={k.id} value={k.id}>{k.display_name}</option>)}
      </select>
      <Button onClick={() => onRedeem(reward, memberId)} disabled={busy || !affordable} variant={affordable ? 'primary' : 'outline'} size="sm" className="gap-1">
        <Sparkles className="h-3.5 w-3.5" /> {t('rewards.redeem')}
      </Button>
    </div>
  );
}
