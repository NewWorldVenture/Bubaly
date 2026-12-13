import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import en from '@/lib/i18n/messages/en-US.json';
import Page from '@/app/(app)/dashboard/bubaly-bots/page';
import { ROLE_ORDER } from '@/lib/constants/roles';

const st = vi.hoisted(() => ({ requireUserContext: vi.fn() }));
vi.mock('@/lib/supabase/auth', () => ({ requireUserContext: st.requireUserContext }));
vi.mock('@/lib/i18n/server', () => ({
  getTranslations: async () => (key: keyof typeof en) => en[key],
}));

describe('family Bubaly Bots access', () => {
  it('requires authenticated household context', async () => {
    st.requireUserContext.mockRejectedValueOnce(new Error('redirect'));
    await expect(Page()).rejects.toThrow('redirect');
  });

  it.each(ROLE_ORDER)('shows the same catalog without granting management to %s', async (role) => {
    st.requireUserContext.mockResolvedValueOnce({ active: { role, family: { name: 'Private household name' } } });
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain('Reports to Chief of Staff');
    expect(html).toContain('Personal bots');
    expect(html).not.toContain('Private household name');
    expect(html).not.toContain('<form');
    expect(html).toContain(role === 'parent' ? 'settings are not connected yet' : 'Only a Family Administrator');
  });
});
