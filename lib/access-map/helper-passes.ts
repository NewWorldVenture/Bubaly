// Helper passes on the family access map (app/(app)/family/access).
//
// A helper pass (lib/helpers) is a time-limited link a parent gives a
// babysitter, a grandparent, a tutor or a house sitter. On the map each one is
// a node on the temporary ring: who the helper is, what kind of helper, which
// children they look after, which sections of the card they see, and when the
// pass starts and ends. Passes that are on or still to come are listed, and
// ones that ended in the last week stay a while, drawn as ended, so a parent
// can see what just closed.
//
// Who sees them, and who changes them, is what the helpers page already says
// and what the database enforces: the family's managers (a parent or an
// adult, can_manage_family in RLS on helper_passes). For anyone else the list
// is empty. A manager may switch a pass off and move its end later, through
// the same write the helpers page uses (lib/helpers/manage.ts), so there is
// one write path for a pass whichever screen a parent used. The map routes a
// generic edit to a non-parent only when isOwner says so, and for a helper
// pass every manager of the family owns it, as on the helpers page.
//
// Never on a node: the link's hash, the code word, the helper's contact
// details or the parent's note. The read asks only for the columns below.

import 'server-only';
import { createServer } from '@/lib/supabase/server';
import { getTranslations } from '@/lib/i18n/server';
import { isManager } from '@/lib/constants/roles';
import { isHelperSection, isHelperTemplate, type HelperSection, type HelperTemplate } from '@/lib/helpers/templates';
import { passState, type PassState } from '@/lib/helpers/pass';
import { latestEnd, moveHelperPassEnd, revokeHelperPass, type PassChangeResult } from '@/lib/helpers/manage';
import { SECTION_LABEL_KEYS, TEMPLATE_LABEL_KEYS } from '@/components/helpers/labels';
import type {
  AccessAction, AccessContext, AccessMutationResult, AccessNode, AccessNodeStatus, AccessProvider, AccessRefusal,
} from './types';

export const HELPER_PASS_PROVIDER_ID = 'helpers';

/** How long an ended or switched-off pass stays on the map. */
export const HELPER_PASS_HISTORY_DAYS = 7;

/** The most passes drawn at once; the helpers page holds the full list. */
const PASS_LIMIT = 50;

/** Only what a node needs. Never token_hash, code_word, helper_contact or parent_note. */
export const HELPER_PASS_MAP_COLUMNS =
  'id, family_id, template, helper_name, covered_member_ids, sections, starts_at, ends_at, revoked_at, ended_by_helper_at';

type MapPassRow = {
  id: string;
  family_id: string;
  template: string;
  helper_name: string;
  covered_member_ids: string[] | null;
  sections: string[] | null;
  starts_at: string;
  ends_at: string;
  revoked_at: string | null;
  ended_by_helper_at: string | null;
};

const TEMPLATE_AVATAR: Record<HelperTemplate, string> = {
  babysitter: '🧸',
  grandparent: '👵',
  tutor: '📚',
  house_sitter: '🏠',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The map's three states for a pass: on, still to come, or over (ended or switched off). */
export function statusForPass(state: PassState): AccessNodeStatus {
  if (state === 'active') return 'active';
  if (state === 'scheduled') return 'pending';
  return 'expired';
}

/** When the pass stopped or will stop: the earliest of its end, its revoke and the helper ending it. */
export function passEndedAt(row: Pick<MapPassRow, 'ends_at' | 'revoked_at' | 'ended_by_helper_at'>): string {
  const stops = [row.ends_at, row.revoked_at, row.ended_by_helper_at]
    .filter((v): v is string => !!v && Number.isFinite(Date.parse(v)));
  if (stops.length === 0) return row.ends_at;
  return stops.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));
}

const refusalFor = (result: PassChangeResult): AccessMutationResult => {
  if (result.ok) return { ok: true };
  const map: Record<typeof result.reason, AccessRefusal> = {
    not_found: 'not_found',
    closed: 'no_longer_pending',
    out_of_range: 'invalid',
    changed: 'failed',
    failed: 'failed',
  };
  if (result.reason === 'failed') console.error('[access-map] helper pass change failed', { code: (result.error as { code?: string } | undefined)?.code });
  return { ok: false, reason: map[result.reason] };
};

