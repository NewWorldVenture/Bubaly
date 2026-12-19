'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useTranslations } from '@/components/i18n/locale-provider';

/** The bot is runtime-owned. UI state never substitutes a locally made bot. */
export function BotLedOnboarding({ children, initialContinue = false }: { children: ReactNode; initialContinue?: boolean }) {
  const t = useTranslations();
  const [state, setState] = useState<'pending' | 'ready' | 'retry'>('pending');
  const [continueSetup, setContinueSetup] = useState(initialContinue);
  const live = useRef(true);
  const active = useRef(false);
  async function provision() {
    if (active.current) return;
    active.current = true;
    setState('pending');
    try {
      const response = await fetch('/api/bot/setup', { method: 'POST' });
      const result = await response.json();
      if (live.current) setState(response.ok && result.state === 'ready' ? 'ready' : 'retry');
    } catch { if (live.current) setState('retry'); }
    finally { active.current = false; }
  }
  useEffect(() => {
    live.current = true;
    void provision();
    return () => { live.current = false; };
  }, []);
  if (continueSetup) return children;
  return <section className="rounded-3xl border border-border bg-surface p-6 sm:p-8" aria-busy={state === 'pending'}>
    <h1 className="text-3xl font-bold">{t('botSetup.meetYourBot')}</h1>
    <p className="mt-3 text-muted">{t('botSetup.privateBot')}</p>
    <p className="mt-5" role="status">{state === 'pending' ? t('botSetup.settingUp') : state === 'ready' ? t('botSetup.ready') : t('botSetup.unconfirmed')}</p>
    {state === 'retry' && <button className="mt-5 min-h-11 rounded-lg bg-brand px-5 text-brand-fg" onClick={() => void provision()}>{t('botSetup.retry')}</button>}
    {/* Setting up the family never waits on the bot: the runtime keeps
        provisioning while the parent fills in the first screen, and Continue
        setup is offered from the start. Only the studio needs a ready bot. */}
    <div className="mt-5 flex flex-wrap gap-4">
      {state === 'ready' && <Link className="inline-flex min-h-11 items-center rounded-lg bg-brand px-5 text-brand-fg" href="/bot-studio?returnTo=onboarding">{t('botSetup.openStudio')}</Link>}
      <button className="min-h-11 px-3 underline" onClick={() => setContinueSetup(true)}>{t('botSetup.continueSetup')}</button>
    </div>
  </section>;
}
