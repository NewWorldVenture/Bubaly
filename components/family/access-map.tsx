'use client';

// The family access map: everyone who can reach the family, on three rings
// around its Chief of Staff, and every change to that access made from here.
//
//   family     parents, adults, teens and children, each with their own bot
//   extended   grandparents and other relatives (the guest role), and links
//              to other families' Chief of Staff bots once those exist
//   temporary  caregivers, invites not yet accepted, and time-limited helpers
//
// The rings are a picture; the list under them is the map. A ring diagram is
// no use to a screen reader and too small to tap on a phone, so every node is
// also a row in the list, with its controls, and tapping a node takes you to
// its row. What each node offers comes from the server (lib/access-map), so
// this screen only shows a control the server would accept, and the server
// still decides every change: a parent edits, anyone else reads.
//
// Edits call the family's own actions (member-actions, bot-actions) for
// members and their bots, revokeFamilyInviteAction for an invite, and the
// generic access actions, routed by provider, for anything another team's
// provider supplies. Each success refreshes the page, which re-reads every
// provider, so the map never shows a change the database did not make.

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bot, CalendarClock, ListChecks, Mail, Pause, Play, Plus, Trash2, UserPlus } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { useApp } from '@/components/app/app-context';
import { InviteForm } from '@/components/family/invite-form';
import { cn } from '@/lib/utils/cn';
import { firstName } from '@/lib/utils/format';
import { datetimeLocalToInstant, instantToDatetimeLocal } from '@/lib/time/datetime-local';
import { assignableMemberRoles, roleLabel, type MemberRole } from '@/lib/constants/roles';
import {
  ACCESS_RINGS, type AccessMapNode, type AccessNodeKind, type AccessRing, type AccessViewer,
  type ChangeExpiryAction, type ChangeRoleAction, type ChangeScopeAction, type PauseOrResumeBotAction,
  type RemoveMemberAction, type RevokeGrantAction, type RevokeInviteAction,
} from '@/lib/access-map/types';
import { addFamilyMemberAction, removeFamilyMemberAction, updateFamilyMemberAction } from '@/app/(app)/family/member-actions';
import { saveMemberBotAction } from '@/app/(app)/family/bot-actions';
import {
  changeAccessExpiryAction, changeAccessScopeAction, revokeAccessAction, revokeFamilyInviteAction,
} from '@/app/(app)/family/access-actions';

type T = ReturnType<typeof useTranslations>;

// ── Ring copy and colours ────────────────────────────────────────────────────
const RING_TITLE: Record<AccessRing, string> = {
  family: 'accessMap.ringFamily', extended: 'accessMap.ringExtended', temporary: 'accessMap.ringTemporary',
};
const RING_DESCRIPTION: Record<AccessRing, string> = {
  family: 'accessMap.ringFamilyDescription', extended: 'accessMap.ringExtendedDescription', temporary: 'accessMap.ringTemporaryDescription',
};
/** The role a member added from a ring starts with, so "add here" lands them on that ring. */
const RING_DEFAULT_ROLE: Record<AccessRing, MemberRole> = { family: 'child', extended: 'guest', temporary: 'caregiver' };
/**
 * The kinds of access other teams are still building, by the ring they will
 * appear on, with the line that says so while no provider supplies them. An
 * empty ring then reads as "coming", not as a failure.
 */
const COMING: Record<AccessRing, Array<{ kind: AccessNodeKind; key: string }>> = {
  family: [],
  extended: [
    { kind: 'family_link', key: 'accessMap.linksComingSoon' },
    { kind: 'consent_grant', key: 'accessMap.consentComingSoon' },
  ],
  temporary: [{ kind: 'helper_grant', key: 'accessMap.helpersComingSoon' }],
};
const RING_NODE_CLASS: Record<AccessRing, string> = {
  family: 'fill-brand/15 stroke-brand',
  extended: 'fill-sky-500/15 stroke-sky-500',
  temporary: 'fill-amber-500/15 stroke-amber-500',
};
const RING_FACE_CLASS: Record<AccessRing, string> = {
  family: 'bg-brand/10', extended: 'bg-sky-500/10', temporary: 'bg-amber-500/10',
};

