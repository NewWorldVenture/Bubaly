import { NextRequest, NextResponse } from 'next/server';
import { getTranslations } from '@/lib/i18n/server';
import { createServiceClient } from '@/lib/supabase/server';
import { hasCronAuthorization } from '@/lib/server/cron-auth';
import { dueBots, runBots } from '@/lib/marketing-bots/runner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Marketing bots' scheduled round: each active bot whose cadence is due writes
// its drafts (directors first, so their briefs reach the others this round).
// Bots only ever write drafts; nothing here publishes, sends or spends.
//
// Daily in both vercel.json and scripts/cron-dispatch.mjs. A second dispatch
// of the same round is harmless: every bot is claimed with a compare-and-set
// before its model call, a bot claimed by another caller is skipped, and a bot
// that already ran today is no longer due.
const BUDGET_MS = 210_000;

export async function GET(req: NextRequest) {
  const t = await getTranslations();
  if (!hasCronAuthorization(req)) {
    return NextResponse.json({ error: t('adminMarketingBots.cronUnauthorized') }, { status: 401 });
  }
  try {
    const summary = await runBots(createServiceClient(), dueBots, { trigger: 'schedule', actorId: null, budgetMs: BUDGET_MS });
    if (summary.error) {
      console.error('[cron/marketing-bots] could not read the bots', summary.error);
      return NextResponse.json({ error: t('adminMarketingBots.cronReadFailed') }, { status: 500 });
    }
    const failures = summary.ran.filter((r) => r.status === 'failed').length;
    const body = {
      considered: summary.considered,
      ran: summary.ran.filter((r) => r.status === 'ok').length,
      skipped: summary.ran.filter((r) => r.status === 'skipped').length,
      deferred: summary.deferred,
      drafts: summary.ran.reduce((n, r) => n + r.drafts, 0),
      failures,
      ok: failures === 0,
    };
    // A failed bot must show in the status code: Vercel Cron's status is the only
    // signal a scheduled run leaves outside the bots' own history.
    return NextResponse.json(body, { status: failures === 0 ? 200 : 502 });
  } catch (err) {
    console.error('[cron/marketing-bots] run failed', err instanceof Error ? err.name : 'unknown');
    return NextResponse.json({ error: t('adminMarketingBots.cronRunFailed') }, { status: 500 });
  }
}
