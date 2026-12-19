// The AI Front Desk, reading the tables telephony actually writes.
//
// This route used to render a module that read `call_logs` and
// `front_desk_settings` (0092) — a call log a human typed and a screening
// toggle no webhook ever consulted. The Contact Center (0214) files every real
// inbound call as a `voice` row in `family_inbox_messages` and keeps the
// family's number on `family_contact_channels`, so those are what this page
// reads. The old tables stay readable as history and are no longer written.
//
// Both reads fail closed and independently: one failing renders a notice on
// that section, both failing renders a retryable error. An empty list and a
// database that did not answer are different facts, and this page never lets
// the second look like the first.
import type { Metadata } from 'next';
import { getTranslations } from '@/lib/i18n/server';
import { effectivePlanLevel, requireFeature } from '@/lib/supabase/auth';
import { FAMILY_EMAIL_MIN_PLAN_LEVEL } from '@/lib/constants/plans';
import { channelAddress, isClaimableEmailLocal } from '@/lib/contact-center/address';
import { resolveFamilyPlanLevel } from '@/lib/server/plan';
import { createServer } from '@/lib/supabase/server';
import { ErrorState } from '@/components/ui/states';
import { settleAll } from '@/lib/supabase/settle';
import {
  FrontDeskModule, type FrontDeskChannel, type FrontDeskCounts, type FrontDeskVoiceMessage,
} from '@/components/modules/front-desk-module';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.aiFrontDesk') };
}
export const dynamic = 'force-dynamic';

export default async function FrontDeskPage() {
  const t = await getTranslations();
  const ctx = await requireFeature('/dashboard/front-desk');
  const familyId = ctx.active.familyId;
  const supabase = await createServer();

  // The tiles are TOTALS and the list is the latest 100, so each tile reads
  // its exact count: with 140 calls the tiles said 100, and an urgent call
  // older than the hundredth was simply absent from "Urgent".
  const voiceCount = () => supabase.from('family_inbox_messages').select('id', { count: 'exact', head: true })
    .eq('family_id', familyId).eq('channel', 'voice');
  const [voiceResult, channelResult, callsResult, filedResult, urgentResult] = await settleAll([
    supabase
      .from('family_inbox_messages')
      .select('id, from_addr, body, ai_summary, ai_intent, ai_handled, status, occurred_at')
      .eq('family_id', familyId)
      .eq('channel', 'voice')
      .order('occurred_at', { ascending: false })
      .limit(100),
    supabase
      .from('family_contact_channels')
      .select('phone_number, email_local, provisioning_status, ai_concierge_enabled')
      .eq('family_id', familyId)
      .maybeSingle(),
    voiceCount(),
    voiceCount().eq('ai_handled', true),
    voiceCount().eq('ai_intent', 'urgent'),
  ]);

  if (voiceResult.error) console.error('[dashboard/front-desk] voice inbox read failed', voiceResult.error);
  if (channelResult.error) console.error('[dashboard/front-desk] contact channel read failed', channelResult.error);
  if (voiceResult.error && channelResult.error) {
    return <ErrorState message={t('frontDesk.couldNotLoadTheFrontDesk')} />;
  }
  // Shared email follows FAMILY_EMAIL_MIN_PLAN_LEVEL (every family in
  // one-plan mode, Family+ otherwise). Do not serialize the address to a
  // browser below it. Failure
  // to read the entitlement must not take down the independent voice desk.
  let familyEmail: string | null = null;
  const emailLocal = channelResult.error ? null : channelResult.data?.email_local;
  if (emailLocal && isClaimableEmailLocal(emailLocal)) {
    try {
      const level = await effectivePlanLevel(await resolveFamilyPlanLevel(supabase, familyId));
      if (level >= FAMILY_EMAIL_MIN_PLAN_LEVEL) familyEmail = channelAddress(emailLocal);
    } catch {
      console.error('[dashboard/front-desk] shared email entitlement unavailable');
    }
  }
  const channel = channelResult.data;
  // Pass just the voice fields this view consumes; never ship the raw local part.
  const voiceChannel: FrontDeskChannel | null = channel && !channelResult.error ? {
    phone_number: channel.phone_number,
    provisioning_status: channel.provisioning_status,
    ai_concierge_enabled: channel.ai_concierge_enabled,
  } : null;
  // A total the database did not give is not a number: the tile shows an em
  // dash for it, as it does when the list read failed.
  const total = (label: string, res: { count?: number | null; error: unknown }): number | null => {
    if (res.error) { console.error(`[dashboard/front-desk] ${label} count failed`, res.error); return null; }
    return typeof res.count === 'number' ? res.count : null;
  };
  const counts: FrontDeskCounts = { calls: total('calls', callsResult), filed: total('filed', filedResult), urgent: total('urgent', urgentResult) };

  return (
    <FrontDeskModule
      voice={(voiceResult.data ?? []) as FrontDeskVoiceMessage[]}
      channel={voiceChannel}
      familyEmail={familyEmail}
      counts={counts}
      unavailable={{ voice: Boolean(voiceResult.error), channel: Boolean(channelResult.error) }}
    />
  );
}
