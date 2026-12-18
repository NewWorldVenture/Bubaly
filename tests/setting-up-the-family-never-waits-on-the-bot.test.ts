// For an account that gets its own bot, onboarding opens on "Meet your bot"
// while the runtime provisions it. Continue setup used to appear only once the
// bot answered ready, so a parent stared at "Setting up…" before they could
// even see the first screen (the first setup is slow on the small server).
// Finishing onboarding ensures the same bot again on the server, so the
// family's setup need not wait: Continue setup is offered from the start, and
// only the bot studio waits for a ready bot. Driven through the real wrapper.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, has, render, settle } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { BotLedOnboarding } = await import('@/components/onboarding/bot-led-onboarding');
const { SOURCE_MESSAGES } = await import('@/lib/i18n/messages');
const { translate } = await import('@/lib/i18n/translate');
const t = (key: string) => translate(SOURCE_MESSAGES, key);

const wrapper = () => render(h.hooks, createElement(BotLedOnboarding, null, createElement('p', null, 'the wizard')));

beforeEach(() => { resetHookSlots(h.hooks); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('the bot screen lets the parent go on while the bot is still being set up', () => {
  it('offers Continue setup while the bot is still setting up, and the wizard opens on it', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const pending = wrapper();
    expect(has(pending, t('botSetup.settingUp'))).toBe(true);
    expect(allByName(pending, t('botSetup.openStudio'))).toHaveLength(0);

    await click(byName(pending, t('botSetup.continueSetup')));
    expect(has(wrapper(), 'the wizard')).toBe(true);
  });

  it('offers Continue setup beside Retry when the bot could not be confirmed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ state: 'retry' }) })));
    wrapper();
    await settle();
    const retry = wrapper();
    expect(has(retry, t('botSetup.unconfirmed'))).toBe(true);
    expect(allByName(retry, t('botSetup.retry'))).toHaveLength(1);
    expect(allByName(retry, t('botSetup.continueSetup'))).toHaveLength(1);
  });

  it('still opens the studio once the bot is ready', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ state: 'ready' }) })));
    wrapper();
    await settle();
    const ready = wrapper();
    expect(byName(ready, t('botSetup.openStudio')).props.href).toBe('/bot-studio?returnTo=onboarding');
    expect(allByName(ready, t('botSetup.continueSetup'))).toHaveLength(1);
  });
});
