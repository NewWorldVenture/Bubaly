// "Remove this number" on the Guardian settings card re-saved the number it
// was meant to remove.
//
// GuardianNumberForm's remove button ran `setDraft(''); save();` in one tick.
// `save()` sends `draft` as the render that created it saw it, which is still
// the number being removed, so assignGuardianPhoneAction re-assigned the same
// number and the card said "Guardian number saved". A parent could not take a
// person's Guardian number away from the screen at all; the number kept routing
// that person's calls and texts. `save` now takes the number to send, and
// remove sends ''.
//
// The phone box was also named only by its placeholder ("(555) 123-4567"), so a
// screen reader announced an unnamed text field; it is named after the card.
//
// Driven through the REAL GuardianNumberForm with the server action mocked
// (tests/helpers/module-harness.tsx).
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, nodes, render } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const sent = vi.hoisted(() => [] as Array<{ member_id: string; phone: string }>);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/guardian/actions', () => ({
  assignGuardianPhoneAction: async (input: { member_id: string; phone: string }) => {
    sent.push(input);
    return { ok: true, data: { phone: input.phone.trim() ? input.phone : null } };
  },
}));

const { GuardianNumberForm } = await import('@/components/guardian/guardian-number-form');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const NUMBER = '+15551234567';

beforeEach(() => {
  resetHookSlots(h.hooks);
  sent.length = 0;
  h.toasts = { success: [], error: [] };
});
afterEach(() => vi.restoreAllMocks());

const screen = () => render(h.hooks, createElement(GuardianNumberForm, { memberId: 'member-1', initialPhone: NUMBER, twilioEnabled: true }));
const phoneBox = () => nodes(screen()).find((node) => node.type === 'input')!;

describe('removing a Guardian number clears it', () => {
  it('"Remove this number" sends no number, and the card says it was cleared', async () => {
    await click(byName(screen(), t('guardianNumber.change'), 'button'));
    await click(byName(screen(), t('guardianNumber.removeThisNumber'), 'button'));

    expect(sent).toEqual([{ member_id: 'member-1', phone: '' }]);
    expect(h.toasts.success).toEqual(['Guardian number cleared']);
  });

  it('saving a new number still sends that number (control)', async () => {
    await click(byName(screen(), t('guardianNumber.change'), 'button'));
    change(phoneBox(), '+15559876543');
    await click(byName(screen(), t('guardianNumber.saveGuardianNumber'), 'button'));

    expect(sent).toEqual([{ member_id: 'member-1', phone: '+15559876543' }]);
    expect(h.toasts.success).toEqual(['Guardian number saved']);
  });

  it('the phone box has an accessible name, not only a placeholder', async () => {
    await click(byName(screen(), t('guardianNumber.change'), 'button'));

    expect(phoneBox().props['aria-label']).toBe(t('guardianNumber.yourGuardianNumber'));
  });
});
