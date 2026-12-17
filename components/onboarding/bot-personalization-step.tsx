'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  DEFAULT_PERSONALIZATION, PALETTES, SYMBOLS, checkSaveOutcome,
  normalizePersonalization, targetKey, validTarget,
  type BotTarget, type PaletteChoice, type PersistencePort,
  type Personalization, type SaveRequest, type SymbolChoice,
} from '../../lib/bots/personalization';

export type PersonalizationCopy = Readonly<{
  eyebrow: string; title: string; description: string;
  name: string; nameHint: string; invalidName: string; preview: string;
  symbol: string; palette: string;
  symbols: Record<SymbolChoice, string>; palettes: Record<PaletteChoice, string>;
  studio: string; remix: string; remixHint: string; hello: string; suggestName: string; nameIdeas: readonly string[];
  save: string; applyPreview: string; saving: string; pendingNotice: string; skip: string; continue: string;
  saved: string; previewUpdated: string; rejected: string; conflict: string; unknown: string;
  unavailable: string; fixtureNotice: string;
}>;
type Props = Readonly<{
  target: BotTarget | null;
  copy: PersonalizationCopy;
  /** Omitted by default. This candidate supplies no runtime adapter. */
  persistence?: PersistencePort;
  onContinue: (result: Readonly<{
    runtimeBotId: string | null;
    attemptId: string | null;
    disposition: 'skipped' | 'previewed' | 'confirmed' | 'unconfirmed';
  }>) => void;
}>;

function Symbol({ value }: { value: SymbolChoice }) {
  return <svg viewBox="0 0 64 64" width="64" height="64" fill="none"
    stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true" focusable="false">
    {value === 'spark' && <><path d="M32 8l6 17 18 7-18 6-6 18-7-18-17-6 17-7z" /><path d="M49 8v10M44 13h10" /></>}
    {value === 'orbit' && <><circle cx="32" cy="32" r="12" /><ellipse cx="32" cy="32" rx="27" ry="10" transform="rotate(-35 32 32)" /><circle cx="50" cy="15" r="3" fill="currentColor" /></>}
    {value === 'leaf' && <><path d="M16 48C3 21 29 10 52 12c1 27-9 42-28 37" /><path d="M13 55l29-30M25 43l-1-13M34 34h11" /></>}
    {value === 'bot' && <><rect x="12" y="20" width="40" height="33" rx="12" /><path d="M32 20V10M7 31v11M57 31v11M25 43h14" /><circle cx="32" cy="8" r="2" /><circle cx="24" cy="32" r="2" fill="currentColor" /><circle cx="40" cy="32" r="2" fill="currentColor" /></>}
  </svg>;
}

function Character({ value, id }: { value: SymbolChoice; id: string }) {
  const fill = `url(#${id}-shell)`;
  return <svg viewBox="0 0 280 220" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={id + '-shell'} x1="0" y1="25" x2="155" y2="190" gradientUnits="userSpaceOnUse">
        <stop stopColor="#fff"/><stop offset=".45" stopColor="var(--bp-tint)"/><stop offset="1" stopColor="var(--bp-accent)"/>
      </linearGradient>
      <radialGradient id={id + '-visor'} cx=".65" cy=".24" r=".8">
        <stop stopColor="#32365b"/><stop offset="1" stopColor="#18152e"/>
      </radialGradient>
    </defs>
    <ellipse cx="139" cy="199" rx="75" ry="9" fill="#08051d" opacity=".37"/>
    {value === 'orbit' && <ellipse cx="140" cy="122" rx="125" ry="45" transform="rotate(-19 140 122)" stroke="var(--bp-accent)" strokeWidth="2" opacity=".65"/>}
    {value === 'leaf' && <path d="M140 62c-4-24 12-42 37-42-2 26-15 40-37 42Zm0 0c-20 2-37-10-39-30 20 0 37 11 39 30Z" fill={fill}/>}
    {value === 'bot' && <><path d="M139 70V33" stroke="var(--bp-tint)" strokeWidth="8" strokeLinecap="round"/><circle cx="139" cy="30" r="11" fill="var(--bp-accent)"/></>}
    {value === 'spark' && <path d="m141 10 8 19 20 8-20 8-8 20-8-20-20-8 20-8z" fill="var(--bp-accent)"/>}
    <rect x="46" y="97" width="26" height="43" rx="13" fill="var(--bp-accent)" transform="rotate(-13 46 97)"/>
    <rect x="206" y="93" width="26" height="43" rx="13" fill="var(--bp-accent)" transform="rotate(13 206 93)"/>
    <path d="M79 146c-1 24 13 41 35 42l47-1c25-1 42-19 39-44z" fill={fill}/>
    <rect x="66" y="60" width="149" height="110" rx="47" fill={fill} transform="rotate(-4 140 115)"/>
    <path d="M89 87c9-10 25-15 39-15" stroke="white" strokeWidth="5" opacity=".72" strokeLinecap="round"/>
    <rect x="86" y="82" width="111" height="70" rx="30" fill={`url(#${id}-visor)`} transform="rotate(-4 140 115)"/>
    <path d="M109 114q7-13 14-1m34-3q7-13 14-1m-41 16q12 9 22-2" stroke="var(--bp-tint)" strokeWidth="5" strokeLinecap="round"/>
    <circle cx="104" cy="126" r="4" fill="#f6a2cc" opacity=".75"/><circle cx="176" cy="121" r="4" fill="#f6a2cc" opacity=".75"/>
    {value === 'orbit' && <path d="M245 83c15-2 22 0 23 7 4 20-47 51-115 70S26 185 21 165" stroke="var(--bp-accent)" strokeWidth="4" strokeLinecap="round"/>}
    <circle cx="233" cy="60" r="5" fill="var(--bp-tint)"/><path d="m36 59 4 9 9 4-9 4-4 9-4-9-9-4 9-4z" fill="var(--bp-accent)"/>
  </svg>;
}

