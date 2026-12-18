import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('../lib/supabase/server', () => ({ createServiceClient: vi.fn(() => { throw new Error('Local database must not be reached'); }) }));
vi.mock('../lib/server/child-account', () => ({ isChildLoginAccount: vi.fn() }));
vi.mock('../lib/bubaly-runtime/personal-server', () => ({ personalBotEligible: vi.fn() }));
vi.mock('../lib/bubaly-runtime/personal-client', () => ({ personalRuntimeConfig: () => null, createPersonalRuntimeClient: vi.fn() }));
import { admitRuntimeTool, runtimeToolApplies } from '../lib/bubaly-runtime/dispatch-client';
it('fails closed before a domain effect when the runtime is unconfigured', async () => {
  await expect(admitRuntimeTool({} as Parameters<typeof admitRuntimeTool>[0], 'groceries.addItems', {}))
    .rejects.toThrow('Bot runtime is not configured');
});

describe('which calls the runtime bridge takes', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('takes no call while no family is enrolled, so every AI write keeps its own path', () => {
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', '');
    expect(runtimeToolApplies({ familyId: 'fam-1' }, 'groceries.addItems')).toBe(false);
    expect(runtimeToolApplies({ familyId: 'fam-1' }, 'calendar.createEvent')).toBe(false);
  });
  it('takes only an enrolled family and only its grocery addition', () => {
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', ' fam-1 , fam-2');
    expect(runtimeToolApplies({ familyId: 'fam-1' }, 'groceries.addItems')).toBe(true);
    expect(runtimeToolApplies({ familyId: 'fam-2' }, 'groceries.addItems')).toBe(true);
    expect(runtimeToolApplies({ familyId: 'fam-1' }, 'calendar.createEvent')).toBe(false);
    expect(runtimeToolApplies({ familyId: 'fam-3' }, 'groceries.addItems')).toBe(false);
  });
  it('an empty entry in the list enrols nobody', () => {
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', ',');
    expect(runtimeToolApplies({ familyId: '' }, 'groceries.addItems')).toBe(false);
  });
});
