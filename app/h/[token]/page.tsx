// app/h/[token]/page.tsx — the helper pass: one card of household information
// and the family's Chief of Staff, for a babysitter, grandparent, tutor or
// house sitter who is not a family member and has no login.
//
// PUBLIC (lib/auth/route-access.ts): the unguessable, time-limited token in the
// path IS the authorization. It is shape-checked before any read, looked up by
// its hash, judged by the clock and the family's standing
// (lib/helpers/server.ts), and the page is rate-limited per address and per
// pass. A link that does not open now says why in words that name nobody.
//
// Never indexed, never cached, and the link is never sent on as a referrer.
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { createServiceClient } from '@/lib/supabase/server';
import { getTranslations } from '@/lib/i18n/server';
import { clientIp } from '@/lib/server/rate-limit';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { looksLikePassToken } from '@/lib/helpers/pass';
import { loadHelperCard } from '@/lib/helpers/load-card';
import {
  HELPER_IP_LIMITS, findUsablePass, helperIpKey, limitHelperPass, markOpened, readHelperNotes, readHelperQuestions,
} from '@/lib/helpers/server';
import { FamilyTimeZoneProvider } from '@/components/i18n/locale-provider';
import { HelperCardView } from '@/components/helpers/helper-card-view';
import { HelperPassClosed } from '@/components/helpers/helper-pass-closed';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return {
    title: t('helpers.pageTitleHelper'),
    robots: { index: false, follow: false, nocache: true },
    referrer: 'no-referrer',
  };
}
export const dynamic = 'force-dynamic';

export default async function HelperPassPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!looksLikePassToken(token)) return <HelperPassClosed kind="not_found" />;

  const db = createServiceClient();
  const limited = await enforceRequestRateLimit(db, helperIpKey('open', clientIp(await headers())), { limit: HELPER_IP_LIMITS.open });
  if (!limited.ok) return <HelperPassClosed kind="rate_limited" />;

  const now = new Date();
  const found = await findUsablePass(db, token, now);
  if ('error' in found) return <HelperPassClosed kind={found.error} startsAt={found.startsAt ?? null} />;
  const { pass } = found;
  const passLimited = await limitHelperPass(pass.id, 'open');
  if (!passLimited.ok) return <HelperPassClosed kind="rate_limited" />;

  let card;
  try {
    card = await loadHelperCard(db, pass, now);
  } catch (e) {
    console.error('[h/token] card read failed', { error: e instanceof Error ? e.message : 'unknown' });
    return <HelperPassClosed kind="unavailable" />;
  }
  const [questions, notes] = await Promise.all([readHelperQuestions(db, pass), readHelperNotes(db, pass)]);
  if (!questions || !notes) return <HelperPassClosed kind="unavailable" />;
  await markOpened(db, pass, now);

  return (
    <FamilyTimeZoneProvider timeZone={card.timezone}>
      <HelperCardView token={token} card={card} initialQuestions={questions} initialNotes={notes} />
    </FamilyTimeZoneProvider>
  );
}
