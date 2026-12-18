import { describe, expect, it, vi } from 'vitest';
import { BOT_FIRST_HOME_ENABLED, shouldShowBotFirstHome } from '@/lib/dashboard/bot-first-home';
import type { MemberRole } from '@/lib/constants/roles';

const eligible = () => ({ enabled: true, requestedView: undefined as unknown,
  role: 'adult' as MemberRole, preferenceKnown: true, checkAssistantAccess: vi.fn(async () => true) });

describe('bot-first home presentation gate', () => {
  it('ships hard off and skips the entitlement lookup', async () => {
    const value = eligible();
    expect(BOT_FIRST_HOME_ENABLED).toBe(false);
    await expect(shouldShowBotFirstHome({ ...value, enabled: BOT_FIRST_HOME_ENABLED })).resolves.toBe(false);
    expect(value.checkAssistantAccess).not.toHaveBeenCalled();
  });
  it.each(['personal', 'family', 'overview', 'unknown', ['overview']].map(value => ({ value })))(
    'does not intercept an explicit legacy or malformed view: %j', async ({ value: requestedView }) => {
      const value = eligible();
      await expect(shouldShowBotFirstHome({ ...value, requestedView })).resolves.toBe(false);
      expect(value.checkAssistantAccess).not.toHaveBeenCalled();
    });
  it.each(['teen', 'child', 'caregiver', 'guest'] as const)('keeps %s on existing home', async role => {
    const value = eligible();
    await expect(shouldShowBotFirstHome({ ...value, role })).resolves.toBe(false);
    expect(value.checkAssistantAccess).not.toHaveBeenCalled();
  });
  it.each(['parent', 'adult'] as const)('shows %s only when eligible', async role => {
    await expect(shouldShowBotFirstHome({ ...eligible(), role })).resolves.toBe(true);
  });
  it('falls back when preference or entitlement is unknown or denied', async () => {
    const value = eligible();
    await expect(shouldShowBotFirstHome({ ...value, preferenceKnown: false })).resolves.toBe(false);
    expect(value.checkAssistantAccess).not.toHaveBeenCalled();
    await expect(shouldShowBotFirstHome({ ...eligible(), checkAssistantAccess: async () => false })).resolves.toBe(false);
    await expect(shouldShowBotFirstHome({ ...eligible(), checkAssistantAccess: async () => { throw new Error('unavailable'); } })).resolves.toBe(false);
  });
});
