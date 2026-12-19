import { beforeEach, describe, expect, it, vi } from 'vitest';

// Which engine answers on the Bubaly Bot surfaces. The decision table from
// docs/design/bubaly-bot-home.md "Engine": the member's own bot when its chat
// is ready, else the family assistant when the plan includes it and an AI
// provider is configured, else offline. Every failure falls through: the first
// screen after sign-in must render whatever is down.

const h = vi.hoisted(() => ({
  botState: vi.fn(),
  chiefState: vi.fn(),
  aiConfigured: vi.fn(),
}));

vi.mock('@/lib/family-os/bot-chat-access', () => ({ readBotChatState: h.botState }));
vi.mock('@/lib/family-os/chief-chat-access', () => ({ readChiefChatState: h.chiefState }));
vi.mock('@/lib/ai/provider', () => ({ isAIConfigured: h.aiConfigured }));

const { resolveBubalyEngine } = await import('@/lib/bubaly-bot/engine');

describe('resolveBubalyEngine', () => {
  beforeEach(() => {
    h.botState.mockReset();
    h.chiefState.mockReset();
    h.aiConfigured.mockReset();
  });

  const cases: [string, unknown, unknown, unknown, string][] = [
    // label, bot chat state, chief state, AI configured, expected
    ['own bot ready wins even when the assistant is also open', 'ready', 'ready', true, 'personal'],
    ['own bot ready and no assistant', 'ready', 'not_on_plan', false, 'personal'],
    ['bot not offered, assistant on the plan and configured', 'not_offered', 'ready', true, 'family'],
    ['family switch off falls to the assistant', 'family_off', 'ready', true, 'family'],
    ['child login falls to the assistant', 'not_eligible', 'ready', true, 'family'],
    ['bot state unreadable falls to the assistant', 'unavailable', 'ready', true, 'family'],
    ['assistant not on the plan', 'not_offered', 'not_on_plan', true, 'offline'],
    ['plan unreadable', 'not_offered', 'unavailable', true, 'offline'],
    ['on the plan but no AI provider configured', 'not_offered', 'ready', false, 'offline'],
  ];

  for (const [label, bot, chief, configured, expected] of cases) {
    it(label, async () => {
      h.botState.mockResolvedValue(bot);
      h.chiefState.mockResolvedValue(chief);
      h.aiConfigured.mockResolvedValue(configured);
      await expect(resolveBubalyEngine('fam-1')).resolves.toBe(expected);
    });
  }

  it('passes the family and the signed-in user to the bot gate', async () => {
    h.botState.mockResolvedValue('ready');
    h.chiefState.mockResolvedValue('ready');
    h.aiConfigured.mockResolvedValue(true);
    const user = { id: 'u-1' } as never;
    await resolveBubalyEngine('fam-9', user);
    expect(h.botState).toHaveBeenCalledWith('fam-9', user);
    expect(h.chiefState).toHaveBeenCalledWith('fam-9');
  });

  it('never throws: a failing bot gate degrades to the assistant', async () => {
    h.botState.mockRejectedValue(new Error('bot server down'));
    h.chiefState.mockResolvedValue('ready');
    h.aiConfigured.mockResolvedValue(true);
    await expect(resolveBubalyEngine('fam-1')).resolves.toBe('family');
  });

  it('never throws: failing plan and settings reads degrade to offline', async () => {
    h.botState.mockResolvedValue('not_offered');
    h.chiefState.mockRejectedValue(new Error('plan read failed'));
    await expect(resolveBubalyEngine('fam-1')).resolves.toBe('offline');
    h.chiefState.mockResolvedValue('ready');
    h.aiConfigured.mockRejectedValue(new Error('settings read failed'));
    await expect(resolveBubalyEngine('fam-1')).resolves.toBe('offline');
  });

  it('does not ask for AI settings when the plan already refused', async () => {
    h.botState.mockResolvedValue('not_offered');
    h.chiefState.mockResolvedValue('not_on_plan');
    await resolveBubalyEngine('fam-1');
    expect(h.aiConfigured).not.toHaveBeenCalled();
  });

  it('answers offline without a family', async () => {
    await expect(resolveBubalyEngine('')).resolves.toBe('offline');
    expect(h.botState).not.toHaveBeenCalled();
  });
});
