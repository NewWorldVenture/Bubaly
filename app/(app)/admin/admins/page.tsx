import type { Metadata } from 'next';
import { getTranslations } from '@/lib/i18n/server';
import Link from 'next/link';
import {
  Activity, ArrowRight, ClipboardList, KeyRound, Plus,
  Shield, ShieldCheck, UserCog, UserPlus, Users,
} from 'lucide-react';
import { createServiceClient } from '@/lib/supabase/server';
import { settle, settleAll } from '@/lib/supabase/settle';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { FilterForm, FilterSelect, FilterSearchInput } from '@/components/admin/filter-bar';
import { AdminRowActions } from '@/components/admin/admin-row-actions';
import { StatusDonut } from '@/components/admin/status-donut';
import { fmtDate } from '@/lib/utils/format';
import { InviteAdminButton } from '@/components/admin/invite-admin-button';

export const metadata: Metadata = { title: 'Admin Management', robots: { index: false } };
export const dynamic = 'force-dynamic';

const PAGE_SIZE = 12;

async function ReadFailure() {
  const tr = await getTranslations();
  return (
    <div className="module-page">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{tr('admins.admin')}</h1>
      <ErrorState message={tr('admins.couldNotLoadAdministratorsFrom')} />
      <Link href="/admin/admins" className="text-sm font-medium text-brand-text underline">{tr('admins.refreshAdministrators')}</Link>
    </div>
  );
}

