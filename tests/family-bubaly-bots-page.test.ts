import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import en from '@/lib/i18n/messages/en-US.json';
import Page from '@/app/(app)/dashboard/agents/page';
import { ROLE_ORDER } from '@/lib/constants/roles';

const st = vi.hoisted(() => ({ getUserContext: vi.fn(), createServer: vi.fn(() => { throw new Error('catalog must not read household activity'); }), requireUserContext: vi.fn(() => { throw new Error('catalog must not provision family'); }) }));
vi.mock('@/lib/supabase/auth', () => ({ getUserContext: st.getUserContext, requireUserContext: st.requireUserContext }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ createServer: st.createServer }));
vi.mock('@/lib/i18n/server', () => ({
  getTranslations: async () => (key: keyof typeof en) => en[key],
}));

const props = { searchParams: Promise.resolve({ view: 'bots' }) };

describe('family Bubaly Bots access', () => {
  it('requires authenticated household context', async () => {
    st.getUserContext.mockResolvedValueOnce(null);
    await expect(Page(props)).rejects.toMatchObject({ digest: expect.stringContaining('/login') });
  });

  it('routes no-membership viewers to the normal entry point without provisioning in the catalog', async () => {
    st.getUserContext.mockResolvedValueOnce({ needsFamily: true });
    await expect(Page(props)).rejects.toMatchObject({ digest: expect.stringContaining('/dashboard/agents') });
    expect(st.requireUserContext).not.toHaveBeenCalled();
  });

  it.each(ROLE_ORDER)('shows the same catalog without granting management to %s', async (role) => {
    st.getUserContext.mockResolvedValueOnce({ active: { role, family: { name: 'Private household name' } } });
    const html = renderToStaticMarkup(await Page(props));
    expect(html).toContain('Reports to Chief of Staff');
    expect(html).toContain('Personal bots');
    expect(html).not.toContain('Private household name');
    expect(html).not.toContain('<form');
    expect(html).toContain('not an inventory of live bots');
    expect(st.createServer).not.toHaveBeenCalled();
    expect(st.requireUserContext).not.toHaveBeenCalled();
  });
});
