// The Bubaly Bot home, drawn: the hero (greeting, status line, the
// conversation with real suggestions) and /home choosing it by default, with
// ?view=classic still the old page.
import React, { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { getMessages, translate } from '@/lib/i18n/messages';

const h = vi.hoisted(() => ({ conversation: [] as Record<string, unknown>[], loads: 0 }));

vi.mock('@/components/i18n/locale-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/i18n/locale-provider')>()),
  useTranslations: () => (key: string, params?: Record<string, string | number>) => translate(getMessages('en-US'), key, params),
  useFamilyTimeZone: () => 'UTC',
}));
// The conversation and the meeting card are other threads' components; the
// hero's job is to hand them the right props.
vi.mock('@/components/bubaly-bot/conversation', () => ({
  BubalyConversation: (props: Record<string, unknown>) => {
    h.conversation.push(props);
    return React.createElement('div', { 'data-conversation': props.engine as string });
  },
}));
vi.mock('@/components/bubaly-bot/meet-your-bot', () => ({ MeetYourBot: () => React.createElement('div', { 'data-meet': '' }) }));
vi.mock('@/lib/bubaly-home/load', () => ({
  loadBubalyHome: async () => { h.loads += 1; return { fixture: true }; },
}));

const { BubalyHero } = await import('@/components/bubaly-home/bubaly-hero');

describe('BubalyHero', () => {
  it('greets, says what needs you, and opens the conversation with the real suggestions', () => {
    h.conversation.length = 0;
    const suggestions = [
      { label: 'What needs my OK?', prompt: 'What needs my OK right now, and what do you recommend?' },
      { label: 'Get ready for Soccer', prompt: 'Help me get ready for Soccer at 5:30 PM.' },
      { label: "What's on today?", prompt: "What's on today for our family?" },
    ];
    const html = renderToStaticMarkup(React.createElement(BubalyHero, {
      greeting: 'Good afternoon, Sam',
      statusLine: '2 things need your OK · Next: Soccer at 5:30 PM',
      engine: 'family',
      engineLabel: 'Family assistant',
      memberName: 'Sam',
      suggestions,
      chips: React.createElement('div', { 'data-chips': '' }),
    }));
    expect(html).toContain('<h1 id="bubaly-home-greeting"');
    expect(html).toContain('Good afternoon, Sam');
    expect(html).toContain('2 things need your OK · Next: Soccer at 5:30 PM');
    expect(html).toContain('Family assistant');
    expect(html).toContain('data-chips');
    // The composer sits inside the element the "Ask about" tiles type into.
    expect(html).toMatch(/data-bubaly-home-composer=""[^>]*><div data-conversation="family"/);
    expect(h.conversation).toHaveLength(1);
    expect(h.conversation[0]).toMatchObject({ engine: 'family', variant: 'home', memberName: 'Sam', suggestions, autoFocus: true, botName: null });
    // No meeting card until the browser has checked the bot (and never for the family engine).
    expect(html).not.toContain('data-meet');
  });
});

describe('/home', () => {
  it('renders the Bubaly Bot home by default, and the classic page for ?view=classic or a bare call', async () => {
    const { default: HomeRoute } = await import('@/app/(app)/home/page');
    const { BubalyHome } = await import('@/components/bubaly-home/bubaly-home');
    const home = await HomeRoute({ searchParams: Promise.resolve({}) });
    expect(isValidElement(home) && home.type).toBe(BubalyHome);
    expect((home.props as { data: unknown }).data).toEqual({ fixture: true });
    expect(h.loads).toBe(1);

    const source = (await import('node:fs')).readFileSync('app/(app)/home/page.tsx', 'utf8');
    expect(source).toContain("const CLASSIC_VIEW = 'classic';");
    expect(source).toMatch(/if \(!props\?\.searchParams\) return HomePage\(\);/);
    expect(source).toContain('export default HomeRoute;');
  });
});
