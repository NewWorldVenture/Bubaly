import { expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('../lib/supabase/server', () => ({ createServiceClient: vi.fn(() => { throw new Error('Local database must not be reached'); }) }));
vi.mock('../lib/server/child-account', () => ({ isChildLoginAccount: vi.fn() }));
vi.mock('../lib/bubaly-runtime/personal-server', () => ({ personalBotEligible: vi.fn() }));
vi.mock('../lib/bubaly-runtime/personal-client', () => ({ personalRuntimeConfig: () => null, createPersonalRuntimeClient: vi.fn() }));
import { admitRuntimeTool } from '../lib/bubaly-runtime/dispatch-client';
it('fails closed before a domain effect when the runtime is unconfigured', async () => {
  await expect(admitRuntimeTool({} as Parameters<typeof admitRuntimeTool>[0], 'groceries.addItems', {}))
    .rejects.toThrow('Bot runtime is not configured');
});
