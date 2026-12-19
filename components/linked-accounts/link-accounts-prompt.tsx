// The one-tap linking card on the home screens. Shown to a signed-in person
// who has not linked any calendar or email yet: one button per configured
// provider, the likeliest first (from their sign-in email), which goes
// straight to that provider's account picker with their address pre-filled.
// Server component; renders nothing when there is nothing to offer.

import Link from 'next/link';
import { cookies } from 'next/headers';
import { CalendarDays } from 'lucide-react';
import { getTranslations } from '@/lib/i18n/server';
import { SubmitButton } from '@/components/ui/submit-button';
import { createServiceClient } from '@/lib/supabase/server';
import { getAdapter } from '@/lib/sync/registry';
import { googleLinkEmailClient } from '@/lib/sync/providers/google';
import { LINK_PROVIDERS, LINK_PROVIDER_NAME, providerOrderFor, type LinkProvider } from '@/lib/linked-accounts/purposes';
import { listLinkedAccounts } from '@/lib/linked-accounts/read';
import { LINK_PROMPT_DISMISSED_COOKIE } from '@/components/linked-accounts/prompt-cookie';
import { dismissLinkPromptAction } from '@/components/linked-accounts/actions';

const PROVIDER_NAME = LINK_PROVIDER_NAME;

export async function LinkAccountsPrompt({ userId, familyId, email }: { userId: string; familyId: string; email: string | null }) {
  const jar = await cookies();
  if (jar.get(LINK_PROMPT_DISMISSED_COOKIE)?.value === '1') return null;
  const configured = LINK_PROVIDERS.filter((p) => !!getAdapter(p)?.isConfigured());
  const order = providerOrderFor(email, configured);
  if (order.length === 0) return null;
  try {
    const linked = await listLinkedAccounts(createServiceClient(), { userId, familyId });
    if (linked.length > 0) return null;
  } catch {
    return null;
  }
  const t = await getTranslations();
  const gmailOpen = !!googleLinkEmailClient();

  return (
    <section aria-labelledby="link-accounts-prompt" className="rounded-2xl border border-brand/30 bg-brand/5 p-4">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-text">
          <CalendarDays aria-hidden="true" className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h2 id="link-accounts-prompt" className="font-semibold">{t('linkedAccounts.prompt.title')}</h2>
            <p className="text-sm text-muted">{t('linkedAccounts.prompt.body')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {order.map((p, i) => (
              <form key={p} action={`/api/linked-accounts/${p}/start`} method="get">
                <input type="hidden" name="calendar" value="1" />
                {(p === 'microsoft' || gmailOpen) && <input type="hidden" name="email" value="1" />}
                <input type="hidden" name="me" value="1" />
                <button type="submit" className={i === 0
                  ? 'focus-ring inline-flex min-h-11 items-center rounded-md bg-brand px-4 text-sm font-semibold text-white'
                  : 'focus-ring inline-flex min-h-11 items-center rounded-md border border-border bg-surface px-4 text-sm font-semibold'}>
                  {t('linkedAccounts.continueWith', { provider: PROVIDER_NAME[p] })}
                </button>
              </form>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <Link href="/dashboard/linked-accounts" className="focus-ring inline-flex min-h-11 items-center font-medium text-brand-text">
              {t('linkedAccounts.prompt.moreOptions')}
            </Link>
            <form action={dismissLinkPromptAction}>
              <SubmitButton className="focus-ring inline-flex min-h-11 items-center text-muted">{t('linkedAccounts.prompt.notNow')}</SubmitButton>
            </form>
          </div>
          <p className="text-xs text-muted">{t('linkedAccounts.prompt.readOnly')}</p>
        </div>
      </div>
    </section>
  );
}
