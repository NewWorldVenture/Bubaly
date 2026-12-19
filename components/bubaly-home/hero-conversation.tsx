'use client';

// The hero's live half: meeting your bot (once), then the conversation.
//
// A member whose own bot answers (engine 'personal') and who has not named it
// yet meets it right here, above the composer: no separate setup page first.
// "Not met yet" is read in the browser, after the page is already drawn, from
// the same bot studio read the Bot studio uses (GET /api/bot/studio): the bot
// still carries the default name, or the bot server has no bot for the account
// yet (MeetYourBot sets it up). Remembered per browser once met or dismissed,
// and the bot's name is kept for the session so the bot server is asked once.
import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { BubalyConversation } from '@/components/bubaly-bot/conversation';
import { MeetYourBot } from '@/components/bubaly-bot/meet-your-bot';
import { DEFAULT_PERSONALIZATION } from '@/lib/bots/personalization';
import type { BubalyEngine } from '@/lib/bubaly-bot/types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { HOME_COMPOSER_ATTR } from './ask';

const MET_KEY = 'bubaly.home.metBot.v1';
const NAME_KEY = 'bubaly.home.botName.v1';

type MeetState = 'checking' | 'show' | 'hidden';

function readStorage(store: 'local' | 'session', key: string): string | null {
  try { return (store === 'local' ? window.localStorage : window.sessionStorage).getItem(key); } catch { return null; }
}
function writeStorage(store: 'local' | 'session', key: string, value: string) {
  try { (store === 'local' ? window.localStorage : window.sessionStorage).setItem(key, value); } catch { /* private mode: just ask again next time */ }
}

/** The bot's name from the studio read, or null when the read says nothing usable. */
export function botNameFrom(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const profile = (body as { profile?: unknown }).profile;
  if (!profile || typeof profile !== 'object') return null;
  const name = (profile as { name?: unknown }).name;
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : null;
}

export function HeroConversation({
  engine, memberName, suggestions,
}: {
  engine: BubalyEngine;
  memberName: string | null;
  suggestions: { label: string; prompt: string }[];
}) {
  const t = useTranslations();
  const [botName, setBotName] = useState<string | null>(null);
  const [meet, setMeet] = useState<MeetState>(engine === 'personal' ? 'checking' : 'hidden');

  useEffect(() => {
    if (engine !== 'personal') { setMeet('hidden'); return; }
    const met = readStorage('local', MET_KEY) === '1';
    const cached = readStorage('session', NAME_KEY);
    if (cached) setBotName(cached);
    if (met && cached) { setMeet('hidden'); return; }
    if (met) setMeet('hidden');
    const controller = new AbortController();
    fetch('/api/bot/studio', { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const name = res.ok ? botNameFrom(await res.json().catch(() => null)) : null;
        if (name && name !== DEFAULT_PERSONALIZATION.name) {
          setBotName(name);
          writeStorage('session', NAME_KEY, name);
          writeStorage('local', MET_KEY, '1');
          setMeet('hidden');
          return;
        }
        // Still the default name, or no bot on the server yet: meet it, unless
        // this browser already met or dismissed it.
        setMeet(met ? 'hidden' : 'show');
      })
      .catch((cause: unknown) => {
        if ((cause as { name?: string })?.name === 'AbortError') return;
        // The bot server did not answer: the conversation still works, so no
        // meeting card on a guess.
        setMeet('hidden');
      });
    return () => controller.abort();
  }, [engine]);

  const onReady = useCallback((name: string) => {
    const clean = name.trim();
    if (clean) {
      setBotName(clean);
      writeStorage('session', NAME_KEY, clean);
    }
    writeStorage('local', MET_KEY, '1');
    setMeet('hidden');
  }, []);

  const dismiss = useCallback(() => {
    writeStorage('local', MET_KEY, '1');
    setMeet('hidden');
  }, []);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {meet === 'show' && (
        <div className="relative animate-fade-in rounded-3xl border border-brand/25 bg-surface/60 p-4 shadow-glow sm:p-5">
          <button
            type="button"
            onClick={dismiss}
            className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full text-muted transition hover:bg-elevated hover:text-fg focus-ring coarse:min-h-11 coarse:min-w-11"
            aria-label={t('bubalyHome.meet.notNow')}
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
          <MeetYourBot memberName={memberName} onReady={onReady} />
        </div>
      )}
      <div {...{ [HOME_COMPOSER_ATTR]: '' }} className="min-w-0">
        <BubalyConversation
          engine={engine}
          variant="home"
          memberName={memberName}
          botName={botName}
          suggestions={suggestions}
          autoFocus
        />
      </div>
    </div>
  );
}