const accents: Record<PaletteChoice, string> = {
  violet: '#ba94f8', teal: '#59e4ca', amber: '#ffc774', blue: '#8cb8ff',
};

export function BotPersonalizationStep(props: Props) {
  // Account/bot/revision changes discard draft and pending response handling.
  return <Step key={targetKey(props.target)} {...props} />;
}
function Step({ target, copy, persistence, onContinue }: Props) {
  const bound = validTarget(target) ? target : null;
  const [profile, setProfile] = useState<Personalization>(bound?.profile ?? DEFAULT_PERSONALIZATION);
  const [phase, setPhase] = useState<'idle' | 'pending' | 'confirmed' | 'rejected' | 'conflict' | 'unknown'>('idle');
  const [invalid, setInvalid] = useState(false);
  const [remixCount, setRemixCount] = useState(0);
  const [remixMessage, setRemixMessage] = useState('');
  const blocked = useRef(false);
  const attempt = useRef<string | null>(null);
  const closed = useRef(false);
  const live = useRef(true);
  const ids = useId();
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const normalized = normalizePersonalization(profile);
  const editable = phase === 'idle' || phase === 'rejected';
  const previewName = normalized?.name || bound?.profile.name || DEFAULT_PERSONALIZATION.name;
  const palette = PALETTES[profile.palette];
  const update = (next: Personalization) => { setProfile(next); setInvalid(false); };

  function remix() {
    if (!editable || closed.current) return;
    const looks = [
      { symbol: 'orbit', palette: 'teal' },
      { symbol: 'spark', palette: 'amber' },
      { symbol: 'leaf', palette: 'violet' },
      { symbol: 'bot', palette: 'blue' },
    ] as const;
    const alternatives = looks.filter(({ symbol, palette }) => symbol !== profile.symbol || palette !== profile.palette);
    const look = alternatives[Math.floor(Math.random() * alternatives.length)];
    const next = { ...profile, ...look };
    update(next);
    setRemixCount(count => count + 1);
    setRemixMessage([previewName, copy.symbols[next.symbol], copy.palettes[next.palette]].join(', '));
  }

  function suggestName() {
    if (!editable || closed.current) return;
    const validNames = Array.from(new Set(copy.nameIdeas
      .map(name => normalizePersonalization({ ...profile, name })?.name)
      .filter((name): name is string => name !== undefined && name !== normalized?.name)));
    if (!validNames.length) return;
    const name = validNames[Math.floor(Math.random() * validNames.length)];
    update({ ...profile, name });
    setRemixMessage([name, copy.symbols[profile.symbol], copy.palettes[profile.palette]].join(', '));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (closed.current || blocked.current || !editable || !bound || !persistence) return;
    if (!normalized) { setInvalid(true); return; }
    blocked.current = true;
    setPhase('pending');
    const request: SaveRequest = Object.freeze({
      scopeKey: bound.scopeKey, runtimeBotId: bound.runtimeBotId,
      expectedRevision: bound.revision, attemptId: crypto.randomUUID(),
      profile: normalized,
    });
    attempt.current = request.attemptId;
    let outcome: ReturnType<typeof checkSaveOutcome>;
    try { outcome = checkSaveOutcome(request, await persistence.save(request)); }
    catch { outcome = { kind: 'unknown' }; }
    if (!live.current || closed.current) return;
    if (outcome.kind === 'confirmed') {
      setProfile(outcome.profile);
      setPhase('confirmed');
    } else {
      setPhase(outcome.kind);
      // Only a scoped, definite refusal permits another manual submission.
      if (outcome.kind === 'rejected') blocked.current = false;
    }
  }
  function proceed() {
    if (closed.current) return;
    closed.current = true;
    onContinue({
      runtimeBotId: bound?.runtimeBotId ?? null,
      attemptId: attempt.current,
      disposition: phase === 'confirmed' ? (persistence?.mode === 'fixture' ? 'previewed' : 'confirmed') :
        phase === 'pending' || phase === 'unknown' ? 'unconfirmed' : 'skipped',
    });
  }
  const status = phase === 'pending' ? copy.pendingNotice :
    phase === 'confirmed' ? (persistence?.mode === 'fixture' ? copy.previewUpdated : copy.saved) :
    phase === 'unknown' ? copy.unknown : phase === 'conflict' ? copy.conflict : phase === 'rejected' ? copy.rejected :
    !bound || !persistence ? copy.unavailable : '';
  return <section className="bp" aria-labelledby={ids + '-title'}>
    <div className="bp-kicker">{copy.eyebrow}</div>
    <h1 id={ids + '-title'}>{copy.title}</h1>
    <p className="bp-intro">{copy.description}</p>
    {persistence?.mode === 'fixture' && <p className="bp-notice">{copy.fixtureNotice}</p>}
    <div className="bp-layout">
    <div className="bp-preview" style={{ '--bp-tint': palette.background, '--bp-accent': accents[profile.palette] } as CSSProperties}>
      <p className="bp-studio">{copy.studio}</p>
      <span className="bp-orbit" aria-hidden="true" />
      <span className="bp-floater bp-fl-a" aria-hidden="true">✦</span>
      <span className="bp-floater bp-fl-b" aria-hidden="true">✧</span>
      <span className="bp-floater bp-fl-c" aria-hidden="true">✦</span>
      <div className="bp-face" key={profile.symbol + ':' + profile.palette + ':' + remixCount}
        role="img"
        aria-label={[previewName, copy.symbols[profile.symbol], copy.palettes[profile.palette]].join(', ')}
        >
        <Character value={profile.symbol} id={ids + '-character'} />
      </div>
      <strong><span className="bp-visually-hidden">{copy.hello} </span><bdi>{previewName}</bdi></strong>
      <p className="bp-caption">{copy.preview}</p>
      <button type="button" className="bp-remix" disabled={!editable} onClick={remix} aria-describedby={ids + '-remix-hint'}>
        <span aria-hidden="true">↻</span>{copy.remix}
      </button>
      <p className="bp-remix-hint" id={ids + '-remix-hint'}>{copy.remixHint}</p>
      <span className="bp-visually-hidden" aria-live="polite" aria-atomic="true">{remixMessage}</span>
    </div>
    <form className="bp-form" onSubmit={submit} noValidate>
      <div className="bp-name-row">
        <label className="bp-name" htmlFor={ids + '-name'}>{copy.name}</label>
        <button className="bp-name-idea" type="button" disabled={!editable} onClick={suggestName}>
          {copy.suggestName}
        </button>
      </div>
      <input id={ids + '-name'} className="bp-input" autoComplete="off" type="text"
        value={profile.name} disabled={!editable} aria-invalid={invalid}
        aria-describedby={ids + '-hint' + (invalid ? ' ' + ids + '-error' : '')}
        onChange={event => update({ ...profile, name: event.target.value })} />
      <p id={ids + '-hint'} className="bp-hint">{copy.nameHint}</p>
      {invalid && <p id={ids + '-error'} className="bp-error" role="alert">{copy.invalidName}</p>}
      <fieldset disabled={!editable}><legend>{copy.symbol}</legend><div className="bp-options">
        {SYMBOLS.map(symbol => <label className="bp-choice" key={symbol}>
          <input type="radio" name={ids + '-symbol'} value={symbol}
            checked={profile.symbol === symbol} onChange={() => update({ ...profile, symbol })} />
          <span className="bp-tile"><Symbol value={symbol} />{copy.symbols[symbol]}</span>
        </label>)}
      </div></fieldset>
      <fieldset disabled={!editable}><legend>{copy.palette}</legend><div className="bp-options">
        {(Object.keys(PALETTES) as PaletteChoice[]).map(color => <label className="bp-choice" key={color}>
          <input type="radio" name={ids + '-palette'} value={color}
            checked={profile.palette === color} onChange={() => update({ ...profile, palette: color })} />
          <span className="bp-tile"><span className="bp-swatch" aria-hidden="true"
            style={{ background: PALETTES[color].background }} />{copy.palettes[color]}</span>
        </label>)}
      </div></fieldset>
      <p className="bp-status" role="status" aria-live="polite" aria-atomic="true">{status}</p>
      <div className="bp-actions">
        <button className="bp-primary" type="submit" disabled={!bound || !persistence || !editable}>
          {phase === 'pending' ? copy.saving : persistence?.mode === 'fixture' ? copy.applyPreview : copy.save}
        </button>
        <button className="bp-secondary" type="button" onClick={proceed}>
          {phase === 'idle' || phase === 'rejected' ? copy.skip : copy.continue}
        </button>
      </div>
    </form>
    </div>
  </section>;
}