// `labelKey`, not `label`: two of these were catalogue keys sitting in a field
// rendered verbatim, so the tab bar read "admins.rolesPermissions".
const TABS = [
  { key: 'users',    labelKey: 'admins.tab.users' },
  { key: 'roles',    labelKey: 'admins.rolesPermissions' },
  { key: 'requests', labelKey: 'admins.accessRequests' },
  { key: 'activity', labelKey: 'admins.tab.activity' },
  { key: 'settings', labelKey: 'admins.tab.settings' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

const ROLE_META: Record<string, { label: string; color: string; donutColor: string; badge: 'brand' | 'success' | 'warning' | 'neutral' | 'danger' }> = {
  super_administrator: { label: 'Super Administrator', color: 'text-violet-400 bg-violet-500/15', donutColor: '#a78bfa', badge: 'brand' },
  administrator:       { label: 'Administrator',       color: 'text-blue-400   bg-blue-500/15',   donutColor: '#60a5fa', badge: 'brand' },
  content_manager:     { label: 'Content Manager',     color: 'text-emerald-400 bg-emerald-500/15', donutColor: '#34d399', badge: 'success' },
  billing_manager:     { label: 'Billing Manager',     color: 'text-yellow-400 bg-yellow-500/15', donutColor: '#fbbf24', badge: 'warning' },
  moderator:           { label: 'Moderator',           color: 'text-orange-400 bg-orange-500/15', donutColor: '#fb923c', badge: 'warning' },
  viewer:              { label: 'Viewer',              color: 'text-muted  bg-slate-500/15',  donutColor: '#94a3b8', badge: 'neutral' },
};

const ROLE_PERMISSIONS: Record<string, { resource: string; read: boolean; write: boolean; delete: boolean }[]> = {
  super_administrator: [
    { resource: 'Users',    read: true, write: true, delete: true },
    { resource: 'Content',  read: true, write: true, delete: true },
    { resource: 'Reports',  read: true, write: true, delete: true },
    { resource: 'Billing',  read: true, write: true, delete: true },
    { resource: 'Security', read: true, write: true, delete: true },
    { resource: 'Settings', read: true, write: true, delete: true },
  ],
  administrator: [
    { resource: 'Users',   read: true, write: true,  delete: false },
    { resource: 'Content', read: true, write: true,  delete: true },
    { resource: 'Reports', read: true, write: false, delete: false },
    { resource: 'Billing', read: true, write: false, delete: false },
  ],
  content_manager: [
    { resource: 'Content', read: true, write: true, delete: true },
    { resource: 'Reports', read: true, write: false, delete: false },
  ],
  billing_manager: [
    { resource: 'Billing', read: true, write: true,  delete: false },
    { resource: 'Reports', read: true, write: false, delete: false },
  ],
  moderator: [
    { resource: 'Users',   read: true, write: false, delete: false },
    { resource: 'Support', read: true, write: true,  delete: false },
  ],
  viewer: [
    { resource: 'Reports', read: true, write: false, delete: false },
  ],
};

type Params = {
  searchParams: Promise<{
    tab?: string; q?: string; role?: string; status?: string; page?: string;
  }>;
};

export default async function AdminManagementPage({ searchParams }: Params) {
  const tr = await getTranslations();
  const sp = await searchParams;
  const tab: TabKey = (TABS.find((t) => t.key === sp.tab)?.key as TabKey) ?? 'users';
  const supabase = createServiceClient();

  // The tiles, the donut and each role's "N user(s)" were tallied from the
  // list, an unbounded read that PostgREST answers with at most db-max-rows
  // and no error, so past them each was a count of the list presented as the
  // whole team (coverage sweep round 9, class B). They are head:true counts
  // now, started before the list is awaited; any that fails is the read-error
  // state, and the list says when it holds only part of the team.
  const counted = () => supabase.from('admin_users').select('id', { count: 'exact', head: true });
  const roles = Object.keys(ROLE_META);
  const countsRead = Promise.all([
    settle(counted()),
    settleAll(roles.map((role) => counted().eq('admin_role', role))),
    settle(counted().eq('status', 'pending')),
  ]);
  const { data: allAdmins, error } = await supabase
    .from('admin_users')
    .select('*')
    .order('joined_at', { ascending: false });
  if (error) {
    console.error('[admin-admins] administrator read failed', error);
    return <ReadFailure />;
  }
  const [totalResult, roleResults, pendingResult] = await countsRead;
  const countError = totalResult.error ?? roleResults.find((r) => r.error)?.error ?? pendingResult.error;
  if (countError) {
    console.error('[admin-admins] administrator count read failed', countError);
    return <ReadFailure />;
  }

  const admins = allAdmins ?? [];

  // ── Stats ──────────────────────────────────────────────────────────
  // Role distribution for donut and the Roles tab
  const roleCounts = new Map<string, number>(roles.map((role, i) => [role, roleResults[i]?.count ?? 0]));
  const total         = totalResult.count ?? 0;
  const superAdmins   = roleCounts.get('super_administrator') ?? 0;
  const administrators = roleCounts.get('administrator') ?? 0;
  const pendingInvites = pendingResult.count ?? 0;
  const donutSegments = Object.entries(ROLE_META).map(([role, meta]) => ({
    label: meta.label, count: roleCounts.get(role) ?? 0, color: meta.donutColor,
  })).filter((s) => s.count > 0);

  // Filters
  const q           = (sp.q ?? '').trim().toLowerCase();
  const roleFilter  = sp.role ?? '';
  const statusFilter = sp.status ?? '';
  const page = Math.max(1, Number(sp.page ?? '1') || 1);

  let filtered = admins;
  if (q) filtered = filtered.filter((a) => {
    const hay = `${a.full_name ?? ''} ${a.email} ${a.admin_role}`.toLowerCase();
    return hay.includes(q);
  });
  if (roleFilter)   filtered = filtered.filter((a) => a.admin_role === roleFilter);
  if (statusFilter) filtered = filtered.filter((a) => a.status === statusFilter);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageSafe   = Math.min(page, totalPages);
  const pageRows   = filtered.slice((pageSafe - 1) * PAGE_SIZE, pageSafe * PAGE_SIZE);

  const hiddenParams = Object.fromEntries(
    Object.entries({ tab, q: sp.q, role: sp.role, status: sp.status })
      .filter(([, v]) => v !== undefined),
  ) as Record<string, string>;

  return (
    <div className="module-page">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{tr('admins.admin')}</h1>
          <p className="mt-1 text-sm text-muted">{tr('admins.manageAdministratorsAndSystemAccess')}</p>
        </div>
        <InviteAdminButton />
      </div>

      {/* Tabs */}
      <div className="tab-bar border-b border-border pb-px">
        {TABS.map((t) => (
          <a key={t.key} href={`/admin/admins?tab=${t.key}`}
            className={`tab-item ${tab === t.key ? 'tab-item-active' : 'tab-item-inactive'}`}>
            {tr(t.labelKey)}
          </a>
        ))}
      </div>

      {/* Admin Users tab */}
      {tab === 'users' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          {/* Left */}
          <div className="space-y-5">
            {/* Stat cards */}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <AdminStatCard icon={Users}     label={tr('admins.totalAdmins')}         sub="Active administrators"  value={total}          color="text-brand-text     bg-brand/10" />
              <AdminStatCard icon={ShieldCheck} label={tr('admins.superAdmins')}       sub="Full system access"     value={superAdmins}    color="text-emerald-400 bg-emerald-500/10" />
              <AdminStatCard icon={UserCog}   label={tr('admins.admins')}               sub="Standard access"        value={administrators} color="text-blue-400  bg-blue-500/10" />
              <AdminStatCard icon={UserPlus}  label={tr('admins.pendingInvitations')}  sub="Awaiting acceptance"    value={pendingInvites} color="text-yellow-400 bg-yellow-500/10" />
            </div>

            <Card>
              <FilterForm action="/admin/admins" hidden={{ tab: 'users' }}>
                <FilterSearchInput name="q" defaultValue={sp.q} placeholder={tr('admins.searchAdmins')} />
                <FilterSelect name="role" label={tr('admins.role')} defaultValue={roleFilter} options={[
                  { value: '', label: 'All Roles' },
                  ...Object.entries(ROLE_META).map(([v, m]) => ({ value: v, label: m.label })),
                ]} />
                <FilterSelect name="status" label={tr('admins.status')} defaultValue={statusFilter} options={[
                  { value: '', label: 'All Status' },
                  { value: 'active',   label: 'Active' },
                  { value: 'inactive', label: 'Inactive' },
                  { value: 'pending',  label: 'Pending' },
                ]} />
              </FilterForm>
              {total > admins.length && (
                <p className="mt-3 text-xs text-muted">{tr('adminCeiling.listAndFiltersShowTheNewest', { shown: admins.length.toLocaleString(), total: total.toLocaleString() })}</p>
              )}

              {pageRows.length === 0 ? (
                <div className="mt-6"><EmptyState icon={UserCog} title={tr('admins.noAdminsMatchTheseFilters')} /></div>
              ) : (
                <div className="table-responsive mt-4">
                  <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted">
                        <th className="px-3 py-2 font-medium">{tr('admins.admin')}</th>
                        <th className="px-3 py-2 font-medium">{tr('admins.role')}</th>
                        <th className="px-3 py-2 font-medium">{tr('admins.permissions')}</th>
                        <th className="px-3 py-2 font-medium">{tr('admins.status')}</th>
                        <th className="px-3 py-2 font-medium">{tr('admins.lastActive')}</th>
                        <th className="px-3 py-2 font-medium">{tr('admins.joinedOn')}</th>
                        <th className="px-3 py-2 font-medium">{tr('admins.actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {pageRows.map((admin) => {
                        const meta = ROLE_META[admin.admin_role];
                        const statusConfig = {
                          active:   { dot: 'bg-success', label: 'Active',   tone: 'success' as const },
                          inactive: { dot: 'bg-warning', label: 'Inactive', tone: 'warning' as const },
                          pending:  { dot: 'bg-warning', label: 'Pending',  tone: 'warning' as const },
                        }[admin.status] ?? { dot: 'bg-muted', label: admin.status, tone: 'neutral' as const };

                        return (
                          <tr key={admin.id} className="hover:bg-elevated/40 transition-colors">
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-2.5">
                                <AvatarInitials name={admin.full_name ?? admin.email} size={32} />
                                <div className="min-w-0">
                                  <p className="truncate font-medium">{admin.full_name ?? '—'}</p>
                                  <p className="truncate text-xs text-muted">{admin.email}</p>
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${meta?.color ?? 'text-muted bg-elevated'}`}>
                                {meta?.label ?? admin.admin_role}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-xs text-muted max-w-[180px]">
                              <p className="truncate">{admin.permissions.join(', ') || '—'}</p>
                            </td>
                            <td className="px-3 py-2.5">
                              <span className="flex items-center gap-1.5 text-xs">
                                <span className={`h-2 w-2 rounded-full ${statusConfig.dot}`} />
                                {statusConfig.label}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-xs text-muted whitespace-nowrap">
                              {admin.last_active_at ? (
                                <>
                                  <p>{fmtDate(admin.last_active_at, 'MMM d, yyyy')}</p>
                                  <p>{fmtDate(admin.last_active_at, 'hh:mm a')}</p>
                                </>
                              ) : '—'}
                            </td>
                            <td className="px-3 py-2.5 text-xs text-muted whitespace-nowrap">
                              <p>{fmtDate(admin.joined_at, 'MMM d, yyyy')}</p>
                              <p>{fmtDate(admin.joined_at, 'hh:mm a')}</p>
                            </td>
                            <td className="px-3 py-2.5">
                              <AdminRowActions adminId={admin.id} status={admin.status} email={admin.email} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table></div>
                </div>
              )}

              {/* Pagination */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
                <span>Showing {filtered.length === 0 ? 0 : (pageSafe - 1) * PAGE_SIZE + 1} to {(pageSafe - 1) * PAGE_SIZE + pageRows.length} of {filtered.length} admins</span>
                <div className="flex gap-1">
                  {pageSafe > 1 && (
                    <a href={`/admin/admins?${new URLSearchParams({ ...hiddenParams, page: String(pageSafe - 1) })}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-elevated coarse:min-h-11 coarse:min-w-11">‹</a>
                  )}
                  {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => i + 1).map((p) => (
                    <a key={p} href={`/admin/admins?${new URLSearchParams({ ...hiddenParams, page: String(p) })}`}
                      className={`flex h-8 w-8 items-center justify-center rounded-lg text-xs font-medium ${p === pageSafe ? 'bg-brand text-brand-fg' : 'hover:bg-elevated'}`}>
                      {p}
                    </a>
                  ))}
                  {pageSafe < totalPages && (
                    <a href={`/admin/admins?${new URLSearchParams({ ...hiddenParams, page: String(pageSafe + 1) })}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-elevated coarse:min-h-11 coarse:min-w-11">›</a>
                  )}
                </div>
              </div>
            </Card>
          </div>

          {/* Right sidebar */}
          <div className="space-y-5">
            {/* Role Distribution donut */}
            <Card>
              <h2 className="mb-4 text-base font-semibold">{tr('admins.roleDistribution')}</h2>
              <StatusDonut segments={donutSegments} total={total} centerLabel="Total" />
            </Card>

            {/* Recent Admin Activity */}
            <Card>
              <h2 className="mb-3 text-base font-semibold">{tr('admins.recentAdminActivity')}</h2>
              <ul className="space-y-4">
                {[
                  { icon: UserPlus,    color: 'text-brand-text     bg-brand/10',   title: 'New admin invited',   sub: 'Brian White was invited',            date: 'May 14, 2024', time: '08:10 AM' },
                  { icon: KeyRound,    color: 'text-violet-400 bg-violet-500/10', title: 'Role updated',   sub: 'Kevin Patel role changed to Billing Manager', date: 'May 13, 2024', time: '11:25 AM' },
                  { icon: UserCog,     color: 'text-success   bg-success/10',  title: 'Admin activated',   sub: 'Amanda Clark activated their account', date: 'May 13, 2024', time: '03:35 PM' },
                  { icon: Shield,      color: 'text-warning   bg-warning/10',  title: 'Admin deactivated', sub: 'Robert Taylor was deactivated',        date: 'May 10, 2024', time: '10:15 AM' },
                ].map(({ icon: Icon, color, title, sub, date, time }) => {
                  const [iconC, bgC] = color.split(' ');
                  return (
                    <li key={title} className="flex gap-3">
                      <span className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${bgC}`}>
                        <Icon className={`h-4 w-4 ${iconC}`} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{title}</p>
                        <p className="text-xs text-muted">{sub}</p>
                      </div>
                      <div className="shrink-0 text-right text-xs text-muted">
                        <p>{date}</p>
                        <p>{time}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <a href="/admin/admins?tab=activity" className="mt-4 flex items-center gap-1 text-xs text-brand-text hover:underline">{tr('admins.viewAllActivity')}</a>
            </Card>

            {/* Quick Actions */}
            <Card>
              <h2 className="mb-3 text-base font-semibold">{tr('admins.quickActions')}</h2>
              <ul className="space-y-1">
                {[
                  [UserPlus,     'Invite New Admin',         '/admin/admins'],
                  [KeyRound,     'Manage Roles & Permissions', '/admin/admins?tab=roles'],
                  [ClipboardList, 'View Access Requests',    '/admin/admins?tab=requests'],
                  [Activity,     tr('admins.adminSettings'),           '/admin/admins?tab=settings'],
                ].map(([Icon, label, href]) => (
                  <li key={label as string}>
                    <a href={href as string}
                      className="flex items-center justify-between rounded-lg px-2 py-2.5 text-sm hover:bg-elevated">
                      <span className="flex items-center gap-2 text-muted">
                        {/* @ts-expect-error dynamic icon */}
                        <Icon className="h-4 w-4" /> {label}
                      </span>
                      <ArrowRight className="h-4 w-4 text-muted/50" />
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}

      {/* Roles & Permissions tab */}
      {tab === 'roles' && (
        <Card>
          <h2 className="mb-1 text-base font-semibold">{tr('admins.rolesPermissions')}</h2>
          <p className="mb-5 text-sm text-muted">{tr('admins.defineWhatEachAdminRole')}</p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(ROLE_META).map(([role, meta]) => {
              const perms = ROLE_PERMISSIONS[role] ?? [];
              return (
                <div key={role} className="rounded-xl border border-border bg-surface/40 p-4">
                  <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${meta.color}`}>
                    {meta.label}
                  </span>
                  <p className="mt-3 mb-2 text-xs font-medium text-muted">{tr('admins.permissions')}</p>
                  <ul className="space-y-1.5">
                    {perms.map(({ resource, read, write, delete: del }) => (
                      <li key={resource} className="flex items-center justify-between text-xs">
                        <span>{resource}</span>
                        <span className="font-mono text-muted">
                          {read ? 'R' : '-'}{write ? 'W' : '-'}{del ? 'D' : '-'}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-muted">
                    {roleCounts.get(role) ?? 0} user(s)
                  </p>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Access Requests tab */}
      {tab === 'requests' && (
        <Card>
          <h2 className="mb-4 text-base font-semibold">{tr('admins.accessRequests')}</h2>
          <EmptyState icon={ClipboardList} title={tr('admins.noPendingAccessRequests')} description={tr('admins.accessRequestsFromUsersWho')} />
          {/* placeholder */}
        </Card>
      )}

      {/* Admin Activity tab */}
      {tab === 'activity' && (
        <Card>
          <h2 className="mb-4 text-base font-semibold">{tr('admins.adminActivityLog')}</h2>
          <div className="table-responsive">
            <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="px-3 py-2 font-medium">{tr('admins.event')}</th>
                  <th className="px-3 py-2 font-medium">{tr('admins.details')}</th>
                  <th className="px-3 py-2 font-medium">{tr('admins.date')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {[
                  { event: 'New admin invited',   detail: 'Brian White was invited as Administrator',         date: '2024-05-14T08:10:00Z' },
                  { event: 'Role updated',         detail: 'Kevin Patel role changed to Billing Manager',     date: '2024-05-13T11:25:00Z' },
                  { event: 'Admin activated',      detail: 'Amanda Clark activated their account',             date: '2024-05-13T15:35:00Z' },
                  { event: 'Admin deactivated',    detail: 'Robert Taylor was deactivated',                   date: '2024-05-10T10:15:00Z' },
                  { event: 'Permission changed',   detail: 'Sarah Johnson granted Security access',           date: '2024-05-09T14:22:00Z' },
                  { event: 'New admin invited',    detail: 'Amanda Clark was invited as Content Manager',     date: '2024-05-08T09:44:00Z' },
                ].map(({ event, detail, date }) => (
                  <tr key={`${event}-${date}`}>
                    <td className="px-3 py-2.5 font-medium">{event}</td>
                    <td className="px-3 py-2.5 text-muted">{detail}</td>
                    <td className="px-3 py-2.5 text-xs text-muted whitespace-nowrap">
                      <p>{fmtDate(date, 'MMM d, yyyy')}</p>
                      <p>{fmtDate(date, 'hh:mm a')}</p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>
        </Card>
      )}

      {/* Settings tab */}
      {tab === 'settings' && (
        <Card>
          <h2 className="mb-1 text-base font-semibold">{tr('admins.adminSettings')}</h2>
          {/* These were four switches that did nothing, and two of them said a
              policy was ON that the code does not enforce: nothing requires a
              second factor for the admin console, and no admin session times
              out. A page an operator reads to learn the console's security has
              to say what is true. They are statements now, not controls, until
              each policy exists. Audit C1-S9-106. */}
          <p className="mb-5 text-sm text-muted">{tr('admins.policiesAsTheyStand')}</p>
          <div className="space-y-4 max-w-lg">
            {([
              ['twoFactor', 'notEnforced'],
              ['sessionTimeout', 'notEnforced'],
              ['ipAllowlist', 'notEnforced'],
              ['auditLog', 'partial'],
            ] as const).map(([policy, state]) => (
              <div key={policy} className="flex items-start justify-between gap-4 rounded-xl border border-border p-4">
                <div>
                  <p className="text-sm font-medium">{tr(`admins.policy.${policy}.label`)}</p>
                  <p className="mt-0.5 text-xs text-muted">{tr(`admins.policy.${policy}.state`)}</p>
                </div>
                <span className={`mt-0.5 shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${state === 'partial' ? 'bg-warning/15 text-warning' : 'bg-elevated text-muted'}`}>
                  {tr(`admins.policyState.${state}`)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function AdminStatCard({ icon: Icon, label, sub, value, color }: {
  icon: React.ComponentType<{ className?: string }>;
  label: string; sub: string; value: number; color: string;
}) {
  const [iconC, bgC] = color.split(' ');
  return (
    <div className="stat-card flex-col gap-2 p-4">
      <div className={`inline-flex h-11 w-11 items-center justify-center rounded-xl ${bgC}`}>
        <Icon className={`h-5 w-5 ${iconC}`} />
      </div>
      <div>
        <p className="text-2xl font-black leading-none">{value.toLocaleString()}</p>
        <p className="mt-1 text-sm font-semibold">{label}</p>
        <p className="text-xs text-muted">{sub}</p>
      </div>
    </div>
  );
}

function AvatarInitials({ name, size = 32 }: { name: string; size?: number }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('');
  // White on the 700 shade: at least 5:1 on every one. The theme's text-fg on
  // the 500s read as low as 1.88:1 (amber), under AA's 4.5:1 for this size.
  const colors = ['bg-violet-700 text-white', 'bg-blue-700 text-white', 'bg-emerald-700 text-white', 'bg-orange-700 text-white', 'bg-rose-700 text-white', 'bg-amber-700 text-white'];
  const color = colors[name.charCodeAt(0) % colors.length];
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold ${color}`}
      style={{ width: size, height: size, fontSize: size * 0.35 }}
    >
      {initials || '?'}
    </span>
  );
}
