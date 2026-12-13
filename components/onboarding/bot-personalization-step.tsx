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

const styles = `
.bp{font-family:ui-sans-serif,system-ui,sans-serif;color:#223b34;max-width:920px;width:100%;margin:auto;box-sizing:border-box}
.bp *{box-sizing:border-box}.bp h1{font-size:clamp(34px,6.5vw,59px);letter-spacing:-.07em;line-height:.98;margin:12px 0 14px;max-width:650px}
.bp p{line-height:1.5}.bp-intro{margin:0 0 22px;color:#476057;font-size:16px;max-width:510px}
.bp-kicker,.bp-studio{font-size:11px;font-weight:800;letter-spacing:1.9px;text-transform:uppercase}
.bp-kicker{display:inline-flex;gap:10px;align-items:center}.bp-kicker:before{content:'';width:9px;height:9px;background:#496b5e;border-radius:50%;box-shadow:0 0 0 4px #dae7cd;margin-left:4px}
.bp-layout{display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:start}
.bp-preview{position:relative;isolation:isolate;overflow:hidden;border:1px solid #ded7cf;border-radius:30px;background:radial-gradient(ellipse at 50% 42%,var(--bp-tint,#eee8ff),#faf7ef 73%);padding:22px;text-align:center;min-height:410px;display:flex;flex-direction:column;align-items:center}
.bp-preview:before{content:'';position:absolute;inset:0;z-index:-1;background:radial-gradient(#5365564a .8px,transparent .8px) 0 0 / 15px 15px;mask-image:linear-gradient(#000 0%,transparent 85%)}
.bp-orbit{position:absolute;width:min(68%,280px);aspect-ratio:1;border-radius:50%;border:1px solid #3f5b5125;top:29%;left:50%;transform:translate(-50%,-28%);z-index:-1}
.bp-orbit:after{content:'';position:absolute;inset:-19px;border:1px dashed #3f5b5145;border-radius:50%}
.bp-floater{position:absolute;font-size:clamp(22px,4vw,37px);color:#344f46;pointer-events:none}.bp-fl-a{top:22%;left:17%}.bp-fl-b{top:42%;right:14%;font-size:22px}.bp-fl-c{top:57%;left:19%;font-size:15px}
.bp-studio{color:#38554a;border:1px solid #506e6150;border-radius:999px;background:#fff9;padding:7px 12px;margin:0}
.bp-face{width:clamp(114px,20vw,162px);aspect-ratio:1;margin:44px auto 22px;display:grid;place-items:center;border-radius:36%;border:3px solid #fff;box-shadow:0 21px 35px #233d3524,inset 0 0 0 1px #24352f20;animation:bp-pop .45s cubic-bezier(.2,.65,.25,1) both}
.bp-face svg{width:65%;height:65%}.bp-preview strong{display:block;font-size:clamp(30px,5vw,45px);line-height:1.04;letter-spacing:-.055em;overflow-wrap:anywhere;max-width:100%;unicode-bidi:isolate}
.bp-caption{font-size:13px;color:#415b51;margin:7px 0 17px}.bp .bp-remix{background:#fffaf0;color:#213b33;border:1px solid #526f60;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:8px 14px}
.bp-remix span{font-size:20px}.bp-remix-hint{font-size:12px;color:#415b51;margin:8px 0 0}
.bp-form{border:1px solid #e2e8dc;border-radius:25px;padding:19px;background:#fffefa;min-width:0}
.bp label,.bp legend{font-size:14px;font-weight:700}.bp-name{display:block;margin-bottom:8px}
.bp-input{display:block;width:100%;min-height:48px;border:1px solid #859d8d;border-radius:12px;background:white;color:#253e36;padding:10px 13px;font-size:16px}
.bp-name-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px}.bp-name-row .bp-name{margin:0}.bp .bp-name-idea{color:#355d4d;padding:4px 7px;background:transparent;border:0;text-decoration:underline;text-underline-offset:3px;min-height:44px}
.bp-hint{font-size:12px;color:#475e53;margin:6px 0 17px}.bp-error{color:#9b2929;font-size:13px;margin:6px 0}
.bp fieldset{border:0;padding:0;margin:0 0 17px;min-width:0}.bp legend{padding:0;margin-bottom:9px}
.bp-options{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px}
.bp-choice{position:relative;min-width:0}.bp-choice input{position:absolute;opacity:0;width:1px;height:1px}
.bp-tile{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:66px;padding:8px 3px;border:1px solid #b7c5bb;border-radius:13px;background:#fff;font-size:12px;cursor:pointer;overflow-wrap:anywhere;text-align:center}
.bp-tile svg{width:26px;height:26px}.bp-choice input:checked+.bp-tile{border:2px solid #365e4c;padding:7px 2px;background:#eaf3e7;box-shadow:inset 0 0 0 1px white}
.bp-choice input:focus-visible+.bp-tile,.bp button:focus-visible,.bp-input:focus-visible{outline:3px solid #2b62b8;outline-offset:3px}
.bp-choice input:disabled+.bp-tile{opacity:.65;cursor:default}.bp-swatch{width:26px;height:26px;border-radius:50%;border:1px solid #00000036}
.bp-status{font-size:13px;line-height:1.5;margin:10px 0;color:#475e53;min-height:20px}
.bp-actions{display:flex;gap:9px;flex-wrap:wrap}.bp button{min-height:45px;border-radius:12px;padding:9px 12px;font:inherit;font-size:14px;font-weight:720;cursor:pointer}
.bp-primary{border:1px solid #264d3f;background:#264d3f;color:#fff;flex:1}.bp-secondary{border:1px solid #8da296;background:transparent;color:#294f41;flex:1}
.bp button:disabled{opacity:.55;cursor:default}.bp-notice{font-size:12px;line-height:1.5;padding:8px 12px;border-radius:10px;background:#fff0d0;color:#624816;margin:0 0 15px}
.bp-visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@keyframes bp-pop{0%{transform:translateY(7px) scale(.93)}100%{transform:translateY(0) scale(1)}}
@media(max-width:690px){.bp-layout{grid-template-columns:1fr;gap:14px}.bp-preview{min-height:320px;padding:15px}.bp-face{margin:25px auto 15px}.bp-orbit{width:min(52%,210px)}.bp-form{padding:13px}.bp-options{gap:5px}}
@media(max-width:360px){.bp-options{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(prefers-reduced-motion:reduce){.bp-face{animation:none}}
`;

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
    <style>{styles}</style>
    <div className="bp-kicker">{copy.eyebrow}</div>
    <h1 id={ids + '-title'}>{copy.title}</h1>
    <p className="bp-intro">{copy.description}</p>
    {persistence?.mode === 'fixture' && <p className="bp-notice">{copy.fixtureNotice}</p>}
    <div className="bp-layout">
    <div className="bp-preview" style={{ '--bp-tint': palette.background } as CSSProperties}>
      <p className="bp-studio">{copy.studio}</p>
      <span className="bp-orbit" aria-hidden="true" />
      <span className="bp-floater bp-fl-a" aria-hidden="true">✦</span>
      <span className="bp-floater bp-fl-b" aria-hidden="true">✧</span>
      <span className="bp-floater bp-fl-c" aria-hidden="true">✦</span>
      <div className="bp-face" key={profile.symbol + ':' + profile.palette + ':' + remixCount}
        role="img"
        aria-label={[previewName, copy.symbols[profile.symbol], copy.palettes[profile.palette]].join(', ')}
        style={{ background: palette.background, color: palette.foreground }}>
        <Symbol value={profile.symbol} />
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