// ── Geometry (viewBox units; the SVG scales to the width it is given) ────────
const VIEW_W = 460;
const VIEW_H = 480;
const CX = 230;
const CY = 230;
const CENTRE_R = 40;
const RING_R: Record<AccessRing, number> = { family: 84, extended: 146, temporary: 204 };
/**
 * Where each ring's first node sits, as a fraction of one step. Different per
 * ring so an outer node's line to the centre does not run straight through
 * the inner node beside it; never 0, so no node covers the ring's label at
 * the top.
 */
const RING_OFFSET: Record<AccessRing, number> = { family: 0.5, extended: 0.25, temporary: 0.75 };

/** A node's radius: as large as the ring has room for, between 9 and 20. */
function nodeRadius(ring: AccessRing, count: number): number {
  const room = (Math.PI * RING_R[ring]) / Math.max(count, 1) - 4;
  return Math.max(9, Math.min(20, room));
}

const keyOf = (node: AccessMapNode) => `${node.providerId}:${node.id}`;
const rowIdOf = (key: string) => `access-row-${key.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

function faceOf(node: AccessMapNode): string {
  return node.bot?.avatar ?? node.avatar ?? '•';
}

/** The short name drawn under a node: a member's first name, anything else cut to fit. */
function shortLabel(node: AccessMapNode): string {
  const text = node.kind === 'member' ? firstName(node.label) : node.label;
  return text.length > 11 ? `${text.slice(0, 10)}…` : text;
}

export function AccessMap({ viewer, nodes, unavailable, supplied }: {
  viewer: AccessViewer;
  nodes: AccessMapNode[];
  /** Providers that could not be read just now. */
  unavailable: string[];
  /** Every kind of node some provider supplies. */
  supplied: AccessNodeKind[];
}) {
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const confirm = useConfirm();
  const { familyId, userId } = useApp();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [adding, setAdding] = useState<MemberRole | null>(null);
  const [inviting, setInviting] = useState(false);
  const [expiryFor, setExpiryFor] = useState<{ node: AccessMapNode; action: ChangeExpiryAction } | null>(null);
  const [scopeFor, setScopeFor] = useState<{ node: AccessMapNode; action: ChangeScopeAction } | null>(null);

  const byRing = useMemo(() => {
    const out: Record<AccessRing, AccessMapNode[]> = { family: [], extended: [], temporary: [] };
    for (const node of nodes) out[node.ring].push(node);
    return out;
  }, [nodes]);

  function focusRow(key: string) {
    const row = typeof document === 'undefined' ? null : document.getElementById(rowIdOf(key));
    if (!row) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    row.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
    row.focus({ preventScroll: true });
    setHighlight(key);
    window.setTimeout(() => setHighlight((current) => (current === key ? null : current)), 2000);
  }

  /** Run one change for one row: that row's controls wait, a failure is said, a success refreshes. */
  async function run(key: string, change: () => Promise<string | null>) {
    if (busyKey) return;
    setBusyKey(key);
    try {
      const failure = await change();
      if (failure) toastError(failure);
      router.refresh();
    } catch {
      toastError(t('errors.thatChangeWasNotSaved'));
    } finally {
      setBusyKey(null);
    }
  }

  function changeRole(node: AccessMapNode, action: ChangeRoleAction, role: MemberRole) {
    if (role === action.current) return;
    void run(keyOf(node), async () => {
      const res = await updateFamilyMemberAction({ memberId: action.memberId, changes: { role } });
      if (!res.ok) return res.error;
      // The role change stands, but an invite they sent at a role they may no
      // longer give could not be revoked: said, as the roster editor says it.
      if (res.invitesRevoked === false) return t('familyModule.roleChangedButInviteStillOpen');
      success(t('accessMap.roleChanged', { name: firstName(node.label), role: roleLabel(t, role) }));
      return null;
    });
  }

  function setPaused(node: AccessMapNode, action: PauseOrResumeBotAction) {
    const paused = action.type === 'pause_bot';
    void run(keyOf(node), async () => {
      const res = await saveMemberBotAction({ memberId: action.memberId, expectedUpdatedAt: action.expectedUpdatedAt, changes: { paused } });
      if (!res.ok) return res.error;
      const botName = res.view.bot.displayName;
      success(paused ? t('memberBots.pausedToast', { botName }) : t('memberBots.resumedToast', { botName }));
      return null;
    });
  }

  async function removeMember(node: AccessMapNode, action: RemoveMemberAction) {
    const name = firstName(node.label);
    const ok = await confirm({
      title: t('accessMap.removeTitle', { name }),
      body: t('accessMap.removeBody', { name }),
      confirmLabel: t('family.remove'),
    });
    if (!ok) return;
    void run(keyOf(node), async () => {
      const res = await removeFamilyMemberAction({ memberId: action.memberId });
      if (!res.ok) return res.error;
      // The removal stands in every case below; each says what did not follow it.
      if (res.loginRevocation === 'failed') return t('familyModule.removedButLoginStillActive');
      if (!res.locationForgotten) return t('familyModule.removedButLocationStillVisible');
      if (!res.invitesRevoked) return t('familyModule.removedButInviteStillOpen');
      if (!res.botRetired) return t('familyModule.removedButBotStillActive');
      success(t('accessMap.removed', { name }));
      return null;
    });
  }

  async function revokeInvite(node: AccessMapNode, action: RevokeInviteAction) {
    const ok = await confirm({
      title: t('accessMap.revokeInviteTitle', { email: node.label }),
      body: t('accessMap.revokeInviteBody'),
      confirmLabel: t('accessMap.revoke'),
    });
    if (!ok) return;
    void run(keyOf(node), async () => {
      const res = await revokeFamilyInviteAction(action.inviteId);
      if (!res.ok) return res.error;
      success(t('accessMap.inviteRevoked'));
      return null;
    });
  }

  async function revokeGrant(node: AccessMapNode, action: RevokeGrantAction) {
    const ok = await confirm({
      title: t('accessMap.revokeGrantTitle', { name: node.label }),
      body: t('accessMap.revokeGrantBody', { name: node.label }),
      confirmLabel: t('accessMap.revoke'),
    });
    if (!ok) return;
    void run(keyOf(node), async () => {
      const res = await revokeAccessAction(action.providerId, action.nodeId);
      if (!res.ok) return res.error;
      success(t('accessMap.accessEnded', { name: node.label }));
      return null;
    });
  }

  return (
    <div className="space-y-5">
      {unavailable.length > 0 && (
        <p role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {t('accessMap.someUnavailable')}
        </p>
      )}

      <section aria-labelledby="access-map-diagram" className="rounded-2xl border border-border bg-surface/40 p-4 sm:p-5">
        <h2 id="access-map-diagram" className="sr-only">{t('accessMap.diagramLabel')}</h2>
        <RingDiagram byRing={byRing} t={t} onPick={focusRow} />
        <ul className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[11px] text-muted">
          <li className="inline-flex items-center gap-1.5">
            <svg aria-hidden width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.5" className="fill-none stroke-muted" strokeWidth="1.5" /></svg>
            {t('accessMap.legendActive')}
          </li>
          <li className="inline-flex items-center gap-1.5">
            <svg aria-hidden width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.5" className="fill-none stroke-muted" strokeWidth="1.5" strokeDasharray="3 2" /></svg>
            {t('accessMap.legendWaiting')}
          </li>
          <li className="inline-flex items-center gap-1.5">
            <svg aria-hidden width="18" height="14" viewBox="0 0 18 14"><line x1="1" y1="7" x2="17" y2="7" className="stroke-brand/60" strokeWidth="1.5" /></svg>
            {t('accessMap.legendLines')}
          </li>
        </ul>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {viewer.canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setAdding(RING_DEFAULT_ROLE.family)}>
              <UserPlus className="h-4 w-4" aria-hidden /> {t('accessMap.addFamilyMember')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setInviting(true)}>
              <Mail className="h-4 w-4" aria-hidden /> {t('accessMap.inviteSomeone')}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted">{t('accessMap.readOnlyNote')}</p>
        )}
      </div>

      {ACCESS_RINGS.map((ring) => {
        const ringNodes = byRing[ring];
        const coming = COMING[ring].filter(({ kind }) => !supplied.includes(kind));
        const headingId = `access-ring-${ring}`;
        return (
          <section key={ring} aria-labelledby={headingId} className="rounded-2xl border border-border bg-surface/40 p-4 sm:p-5">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id={headingId} className="font-semibold">
                  {t(RING_TITLE[ring])} <span className="text-sm font-normal text-muted">({ringNodes.length})</span>
                </h2>
                <p className="mt-0.5 text-xs text-muted">{t(RING_DESCRIPTION[ring])}</p>
              </div>
              {viewer.canEdit && (
                <Button size="sm" variant="ghost" onClick={() => setAdding(RING_DEFAULT_ROLE[ring])}
                  aria-label={t('accessMap.addToRingAria', { ring: t(RING_TITLE[ring]) })}>
                  <Plus className="h-4 w-4" aria-hidden /> {t('accessMap.add')}
                </Button>
              )}
            </div>

            {ringNodes.length > 0 ? (
              <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                {ringNodes.map((node) => (
                  <AccessRow
                    key={keyOf(node)}
                    node={node}
                    self={node.kind === 'member' && node.id === viewer.memberId}
                    highlighted={highlight === keyOf(node)}
                    busy={busyKey === keyOf(node)}
                    locked={busyKey !== null}
                    t={t}
                    onRole={(action, role) => changeRole(node, action, role)}
                    onPause={(action) => setPaused(node, action)}
                    onRemove={(action) => void removeMember(node, action)}
                    onRevokeInvite={(action) => void revokeInvite(node, action)}
                    onRevokeGrant={(action) => void revokeGrant(node, action)}
                    onExpiry={(action) => setExpiryFor({ node, action })}
                    onScope={(action) => setScopeFor({ node, action })}
                  />
                ))}
              </ul>
            ) : coming.length === 0 && (
              <p className="text-sm text-muted">{t('accessMap.emptyRing')}</p>
            )}
            {coming.length > 0 && (
              <ul className={cn('space-y-1 text-xs text-muted', ringNodes.length > 0 && 'mt-3')}>
                {coming.map(({ key }) => <li key={key}>{t(key)}</li>)}
              </ul>
            )}
          </section>
        );
      })}

      {adding && (
        <AddMemberModal
          initialRole={adding}
          roles={assignableMemberRoles(viewer.role, null)}
          t={t}
          onClose={() => setAdding(null)}
          onAdded={(memberId) => {
            setAdding(null);
            success(t('familyModule.memberAdded'));
            // Straight on to the new member's bot, as the family page does,
            // and back here once it is set up.
            router.push(`/family/bots/${memberId}?setup=1&next=/family/access`);
          }}
        />
      )}

      {inviting && (
        <Modal open onClose={() => setInviting(false)} title={t('settings.inviteFamilyMember')} description={t('settingsModule.theyLlReceiveAnEmail')}>
          <InviteForm
            familyId={familyId}
            userId={userId}
            onCancel={() => setInviting(false)}
            onSent={(emailed) => {
              setInviting(false);
              // The invite row is what grants access; the email is only how
              // they hear of it. Say which happened, as Settings does.
              if (emailed) success(t('settingsModule.inviteSent'));
              else toastError(t('actions.couldNotSendTheInvite'));
              router.refresh();
            }}
          />
        </Modal>
      )}

      {expiryFor && (
        <ExpiryModal
          name={expiryFor.node.label}
          action={expiryFor.action}
          t={t}
          onClose={() => setExpiryFor(null)}
          onSaved={() => { setExpiryFor(null); success(t('accessMap.endChanged', { name: expiryFor.node.label })); router.refresh(); }}
        />
      )}

      {scopeFor && (
        <ScopeModal
          name={scopeFor.node.label}
          action={scopeFor.action}
          t={t}
          onClose={() => setScopeFor(null)}
          onSaved={() => { setScopeFor(null); success(t('accessMap.scopeChanged', { name: scopeFor.node.label })); router.refresh(); }}
        />
      )}
    </div>
  );
}

// ── The rings ────────────────────────────────────────────────────────────────

function RingDiagram({ byRing, t, onPick }: {
  byRing: Record<AccessRing, AccessMapNode[]>; t: T; onPick: (key: string) => void;
}) {
  const placed = ACCESS_RINGS.flatMap((ring) => {
    const list = byRing[ring];
    const r = nodeRadius(ring, list.length);
    return list.map((node, index) => {
      const angle = -Math.PI / 2 + ((index + RING_OFFSET[ring]) * 2 * Math.PI) / list.length;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return { node, ring, r, cos, sin, x: CX + RING_R[ring] * cos, y: CY + RING_R[ring] * sin };
    });
  });

  return (
    <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="mx-auto block h-auto w-full max-w-[460px] select-none"
      role="group" aria-label={t('accessMap.diagramLabel')}>
      {ACCESS_RINGS.map((ring) => (
        <circle key={ring} cx={CX} cy={CY} r={RING_R[ring]} className="fill-none stroke-border" strokeWidth={1.5} />
      ))}

      {/* Each member's bot reports up to the Chief of Staff: one line each,
          dashed while the bot is paused. Every member has a bot, so the line is
          drawn even where this viewer is not shown the bot itself. Drawn
          first, so the nodes sit on top. */}
      {placed.filter(({ node }) => node.kind === 'member').map(({ node, r, cos, sin, x, y }) => (
        <line key={`line-${keyOf(node)}`}
          x1={CX + CENTRE_R * cos} y1={CY + CENTRE_R * sin} x2={x - r * cos} y2={y - r * sin}
          className="stroke-brand/40" strokeWidth={1.5} strokeDasharray={node.bot?.paused ? '4 4' : undefined} />
      ))}

      {ACCESS_RINGS.map((ring) => (
        <text key={`label-${ring}`} x={CX} y={CY - RING_R[ring] - 6} textAnchor="middle"
          className="fill-muted stroke-surface text-[11px] font-semibold" strokeWidth={4} style={{ paintOrder: 'stroke' }}>
          {t(RING_TITLE[ring])}
        </text>
      ))}

      <g aria-hidden>
        <circle cx={CX} cy={CY} r={CENTRE_R} className="fill-brand/15 stroke-brand" strokeWidth={2} />
        <text x={CX} y={CY + 1} textAnchor="middle" dominantBaseline="central" fontSize={28}>🧭</text>
        <text x={CX} y={CY + CENTRE_R + 14} textAnchor="middle" className="fill-fg text-[11px] font-semibold">
          {t('agents.chiefOfStaff')}
        </text>
      </g>

      {placed.map(({ node, ring, r, x, y }) => {
        const key = keyOf(node);
        const waiting = node.status === 'pending' || node.status === 'expired';
        // A paused or ended node keeps its label at full strength (a fade would
        // take its text under 4.5:1); its state is the circle's dashed or
        // dotted line, and the chip on its row in the list.
        const dash = waiting ? '4 3' : node.status === 'paused' ? '1 3' : undefined;
        return (
          <g key={key} transform={`translate(${x} ${y})`} role="button" tabIndex={0}
            aria-label={t('accessMap.showInList', { name: node.label })}
            className="group cursor-pointer focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            onClick={() => onPick(key)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(key); } }}>
            <title>{node.label}</title>
            <circle r={r} className={cn(RING_NODE_CLASS[ring], 'group-hover:stroke-[3] group-focus-visible:stroke-[3]')}
              strokeWidth={2} strokeDasharray={dash} strokeLinecap={node.status === 'paused' ? 'round' : undefined} />
            <text textAnchor="middle" dominantBaseline="central" fontSize={Math.round(r * 0.95)} aria-hidden>{faceOf(node)}</text>
            {r >= 13 && (
              <text y={r + 12} textAnchor="middle" className="fill-fg stroke-surface text-[11px]" strokeWidth={3}
                style={{ paintOrder: 'stroke' }} aria-hidden>
                {shortLabel(node)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ── One row of the list ──────────────────────────────────────────────────────

function AccessRow({
  node, self, highlighted, busy, locked, t,
  onRole, onPause, onRemove, onRevokeInvite, onRevokeGrant, onExpiry, onScope,
}: {
  node: AccessMapNode; self: boolean; highlighted: boolean; busy: boolean; locked: boolean; t: T;
  onRole: (action: ChangeRoleAction, role: MemberRole) => void;
  onPause: (action: PauseOrResumeBotAction) => void;
  onRemove: (action: RemoveMemberAction) => void;
  onRevokeInvite: (action: RevokeInviteAction) => void;
  onRevokeGrant: (action: RevokeGrantAction) => void;
  onExpiry: (action: ChangeExpiryAction) => void;
  onScope: (action: ChangeScopeAction) => void;
}) {
  const { fmtDate, fmtRelative } = useFormat();
  const key = keyOf(node);
  const roleText = node.role ? roleLabel(t, node.role) : null;
  const details = node.kind === 'invite'
    ? [roleText ? t('accessMap.invitedAs', { role: roleText }) : null]
    : [roleText, node.bot?.name ?? null, node.sublabel ?? null];
  const ended = !!node.expiresAt && new Date(node.expiresAt).getTime() <= Date.now();

  let chip: { label: string; cls: string } | null = null;
  if (node.status === 'paused') chip = { label: t('memberBots.status.paused'), cls: 'bg-amber-500/15 text-amber-400' };
  else if (node.status === 'expired') chip = { label: t('accessMap.statusEnded'), cls: 'bg-elevated text-muted' };
  // A helper pass that has not started is upcoming, not someone waiting to join.
  else if (node.status === 'pending') chip = { label: node.kind === 'helper_grant' ? t('helpers.stateScheduled') : t('accessMap.statusWaiting'), cls: 'bg-sky-500/15 text-sky-400' };

  const disabled = busy || locked;
  const controlCls = 'inline-flex h-9 items-center gap-1.5 rounded-xl border border-border px-3 text-sm font-semibold hover:bg-elevated';

  return (
    <li id={rowIdOf(key)} tabIndex={-1}
      className={cn('rounded-xl border border-border bg-surface/40 p-3 outline-none transition focus-visible:ring-2 focus-visible:ring-brand',
        highlighted && 'ring-2 ring-brand', node.status === 'expired' && 'border-dashed')}>
      <div className="flex items-start gap-3">
        <span aria-hidden className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-2xl', RING_FACE_CLASS[node.ring],
          (node.status === 'pending' || node.status === 'expired') && 'border border-dashed border-border')}>
          {faceOf(node)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {node.label}{self && <span className="ml-1 text-xs font-normal text-muted">{t('memberBots.you')}</span>}
          </p>
          {details.some(Boolean) && (
            <p className="mt-0.5 truncate text-xs text-muted">{details.filter(Boolean).join(' · ')}</p>
          )}
          {node.startsAt && new Date(node.startsAt).getTime() > Date.now() && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted">
              <CalendarClock className="h-3 w-3" aria-hidden />
              {t('accessMap.starts', { when: fmtRelative(node.startsAt) })}
            </p>
          )}
          {node.expiresAt && (
            <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted">
              <CalendarClock className="h-3 w-3" aria-hidden />
              {ended ? t('accessMap.ended', { when: fmtDate(node.expiresAt, 'MMM d') }) : t('accessMap.ends', { when: fmtRelative(node.expiresAt) })}
            </p>
          )}
          {node.scope && node.scope.length > 0 && (
            <ul className="mt-1 flex flex-wrap gap-1" aria-label={t('accessMap.whatTheyCanSee')}>
              {node.scope.map((item) => (
                <li key={item} className="rounded-full border border-border bg-surface/20 px-2 py-0.5 text-[11px]">{item}</li>
              ))}
            </ul>
          )}
        </div>
        {chip && <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold', chip.cls)}>{chip.label}</span>}
      </div>

      {node.actions.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2" aria-busy={busy}>
          {node.actions.map((action) => {
            switch (action.type) {
              case 'change_role':
                return (
                  <label key={action.type} className="inline-flex items-center gap-1.5 text-xs text-muted">
                    <span className="sr-only">{t('accessMap.roleFor', { name: node.label })}</span>
                    <Select value={action.current} disabled={disabled} className="h-9 w-auto min-w-[8.5rem] py-0 text-sm"
                      onChange={(e) => onRole(action, e.target.value as MemberRole)}>
                      {action.allowed.map((role) => <option key={role} value={role}>{roleLabel(t, role)}</option>)}
                    </Select>
                  </label>
                );
              case 'open_bot':
                return (
                  <Link key={action.type} href={action.href} className={controlCls}
                    aria-label={t('accessMap.openBotAria', { name: node.label })}>
                    <Bot className="h-3.5 w-3.5" aria-hidden /> {t('accessMap.openBot')}
                  </Link>
                );
              case 'pause_bot':
                return (
                  <Button key={action.type} size="sm" variant="outline" disabled={disabled} onClick={() => onPause(action)}>
                    <Pause className="h-3.5 w-3.5" aria-hidden /> {t('memberBots.pause')}
                  </Button>
                );
              case 'resume_bot':
                return (
                  <Button key={action.type} size="sm" variant="outline" disabled={disabled} onClick={() => onPause(action)}>
                    <Play className="h-3.5 w-3.5" aria-hidden /> {t('memberBots.resume')}
                  </Button>
                );
              case 'change_expiry':
                return (
                  <Button key={action.type} size="sm" variant="outline" disabled={disabled} onClick={() => onExpiry(action)}>
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden /> {t('accessMap.changeEnd')}
                  </Button>
                );
              case 'change_scope':
                return (
                  <Button key={action.type} size="sm" variant="outline" disabled={disabled} onClick={() => onScope(action)}>
                    <ListChecks className="h-3.5 w-3.5" aria-hidden /> {t('accessMap.changeScope')}
                  </Button>
                );
              case 'remove_member':
                return (
                  <Button key={action.type} size="sm" variant="ghost" className="text-danger" disabled={disabled} onClick={() => onRemove(action)}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden /> {t('family.remove')}
                  </Button>
                );
              case 'revoke_invite':
                return (
                  <Button key={action.type} size="sm" variant="ghost" className="text-danger" disabled={disabled} onClick={() => onRevokeInvite(action)}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden /> {t('accessMap.revoke')}
                  </Button>
                );
              case 'revoke_grant':
                return (
                  <Button key={action.type} size="sm" variant="ghost" className="text-danger" disabled={disabled} onClick={() => onRevokeGrant(action)}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden /> {t('accessMap.revoke')}
                  </Button>
                );
              default:
                return null;
            }
          })}
        </div>
      )}
    </li>
  );
}

// ── Modals ───────────────────────────────────────────────────────────────────

function AddMemberModal({ initialRole, roles, t, onClose, onAdded }: {
  initialRole: MemberRole; roles: MemberRole[]; t: T; onClose: () => void; onAdded: (memberId: string) => void;
}) {
  const { error: toastError } = useToast();
  const [name, setName] = useState('');
  const [role, setRole] = useState<MemberRole>(roles.includes(initialRole) ? initialRole : roles[0] ?? 'child');
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    // The server decides the roles this manager may give, inserts through
    // their own session and makes the member's bot (member-actions.ts).
    const res = await addFamilyMemberAction({ display_name: name.trim(), role }).catch(() => null);
    setSaving(false);
    if (!res) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    if (!res.ok) { toastError(res.error); return; }
    onAdded(res.memberId);
  }

  return (
    <Modal open onClose={onClose} title={t('accessMap.addFamilyMember')} description={t('accessMap.addDescription')}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('family.name')} required>
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus required />}
        </Field>
        <Field label={t('family.role')}>
          {(id) => (
            <Select id={id} value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
              {roles.map((r) => <option key={r} value={r}>{roleLabel(t, r)}</option>)}
            </Select>
          )}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('settings.cancel')}</Button>
          <Button type="submit" loading={saving} disabled={saving || !name.trim()}>
            <UserPlus className="h-4 w-4" aria-hidden /> {t('accessMap.add')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ExpiryModal({ name, action, t, onClose, onSaved }: {
  name: string; action: ChangeExpiryAction; t: T; onClose: () => void; onSaved: () => void;
}) {
  const { error: toastError } = useToast();
  // The input's value has no zone: it is read, and shown, on the FAMILY's
  // clock (TIME-003), as every other time on a family surface is.
  const { timeZone } = useFamilyClock();
  const [value, setValue] = useState(() => instantToDatetimeLocal(action.current, timeZone));
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving || !value) return;
    const when = datetimeLocalToInstant(value, timeZone);
    if (!when) { toastError(t('accessMap.notAValidChange')); return; }
    setSaving(true);
    const res = await changeAccessExpiryAction(action.providerId, action.nodeId, when).catch(() => null);
    setSaving(false);
    if (!res) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    if (!res.ok) { toastError(res.error); return; }
    onSaved();
  }

  return (
    <Modal open onClose={onClose} title={t('accessMap.changeEndTitle', { name })}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('accessMap.endsAt')} required>
          {(id) => (
            <Input id={id} type="datetime-local" value={value} required
              min={instantToDatetimeLocal(new Date(), timeZone)} max={instantToDatetimeLocal(action.latest, timeZone) || undefined}
              onChange={(e) => setValue(e.target.value)} />
          )}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('settings.cancel')}</Button>
          <Button type="submit" loading={saving} disabled={saving || !value}>{t('settings.save')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function ScopeModal({ name, action, t, onClose, onSaved }: {
  name: string; action: ChangeScopeAction; t: T; onClose: () => void; onSaved: () => void;
}) {
  const { error: toastError } = useToast();
  const [picked, setPicked] = useState<Set<string>>(() => new Set(action.current));
  const [saving, setSaving] = useState(false);

  function toggle(value: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(value)) next.delete(value); else next.add(value);
      return next;
    });
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    const scope = action.options.map((o) => o.value).filter((v) => picked.has(v));
    const res = await changeAccessScopeAction(action.providerId, action.nodeId, scope).catch(() => null);
    setSaving(false);
    if (!res) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    if (!res.ok) { toastError(res.error); return; }
    onSaved();
  }

  return (
    <Modal open onClose={onClose} title={t('accessMap.changeScopeTitle', { name })}>
      <form onSubmit={submit} className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">{t('accessMap.whatTheyCanSee')}</legend>
          {action.options.map((option) => (
            <label key={option.value} className="flex items-center gap-2 rounded-xl border border-border bg-surface/40 p-3 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={picked.has(option.value)} onChange={() => toggle(option.value)} />
              {option.label}
            </label>
          ))}
        </fieldset>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('settings.cancel')}</Button>
          <Button type="submit" loading={saving} disabled={saving}>{t('settings.save')}</Button>
        </div>
      </form>
    </Modal>
  );
}
