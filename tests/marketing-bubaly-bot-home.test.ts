import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOT_CAPABILITIES } from '@/components/marketing/bubaly-bot-home';
import { HIGH_STAKES_AI_DOMAINS } from '@/lib/trust/engine';

// The homepage leads with Bubaly Bot. These pin the three things that keep
// that page honest: every capability card rests on tools the assistant really
// has, the hero's sample approval is one the trust engine really enforces, and
// the private bot is badged until it is switched on.

const page = readFileSync('app/(marketing)/page.tsx', 'utf8');
const band = readFileSync('components/marketing/bubaly-bot-home.tsx', 'utf8');
const en = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;
const BASE_LOCALES = ['de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'];
const registry = readFileSync('lib/ai/tools/registry.ts', 'utf8');
const toolSources = ['calendar', 'groceries', 'meals', 'tasks', 'reminders', 'routines', 'finances', 'documents', 'trips', 'memory', 'messages']
  .map((name) => readFileSync(`lib/ai/tools/${name}.ts`, 'utf8'))
  .join('\n');

describe('Bubaly Bot leads the homepage', () => {
  it('opens with the bot hero, its sample conversation and a signup call to action', () => {
    const hero = page.slice(page.indexOf('<h1'), page.indexOf('<BotCapabilities />'));
    expect(hero).toContain("t('botHome.titleLine1')");
    expect(hero).toContain('<PrimaryLink href="/signup">');
    // The second button is the in-browser preview, a real result before signup.
    expect(hero).toContain('href="#try-bubaly"');
    expect(hero).toContain('<BotChatMockup');
    expect(band).toContain('id="what-bubaly-bot-does"');
  });

  it('puts the bot sections before the rest of the page', () => {
    const order = ['<BotChatMockup', '<BotCapabilities />', '<BotHowItWorks />', '<DecisionsBand />', '<FamilyOfBots />', '<BotStudioBand />', '<HeroOutcomes />', '<BotFinalCta />'];
    const positions = order.map((tag) => page.indexOf(tag));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('names no "AI" in the hero headline', () => {
    expect(en['botHome.titleLine1']).not.toMatch(/\bAI\b/);
    expect(en['botHome.titleAccent']).not.toMatch(/\bAI\b/);
  });
});

describe('every capability card rests on real assistant tools', () => {
  it.each(BOT_CAPABILITIES.map((c) => [c.id, c.tools] as const))('%s', (id, tools) => {
    expect(en[`botHome.cap.${id}.title`]).toBeTruthy();
    expect(en[`botHome.cap.${id}.body`]).toBeTruthy();
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) expect(toolSources, `${id} names ${tool}`).toContain(`name: '${tool}'`);
  });

  it('reads the tools from modules the registry loads', () => {
    for (const name of ['calendar', 'groceries', 'meals', 'tasks', 'reminders', 'finances', 'documents', 'trips', 'memory', 'messages']) {
      expect(registry).toContain(`./${name}`);
    }
  });
});

describe('the sample approval is one the engine enforces', () => {
  it('shows a money change, and money always waits for a parent', () => {
    expect(HIGH_STAKES_AI_DOMAINS).toContain('finances');
    expect(en['botHome.mockApprovalTitle']).toMatch(/budget/i);
    expect(toolSources).toMatch(/name: 'finances\.updateBudget'/);
  });
});

describe('the private bot is not sold as available', () => {
  it('badges Bot Studio as coming soon', () => {
    expect(band).toContain("t('botHome.studioBadge')");
    expect(en['botHome.studioBadge']).toBe('Coming soon');
  });
});

describe('the new copy is translated', () => {
  const keys = Object.keys(en).filter((key) => key.startsWith('botHome.') || key === 'root.metaTitleBot' || key === 'root.metaDescriptionBot');
  it.each(BASE_LOCALES)('%s carries every homepage key', (locale) => {
    const catalogue = JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
    expect(keys.length).toBeGreaterThan(40);
    for (const key of keys) {
      expect(catalogue[key], `${locale} ${key}`).toBeTruthy();
      // A short label can be the same word ("Documents" in French, "Bot Studio"
      // everywhere); a sentence left in English is a missed translation.
      if (en[key].length > 24) expect(catalogue[key], `${locale} ${key} is still English`).not.toBe(en[key]);
    }
  });
});
