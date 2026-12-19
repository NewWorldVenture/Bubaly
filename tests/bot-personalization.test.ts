import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_PERSONALIZATION as defaults, PALETTES, checkSaveOutcome,
  normalizePersonalization, sameProfile, targetKey, validTarget,
  type BotTarget, type SaveRequest,
} from '../lib/bots/personalization';
import { BotPersonalizationStep } from '../components/onboarding/bot-personalization-step';
import { ENGLISH_COPY } from './fixtures/bot-personalization-preview';

const target: BotTarget = {
  scopeKey: 'synthetic-session', runtimeBotId: 'c000000000000000000000001',
  revision: '1', profile: defaults,
};
const request: SaveRequest = {
  scopeKey: target.scopeKey, runtimeBotId: target.runtimeBotId,
  expectedRevision: target.revision, attemptId: 'synthetic-attempt-1',
  profile: { ...defaults, name: 'Pip', symbol: 'orbit', palette: 'teal' },
};
const receipt = () => ({
  kind: 'confirmed', scopeKey: request.scopeKey, runtimeBotId: request.runtimeBotId,
  attemptId: request.attemptId, revision: '2', profile: request.profile,
});
test('default describes an appearance, never creates an identity', () => {
  assert.deepEqual(Object.keys(defaults).sort(), ['name', 'palette', 'symbol', 'version']);
  assert.equal(normalizePersonalization(defaults)?.name, 'Bubaly Bot');
});
test('normalizes name once and preserves Unicode', () => {
  assert.equal(normalizePersonalization({ ...defaults, name: '  Píp 🌿  ' })?.name, 'Píp 🌿');
});
test('counts Unicode code points at the name boundary', () => {
  assert.ok(normalizePersonalization({ ...defaults, name: '🌿'.repeat(32) }));
  assert.equal(normalizePersonalization({ ...defaults, name: '🌿'.repeat(33) }), null);
});
test('rejects empty/control/invalid-Unicode names', () => {
  for (const name of ['', ' ', 'a\nb', '\u007f', '\ud800']) {
    assert.equal(normalizePersonalization({ ...defaults, name }), null);
  }
});
test('rejects unknown profile keys and remote avatar URLs', () => {
  assert.equal(normalizePersonalization({ ...defaults, avatarUrl: 'https://invalid.example/avatar' }), null);
});
test('rejects arbitrary choices, versions and coerced palette objects', () => {
  for (const change of [{ version: 2 }, { palette: 'red' }, { symbol: 'remote' }, { palette: { toString: () => 'teal' } }])
    assert.equal(normalizePersonalization({ ...defaults, ...change }), null);
});
test('requires existing nonempty scope/bot/revision and canonical initial profile', () => {
  assert.ok(validTarget(target));
  assert.equal(validTarget(null), false);
  for (const key of ['scopeKey', 'runtimeBotId', 'revision'])
    assert.equal(validTarget({ ...target, [key]: '' }), false);
  assert.equal(validTarget({ ...target, profile: { ...defaults, name: ' Pip ' } }), false);
});
test('new account, bot or revision resets the component key', () => {
  for (const key of ['scopeKey', 'runtimeBotId', 'revision'])
    assert.notEqual(targetKey(target), targetKey({ ...target, [key]: 'different' }));
});
test('matching fresh fixture receipt confirms the submitted appearance', () => {
  const outcome = checkSaveOutcome(request, receipt());
  assert.equal(outcome.kind, 'confirmed');
  if (outcome.kind === 'confirmed') assert.ok(sameProfile(outcome.profile, request.profile));
});
test('mismatched scope, bot or attempt never confirms', () => {
  for (const key of ['scopeKey', 'runtimeBotId', 'attemptId'])
    assert.equal(checkSaveOutcome(request, { ...receipt(), [key]: 'different' }).kind, 'unknown');
});
test('missing or contradictory readback is uncertain', () => {
  for (const change of [
    { profile: null }, { profile: { ...request.profile, name: 'Someone else' } },
    { profile: { ...request.profile, name: ' Pip ' } }, { revision: '' },
  ]) assert.equal(checkSaveOutcome(request, { ...receipt(), ...change }).kind, 'unknown');
});
test('unstructured output and extra fields are uncertain', () => {
  for (const raw of [undefined, true, {}, { ...receipt(), message: 'saved' }])
    assert.equal(checkSaveOutcome(request, raw).kind, 'unknown');
});
test('only a definite refusal for this exact attempt permits manual retry', () => {
  const raw = { kind: 'rejected', scopeKey: request.scopeKey, runtimeBotId: request.runtimeBotId, attemptId: request.attemptId };
  assert.equal(checkSaveOutcome(request, raw).kind, 'rejected');
  assert.equal(checkSaveOutcome(request, { ...raw, runtimeBotId: 'other' }).kind, 'unknown');
});
test('every palette has readable icon contrast', () => {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  };
  for (const color of Object.values(PALETTES)) {
    const hi = luminance(color.background), lo = luminance(color.foreground);
    assert.ok((hi + .05) / (lo + .05) >= 4.5);
  }
});
test('server render has labelled native controls and no upload or network element', () => {
  const html = renderToStaticMarkup(createElement(BotPersonalizationStep, {
    target, copy: ENGLISH_COPY, onContinue: () => assert.fail('must not continue while rendering'),
  }));
  assert.equal((html.match(/type="radio"/g) ?? []).length, 8);
  assert.match(html, /<legend>Choose a shape/);
  assert.match(html, /<legend>Pick a color/);
  assert.match(html, /aria-live="polite"/);
  assert.doesNotMatch(html, /type="file"|<img|<iframe|<script/);
  assert.match(html, /Saving is unavailable/);
});
test('preview is rendered as text, not injected markup', () => {
  const html = renderToStaticMarkup(createElement(BotPersonalizationStep, {
    target: { ...target, profile: { ...defaults, name: '<b>Pip</b>' } },
    copy: ENGLISH_COPY, onContinue: () => {},
  }));
  assert.ok(html.includes('&lt;b&gt;Pip&lt;/b&gt;'));
  assert.ok(!html.includes('<b>Pip</b>'));
});
test('fixture save notice cannot claim an account was updated', () => {
  let calls = 0;
  const html = renderToStaticMarkup(createElement(BotPersonalizationStep, {
    target, copy: ENGLISH_COPY, persistence: { mode: 'fixture', save: async () => { calls++; return receipt(); } },
    onContinue: () => {},
  }));
  assert.equal(calls, 0);
  assert.match(html, /Synthetic preview only/);
  assert.match(html, /Update preview/);
});
test('unbound preview still provides skip with saving disabled', () => {
  const html = renderToStaticMarkup(createElement(BotPersonalizationStep, {
    target: null, copy: ENGLISH_COPY, onContinue: () => {},
  }));
  assert.match(html, /type="submit" disabled=""/);
  assert.match(html, />Skip for now</);
});

test('a revision conflict is distinct from a retriable refusal', () => {
  assert.equal(checkSaveOutcome(request, {
    kind: 'conflict', scopeKey: request.scopeKey,
    runtimeBotId: request.runtimeBotId, attemptId: request.attemptId,
  }).kind, 'conflict');
});
