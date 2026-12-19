import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import en from '@/lib/i18n/messages/en-US.json';
import Page from '@/app/(app)/admin/ai-activity/page';
import { AGENTS } from '@/lib/agents/roster';

vi.mock('server-only', () => ({}));

const st = vi.hoisted(() => ({
  requireSuperAdminPage: vi.fn(),
  createServiceClient: vi.fn(() => { throw new Error('catalog must not read AI activity'); }),
  getTranslations: vi.fn(async () => (key: keyof typeof en) => en[key]),
}));
vi.mock('@/lib/auth/super-admin-page', () => ({ requireSuperAdminPage: st.requireSuperAdminPage }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: st.createServiceClient }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: st.getTranslations }));

const props = { searchParams: Promise.resolve({ view: 'bots' }) };

describe('platform Bubaly Bots catalog', () => {
  beforeEach(() => {
    st.requireSuperAdminPage.mockReset();
    st.getTranslations.mockClear();
  });

  it('requires the page-level platform admin gate before rendering', async () => {
    st.requireSuperAdminPage.mockRejectedValueOnce(new Error('redirect'));
    await expect(Page(props)).rejects.toThrow('redirect');
    expect(st.getTranslations).not.toHaveBeenCalled();
  });

  it('shows the chief, all defined role catalog entries, and a distinct personal-bot section', async () => {
    st.requireSuperAdminPage.mockResolvedValueOnce({ id: 'fixture-admin' });
    const html = renderToStaticMarkup(await Page(props));
    expect(html).toContain('Family Administrator');
    expect(html).toContain('Reports to Chief of Staff');
    for (const { name } of AGENTS) expect(html).toContain(name);
    expect(html).toContain('Personal bots');
    expect(html).toContain('not an inventory of live bots');
    expect(html.match(/<details/g)).toHaveLength(AGENTS.length);
    expect(html).not.toContain('<form');
    expect(st.createServiceClient).not.toHaveBeenCalled();
  });
});
