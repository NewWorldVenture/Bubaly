'use client';
// "Meet your Bubaly": the member's first meeting with their own bot, inline on
// home. A name (prefilled, editable), a look from Bot Studio's shapes and
// colours, and one button. The steps behind "Say hi" are in
// lib/bubaly-bot/meet-flow.ts and reuse the onboarding setup call and the Bot
// Studio save, so nothing here can make a second bot or claim one that is not
// confirmed.
import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type JSX } from 'react';
import { Dices, Loader2 } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { BotAvatar } from '@/components/bubaly-bot/bot-avatar';
import { BotSymbol } from '@/components/bots/bot-symbol';
import { PALETTES, SYMBOLS, type PaletteChoice, type SymbolChoice } from '@/lib/bots/personalization';
import type { BotLook } from '@/lib/bubaly-bot/bot-look';
import {
  MEET_STORAGE_KEY, meetProfile, meetYourBot, readMeetDismissal, suggestBotLook, suggestBotName, writeMeetDismissal,
  type MeetOutcome, type MeetProgress,
} from '@/lib/bubaly-bot/meet-flow';

export type MeetYourBotProps = { memberName?: string | null; onReady?: (botName: string) => void; className?: string };

/** What the card is doing: editing, a step of "Say hi", or how it ended. */
export type MeetPhase = 'idle' | MeetProgress | Exclude<MeetOutcome['kind'], 'cancelled'>;

const PALETTE_CHOICES = Object.keys(PALETTES) as PaletteChoice[];
const BOT_STUDIO_HREF = '/bot-studio';
const SIGN_IN_HREF = '/login?redirect=/home';

