import { useState } from 'react';
import { BotPersonalizationStep, type PersonalizationCopy } from '../../components/onboarding/bot-personalization-step';
import { DEFAULT_PERSONALIZATION, type BotTarget, type SaveRequest } from '../../lib/bots/personalization';

export const ENGLISH_COPY: PersonalizationCopy = {
  eyebrow: 'The Bubaly Bot Studio', title: 'Make your bot your own',
  description: 'Your family has a new teammate. Give yours a name, pick a look, or let the studio surprise you.',
  name: 'Bot name', nameHint: 'Use 1–32 characters.',
  invalidName: 'Enter a name of 1–32 characters without control characters.',
  preview: 'Your avatar, live in the studio', symbol: 'Choose a shape', palette: 'Pick a color',
  studio: 'First impression', remix: 'Surprise me', remixHint: 'Remix the look. A name you type stays put.', hello: 'Meet', suggestName: 'Name idea',
  nameIdeas: ['Pip', 'Sunny', 'Fern', 'Pixel'],
  symbols: { spark: 'Spark', orbit: 'Orbit', leaf: 'Leaf', bot: 'Bot' },
  palettes: { violet: 'Violet', teal: 'Teal', amber: 'Amber', blue: 'Blue' },
  save: 'Save appearance', applyPreview: 'Update preview', saving: 'Updating…',
  pendingNotice: 'The update is pending. You can continue, but the result is not confirmed yet.',
  skip: 'Skip for now', continue: 'Continue',
  saved: 'Appearance saved for your personal bot.',
  previewUpdated: 'Preview updated. No account was changed.',
  rejected: 'The update was declined. Your changes are still here.',
  conflict: 'This bot changed. Continue and reload its current appearance before trying again.',
  unknown: 'The update is unconfirmed. Continue without resending; check this bot before trying again.',
  unavailable: 'Saving is unavailable. You can preview choices or skip this step.',
  fixtureNotice: 'Synthetic preview only · not live or connected to an account.',
};
export type FixtureMode = 'confirmed' | 'rejected' | 'conflict' | 'unknown' | 'pending' | 'wrong-bot';
export const FIXTURE_BOT = 'c000000000000000000000001';
export function BotPersonalizationPreview() {
  const [mode, setMode] = useState<FixtureMode>('confirmed');
  const [generation, setGeneration] = useState(0);
  const [calls, setCalls] = useState(0);
  const [continued, setContinued] = useState('');
  const [available, setAvailable] = useState(true);
  const [release, setRelease] = useState<(() => void) | null>(null);
  const target: BotTarget | null = available ? {
    scopeKey: 'synthetic-session-' + generation, runtimeBotId: FIXTURE_BOT,
    revision: 'fixture-v1', profile: DEFAULT_PERSONALIZATION,
  } : null;
  async function save(request: SaveRequest): Promise<unknown> {
    setCalls(count => count + 1);
    if (mode === 'pending') await new Promise<void>(resolve => setRelease(() => resolve));
    if (mode === 'unknown') throw new Error('Synthetic unresolved update');
    const identity = { scopeKey: request.scopeKey, runtimeBotId: request.runtimeBotId, attemptId: request.attemptId };
    if (mode === 'rejected' || mode === 'conflict') return { ...identity, kind: mode };
    return {
      ...identity, kind: 'confirmed', revision: 'fixture-v2', profile: request.profile,
      runtimeBotId: mode === 'wrong-bot' ? 'c000000000000000000000002' : request.runtimeBotId,
    };
  }
  return <main style={{ background: '#faf9f4', minHeight: '100vh', padding: '24px 20px 36px' }}>
    <div style={{ maxWidth: 980, margin: 'auto' }}>
      <header style={{ color: '#304e40', fontFamily: 'system-ui', fontWeight: 750, fontSize: 18, marginBottom: 28 }}>
        bubaly<span style={{ color: '#81916d' }}> ✳</span>
      </header>
      <BotPersonalizationStep target={target} copy={ENGLISH_COPY}
        persistence={available ? { mode: 'fixture', save } : undefined}
        onContinue={result => setContinued(result.disposition)} />
      <aside aria-label="Synthetic fixture controls" style={{ borderTop: '1px solid #ddd', marginTop: 28, paddingTop: 16, fontFamily: 'system-ui', fontSize: 12 }}>
        <p>Fixture controls · memory only · no bot creation</p>
        <label>Simulated response <select value={mode} onChange={event => setMode(event.target.value as FixtureMode)}>
          {(['confirmed', 'rejected', 'conflict', 'unknown', 'pending', 'wrong-bot'] as const).map(value => <option key={value}>{value}</option>)}
        </select></label>
        <p><label><input type="checkbox" checked={available} onChange={event => setAvailable(event.target.checked)} /> Synthetic binding available</label></p>
        <button type="button" onClick={() => { setGeneration(x => x + 1); setCalls(0); setContinued(''); }}>Reset synthetic session</button>
        <button type="button" disabled={!release} onClick={() => { release?.(); setRelease(null); }}>Resolve pending fixture</button>
        <output style={{ display: 'block', marginTop: 8 }} aria-label="Fixture results">
          {'Update calls: ' + calls + '; continued: ' + (continued || 'no')}
        </output>
      </aside>
    </div>
  </main>;
}