export const helperPassAccessProvider: AccessProvider = {
  id: HELPER_PASS_PROVIDER_ID,
  ring: 'temporary',
  kinds: ['helper_grant'],

  async list(ctx) {
    if (!isManager(ctx.viewerRole)) return [];
    const supabase = await createServer();
    const now = Date.now();
    const cutoff = new Date(now - HELPER_PASS_HISTORY_DAYS * 86_400_000).toISOString();
    // Through the viewer's own session: RLS (can_manage_family) is the boundary.
    const { data, error } = await supabase
      .from('helper_passes')
      .select(HELPER_PASS_MAP_COLUMNS)
      .eq('family_id', ctx.familyId)
      .gte('ends_at', cutoff)
      .order('starts_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(PASS_LIMIT);
    // A refused read is not an empty list: the map says the helpers could not be shown.
    if (error) throw new Error(`helper passes could not be read: ${error.message}`);

    const rows = ((data ?? []) as MapPassRow[])
      .filter((row) => row.family_id === ctx.familyId && isHelperTemplate(row.template))
      // Ended or switched off more than a week ago: off the map, still on the helpers page.
      .filter((row) => Date.parse(passEndedAt(row)) >= now - HELPER_PASS_HISTORY_DAYS * 86_400_000);
    if (rows.length === 0) return [];

    const childIds = [...new Set(rows.flatMap((row) => row.covered_member_ids ?? []))];
    const names = new Map<string, string>();
    if (childIds.length > 0) {
      const { data: members } = await supabase
        .from('family_members')
        .select('id, family_id, display_name')
        .eq('family_id', ctx.familyId)
        .in('id', childIds);
      for (const m of members ?? []) {
        if (m.family_id === ctx.familyId && m.display_name) names.set(m.id, m.display_name);
      }
    }

    const t = await getTranslations();
    return rows.map((row): AccessNode => {
      const template = row.template as HelperTemplate;
      const state = passState(row, new Date(now));
      const open = state === 'active' || state === 'scheduled';
      const kind = t(TEMPLATE_LABEL_KEYS[template]);
      const children = (row.covered_member_ids ?? []).map((id) => names.get(id)).filter((n): n is string => !!n);
      const sections = (row.sections ?? []).filter(isHelperSection) as HelperSection[];
      const details = [children.length > 0 ? t('accessMap.helperFor', { kind, names: children.join(', ') }) : kind];
      if (state === 'revoked') details.push(t('helpers.stateRevoked'));

      const actions: AccessAction[] = [];
      // Only a manager reaches here (isManager above), and every manager may change a pass, as on the helpers page.
      if (open) {
        actions.push({
          type: 'change_expiry', providerId: HELPER_PASS_PROVIDER_ID, nodeId: row.id,
          current: row.ends_at, latest: new Date(latestEnd({ template, starts_at: row.starts_at })).toISOString(),
        });
        actions.push({ type: 'revoke_grant', providerId: HELPER_PASS_PROVIDER_ID, nodeId: row.id });
      }
      return {
        id: row.id,
        ring: 'temporary',
        kind: 'helper_grant',
        label: row.helper_name,
        sublabel: details.join(' · '),
        avatar: TEMPLATE_AVATAR[template],
        startsAt: row.starts_at,
        expiresAt: open ? row.ends_at : passEndedAt(row),
        scope: sections.map((s) => t(SECTION_LABEL_KEYS[s])),
        status: statusForPass(state),
        actions,
      };
    });
  },

  /** Every manager of the family owns its passes, as on the helpers page; nobody else does. */
  async isOwner(ctx: AccessContext, nodeId: string) {
    if (!isManager(ctx.viewerRole) || typeof nodeId !== 'string' || !UUID_RE.test(nodeId)) return false;
    const supabase = await createServer();
    const { data, error } = await supabase
      .from('helper_passes')
      .select('id, family_id')
      .eq('id', nodeId)
      .eq('family_id', ctx.familyId)
      .maybeSingle();
    return !error && !!data && data.family_id === ctx.familyId;
  },

  async revoke(ctx, nodeId) {
    if (!isManager(ctx.viewerRole)) return { ok: false, reason: 'not_allowed' };
    if (typeof nodeId !== 'string' || !UUID_RE.test(nodeId)) return { ok: false, reason: 'not_found' };
    const supabase = await createServer();
    return refusalFor(await revokeHelperPass(supabase, { familyId: ctx.familyId, actorId: ctx.viewerUserId }, nodeId));
  },

  /**
   * Move the end LATER, up to the kind's longest. A pass always ends, so no
   * end is refused; so is an earlier end, because the pass's log records a
   * change of end as "extended" (switch it off to end it now).
   */
  async changeExpiry(ctx, nodeId, expiresAt) {
    if (!isManager(ctx.viewerRole)) return { ok: false, reason: 'not_allowed' };
    if (typeof nodeId !== 'string' || !UUID_RE.test(nodeId)) return { ok: false, reason: 'not_found' };
    if (expiresAt === null) return { ok: false, reason: 'invalid' };
    const wanted = Date.parse(expiresAt);
    if (!Number.isFinite(wanted)) return { ok: false, reason: 'invalid' };
    const supabase = await createServer();
    const result = await moveHelperPassEnd(supabase, { familyId: ctx.familyId, actorId: ctx.viewerUserId }, nodeId,
      (pass) => (wanted > Date.parse(pass.ends_at) ? wanted : null));
    return refusalFor(result);
  },
};