function browserStorage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}
function subscribeStorage(onChange: () => void) {
  const listener = (event: StorageEvent) => { if (event.key === null || event.key === MEET_STORAGE_KEY) onChange(); };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

export function MeetYourBot({ memberName, onReady, className }: MeetYourBotProps): JSX.Element {
  // The server cannot read localStorage, so the card appears once the browser
  // has said it was not put off here ('ssr' renders nothing; no flash of a
  // card the member already dismissed).
  const stored = useSyncExternalStore(subscribeStorage, () => readMeetDismissal(browserStorage()) ?? 'show', () => 'ssr');
  const [hidden, setHidden] = useState(false);
  const [name, setName] = useState(() => suggestBotName(memberName));
  const [look, setLook] = useState<BotLook>(() => suggestBotLook(memberName));
  const [phase, setPhase] = useState<MeetPhase>('idle');
  const [readyName, setReadyName] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const ideas = useRef(1);
  const running = useRef(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const later = useCallback(() => {
    abort.current?.abort();
    writeMeetDismissal(browserStorage(), 'later');
    setHidden(true);
  }, []);

  async function sayHi(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const profile = meetProfile(name, look);
    if (!profile) { setInvalid(true); return; }
    running.current = true;
    const controller = new AbortController();
    abort.current = controller;
    const outcome = await meetYourBot(profile, {
      fetch: (input, init) => fetch(input, init), signal: controller.signal,
      onProgress: step => { if (!controller.signal.aborted) setPhase(step); },
    });
    running.current = false;
    if (outcome.kind === 'cancelled' || controller.signal.aborted) return;
    setPhase(outcome.kind);
    if (outcome.kind === 'ready') {
      setName(outcome.botName);
      setReadyName(outcome.botName);
      writeMeetDismissal(browserStorage(), 'met');
      onReady?.(outcome.botName);
    } else if (outcome.kind === 'ready_unconfirmed') {
      setReadyName(outcome.botName);
      writeMeetDismissal(browserStorage(), 'met');
    }
  }

  if (hidden || stored !== 'show') return <></>;
  return <MeetYourBotView className={className} memberName={memberName} name={name} look={look} phase={phase}
    invalid={invalid} readyName={readyName}
    onName={value => { setName(value); setInvalid(false); }}
    onAnotherName={() => { setName(suggestBotName(memberName, ideas.current++)); setInvalid(false); }}
    onLook={setLook} onSubmit={sayHi} onLater={later}
    onStart={() => { if (readyName) onReady?.(readyName); }} />;
}

export type MeetYourBotViewProps = {
  memberName?: string | null;
  name: string;
  look: BotLook;
  phase: MeetPhase;
  invalid?: boolean;
  /** The last confirmed name once the bot is ready. */
  readyName?: string | null;
  className?: string;
  onName?: (value: string) => void;
  onAnotherName?: () => void;
  onLook?: (look: BotLook) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  onLater?: () => void;
  onStart?: () => void;
};

/** The card itself, drawn from its state. Exported for tests and previews. */
export function MeetYourBotView(props: MeetYourBotViewProps): JSX.Element {
  const { memberName, name, look, phase, invalid = false, readyName, className = '' } = props;
  const t = useTranslations();
  const ids = useId();
  const busy = phase === 'waking' || phase === 'slow' || phase === 'saving';
  const done = phase === 'ready' || phase === 'ready_unconfirmed';
  const locked = busy || done;
  const shownName = name.trim() || suggestBotName(memberName);
  const symbolLabel: Record<SymbolChoice, string> = {
    spark: t('bubalyBot.meet.symbol.spark'), orbit: t('bubalyBot.meet.symbol.orbit'),
    leaf: t('bubalyBot.meet.symbol.leaf'), bot: t('bubalyBot.meet.symbol.bot'),
  };
  const paletteLabel: Record<PaletteChoice, string> = {
    violet: t('bubalyBot.meet.palette.violet'), teal: t('bubalyBot.meet.palette.teal'),
    amber: t('bubalyBot.meet.palette.amber'), blue: t('bubalyBot.meet.palette.blue'),
  };
  const status =
    phase === 'waking' ? t('bubalyBot.meet.waking', { name: shownName }) :
    phase === 'slow' ? t('bubalyBot.meet.slow', { name: shownName }) :
    phase === 'saving' ? t('bubalyBot.meet.saving', { name: shownName }) :
    phase === 'ready' ? t('bubalyBot.meet.ready', { name: readyName ?? shownName }) :
    phase === 'ready_unconfirmed' ? t('bubalyBot.meet.readyUnconfirmed') :
    phase === 'rejected' ? t('bubalyBot.meet.rejected') :
    phase === 'still_setting_up' ? t('bubalyBot.meet.stillSettingUp') :
    phase === 'signed_out' ? t('bubalyBot.meet.signedOut') :
    phase === 'unavailable' ? t('bubalyBot.meet.unavailable') : '';
  const trouble = phase === 'rejected' || phase === 'still_setting_up' || phase === 'signed_out' || phase === 'unavailable';
  const firstName = memberName?.trim().split(/\s+/)[0];

  return <section aria-labelledby={ids + '-title'} aria-busy={busy}
    className={`relative min-w-0 overflow-hidden rounded-3xl border border-border bg-surface p-4 shadow-sm sm:p-5 ${className}`}>
    <span aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full opacity-40 blur-3xl dark:opacity-15"
      style={{ background: PALETTES[look.palette].background }} />
    <div className="relative flex items-start gap-3 sm:gap-4">
      <div role="img" aria-label={t('bubalyBot.meet.preview', { name: shownName, look: symbolLabel[look.symbol], color: paletteLabel[look.palette] })}
        className={busy ? 'motion-safe:animate-pulse' : 'motion-safe:transition-transform motion-safe:hover:-rotate-6'}>
        <BotAvatar look={look} size={56} />
      </div>
      <div className="min-w-0 flex-1">
        <h2 id={ids + '-title'} className="text-lg font-semibold leading-tight">{t('bubalyBot.meet.title')}</h2>
        <p className="mt-1 text-sm text-muted">
          {firstName ? t('bubalyBot.meet.introNamed', { name: firstName }) : t('bubalyBot.meet.intro')}
        </p>
      </div>
      {!done && <button type="button" onClick={props.onLater}
        className="-mr-1 -mt-1 inline-flex shrink-0 items-center rounded-lg px-2 text-sm text-muted underline-offset-4 hover:text-fg hover:underline coarse:min-h-11 coarse:min-w-11">
        {t('bubalyBot.meet.later')}
      </button>}
    </div>

    <form className="relative mt-4 space-y-4" onSubmit={props.onSubmit} noValidate>
      <div>
        <label htmlFor={ids + '-name'} className="text-sm font-medium">{t('bubalyBot.meet.nameLabel')}</label>
        <div className="mt-1.5 flex gap-2">
          <input id={ids + '-name'} type="text" value={name} maxLength={64} disabled={locked}
            autoComplete="off" autoCapitalize="words" spellCheck={false} enterKeyHint="send"
            aria-invalid={invalid} aria-describedby={ids + (invalid ? '-error' : '-hint')}
            onChange={event => props.onName?.(event.target.value)}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-input bg-bg px-3 text-base text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60 sm:text-sm" />
          <button type="button" onClick={props.onAnotherName} disabled={locked} aria-label={t('bubalyBot.meet.anotherName')}
            className="inline-grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border text-muted transition hover:text-fg disabled:opacity-50">
            <Dices className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {invalid
          ? <p id={ids + '-error'} role="alert" className="mt-1 text-xs text-danger">{t('bubalyBot.meet.invalidName')}</p>
          : <p id={ids + '-hint'} className="mt-1 text-xs text-muted">{t('bubalyBot.meet.nameHint')}</p>}
      </div>

      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <fieldset disabled={locked} className="min-w-0">
          <legend className="text-sm font-medium">{t('bubalyBot.meet.lookLabel')}</legend>
          <div className="mt-1.5 flex gap-2">
            {SYMBOLS.map(symbol => <label key={symbol} className="relative cursor-pointer">
              <input type="radio" name={ids + '-symbol'} value={symbol} checked={look.symbol === symbol}
                onChange={() => props.onLook?.({ ...look, symbol })} className="peer sr-only" />
              <span title={symbolLabel[symbol]}
                className="grid h-12 w-12 place-items-center rounded-full border border-border transition peer-checked:border-transparent peer-checked:ring-2 peer-checked:ring-brand peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand peer-disabled:opacity-60"
                style={{ background: PALETTES[look.palette].background, color: PALETTES[look.palette].foreground }}>
                <BotSymbol value={symbol} size={26} />
                <span className="sr-only">{symbolLabel[symbol]}</span>
              </span>
            </label>)}
          </div>
        </fieldset>
        <fieldset disabled={locked} className="min-w-0">
          <legend className="text-sm font-medium">{t('bubalyBot.meet.colorLabel')}</legend>
          <div className="mt-1.5 flex gap-2">
            {PALETTE_CHOICES.map(palette => <label key={palette} className="relative cursor-pointer">
              <input type="radio" name={ids + '-palette'} value={palette} checked={look.palette === palette}
                onChange={() => props.onLook?.({ ...look, palette })} className="peer sr-only" />
              <span title={paletteLabel[palette]}
                className="grid h-12 w-12 place-items-center rounded-full transition peer-checked:ring-2 peer-checked:ring-brand peer-checked:ring-offset-2 peer-checked:ring-offset-surface peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-brand peer-disabled:opacity-60">
                <span aria-hidden="true" className="h-8 w-8 rounded-full border border-black/10"
                  style={{ background: PALETTES[palette].background, boxShadow: `inset 0 0 0 6px ${PALETTES[palette].background}, inset 0 0 0 16px ${PALETTES[palette].foreground}` }} />
                <span className="sr-only">{paletteLabel[palette]}</span>
              </span>
            </label>)}
          </div>
        </fieldset>
      </div>

      <p role="status" aria-live="polite" aria-atomic="true"
        className={`min-h-5 text-sm ${trouble ? 'text-warning' : done ? 'text-success' : 'text-muted'}`}>{status}</p>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {phase === 'signed_out'
          ? <Link href={SIGN_IN_HREF}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-brand px-5 font-semibold text-brand-fg transition hover:brightness-95 sm:flex-none">
              {t('bubalyBot.meet.signIn')}
            </Link>
          : phase === 'ready_unconfirmed'
          ? <button type="button" onClick={props.onStart}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-brand px-5 font-semibold text-brand-fg transition hover:brightness-95 sm:flex-none">
              {t('bubalyBot.meet.startChatting')}
            </button>
          : !done && <button type="submit" disabled={busy}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-brand px-5 font-semibold text-brand-fg transition hover:brightness-95 disabled:cursor-wait disabled:opacity-80 sm:flex-none">
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {phase === 'still_setting_up' || phase === 'unavailable' ? t('bubalyBot.meet.tryAgain') : t('bubalyBot.meet.sayHi')}
            </button>}
        <Link href={BOT_STUDIO_HREF}
          className="inline-flex items-center text-sm text-muted underline underline-offset-4 hover:text-fg coarse:min-h-11">
          {t('bubalyBot.meet.moreOptions')}
        </Link>
      </div>
    </form>
  </section>;
}
