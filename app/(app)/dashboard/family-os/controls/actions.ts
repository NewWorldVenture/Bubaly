'use server';

// Family OS → Bot controls (spec §15): pause any bot.
//
// The other two controls on the page — revoking permissions and deleting
// memories — reuse the actions that already own them (dashboard/trust and
// settings/ai-actions), so there is one writer per table and one set of rules.
//
// Pausing a specialist agent is a change to `family_ai_settings`, written
// through `updateAISettings`: the same service the Settings → Bubaly AI page
// uses, so the manager check and validation are the service's, and the tool
// gate reads exactly what this writes.
import { revalidatePath } from 'next/cache';
import { getTranslations } from '@/lib/i18n/server';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { scopeFromUserContext } from '@/lib/services/scope';
import { loadAISettings, updateAISettings } from '@/lib/services/ai-settings';
import { isManager } from '@/lib/constants/roles';
import { logAudit } from '@/lib/server/audit';
import { SPECIALIST_AGENT_BY_KEY, agentNameKey, agentState, pauseAgentBehavior, resumeAgentBehavior } from '@/lib/family-os/agents';

export type ControlResult = { ok: true; message: string } | { ok: false; error: string };

const PAGES = ['/dashboard/family-os', '/dashboard/family-os/controls', '/dashboard/settings'];

export async function setAgentPausedAction(input: { agentKey: string; paused: boolean }): Promise<ControlResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return { ok: false, error: t('familyOsControlActions.onlyAParentOrAdult') };
  const agent = SPECIALIST_AGENT_BY_KEY[input.agentKey];
  if (!agent) return { ok: false, error: t('familyOsControlActions.thatBotIsNotOne') };

  const db = await createServer();
  const scope = scopeFromUserContext(ctx, db);
  // The STRICT read: the pause is computed from what is saved, so a failed
  // read must not write the defaults back over the family's other settings.
  const current = await loadAISettings(scope);
  if (!current.ok) return { ok: false, error: t('familyOsControlActions.couldNotReadTheCurrent') };

  const categoryBehavior = input.paused
    ? pauseAgentBehavior(current.data.categoryBehavior, agent)
    : resumeAgentBehavior(current.data.categoryBehavior, agent);
  const saved = await updateAISettings(scope, { categoryBehavior });
  if (!saved.ok) return { ok: false, error: saved.error };

  // Read back what the save returned, not what was asked: a pause that did
  // not land must not be reported as one.
  const state = agentState(saved.data, agent);
  const name = t(agentNameKey(agent));
  if (input.paused && state !== 'paused' && state !== 'off') {
    return { ok: false, error: t('familyOsControlActions.couldNotBePaused', { name }) };
  }

  await logAudit(db, {
    familyId: ctx.active.familyId, actorId: ctx.user.id,
    action: 'update', resource: 'family_ai_settings',
    metadata: { agent: agent.key, paused: input.paused, domains: agent.domains },
  });
  for (const page of PAGES) revalidatePath(page);

  if (input.paused) return { ok: true, message: t('familyOsControlActions.isPaused', { name }) };
  return state === 'active'
    ? { ok: true, message: t('familyOsControlActions.isBackOn', { name }) }
    : { ok: true, message: t('familyOsControlActions.resumedButFamilyWide', { name }) };
}
