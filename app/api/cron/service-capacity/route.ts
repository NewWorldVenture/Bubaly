import { NextRequest, NextResponse } from 'next/server';
import { getTranslations } from '@/lib/i18n/server';
import { getFormat } from '@/lib/utils/format-server';
import { hasCronAuthorization } from '@/lib/server/cron-auth';
import { runCapacityCheck } from '@/lib/admin/service-capacity/check';
import type { T } from '@/lib/admin/service-capacity/present';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Daily early warning for the services Bubaly runs on (Supabase, Vercel,
// GitHub, OpenRouter). Reads usage, stores it for the trend, and tells the
// super admins once when a service reaches 70 %, 90 % or is on course to hit
// its limit within 14 days. It never upgrades or buys anything.
//
// A second dispatch of the same day is harmless: each alert is claimed with a
// compare-and-swap on its last-sent time before it is sent (dedupe in
// lib/admin/service-capacity/check.ts), and the email carries an idempotency
// key for that alert and day. CRON_SECRET-gated.
export async function GET(req: NextRequest) {
  const t = await getTranslations();
  if (!hasCronAuthorization(req)) {
    return NextResponse.json({ error: t('adminDigest.unauthorized') }, { status: 401 });
  }
  try {
    const fmt = await getFormat('America/New_York');
    const summary = await runCapacityCheck(t as T, fmt);
    const ok = summary.failures === 0;
    return NextResponse.json({ ok, ...summary }, { status: ok ? 200 : 502 });
  } catch (e) {
    console.error('[service-capacity] run failed', e);
    return NextResponse.json({ ok: false, error: 'run_failed' }, { status: 500 });
  }
}
