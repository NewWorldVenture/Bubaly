import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
const settings = vi.hoisted(() => ({ rows: new Map<string, boolean>(), fail: false, reads: 0 }));
vi.mock('../lib/supabase/server', () => ({
  createServiceClient: vi.fn(() => ({
    from: (table: string) => {
      if (table !== 'bubaly_bot_family_bridge') throw new Error('Local database must not be reached');
      let familyId = '';
      const query = {
        select: () => query,
        eq: (_column: string, value: string) => { familyId = value; return query; },
        maybeSingle: async () => {
          settings.reads++;
          if (settings.fail) return { data: null, error: { message: 'down' } };
          const enabled = settings.rows.get(familyId);
          return { data: enabled === undefined ? null : { enabled }, error: null };
        },
      };
      return query;
    },
  })),
}));
vi.mock('../lib/server/child-account', () => ({ isChildLoginAccount: vi.fn() }));
vi.mock('../lib/bubaly-runtime/personal-server', () => ({ personalBotEligible: vi.fn() }));
vi.mock('../lib/bubaly-runtime/personal-client', () => ({ personalRuntimeConfig: () => null, createPersonalRuntimeClient: vi.fn() }));
vi.mock('../lib/ai/tools/family', () => ({ resolveAssigneeId: vi.fn() }));
vi.mock('../lib/services/tasks', () => ({ DEFAULT_TODO_LIST_NAME: 'To-Do', ensureTodoListId: vi.fn() }));
import { admitRuntimeTool, bridgeEnrollment, runtimeRoute } from '../lib/bubaly-runtime/dispatch-client';

it('fails closed before a domain effect when the runtime is unconfigured', async () => {
  await expect(admitRuntimeTool({} as Parameters<typeof admitRuntimeTool>[0], 'groceries.addItems', {}))
    .rejects.toThrow('Bot runtime is not configured');
});

describe('which calls the runtime bridge takes', () => {
  beforeEach(() => { settings.rows.clear(); settings.fail = false; settings.reads = 0; });
  afterEach(() => vi.unstubAllEnvs());

  it('takes no call while nothing is enrolled, and never reads a family setting', async () => {
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', '');
    vi.stubEnv('BOT_BRIDGE_ENROLLMENT', '');
    settings.rows.set('fam-1', true);
    expect(bridgeEnrollment()).toBe('off');
    expect(await runtimeRoute({ familyId: 'fam-1' }, 'groceries.addItems')).toBe('local');
    expect(await runtimeRoute({ familyId: 'fam-1' }, 'calendar.createEvent')).toBe('local');
    expect(settings.reads).toBe(0);
  });

  it('takes an operator-enrolled family for every bot tool, and nothing else', async () => {
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', ' fam-1 , fam-2');
    expect(await runtimeRoute({ familyId: 'fam-1' }, 'groceries.addItems')).toBe('runtime');
    expect(await runtimeRoute({ familyId: 'fam-2' }, 'tasks.createTodo')).toBe('runtime');
    expect(await runtimeRoute({ familyId: 'fam-1' }, 'calendar.createEvent')).toBe('local');
    expect(await runtimeRoute({ familyId: 'fam-3' }, 'groceries.addItems')).toBe('local');
  });

  it('an empty entry in the list enrols nobody', async () => {
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', ',');
    expect(await runtimeRoute({ familyId: '' }, 'groceries.addItems')).toBe('local');
  });

  it('with parent opt-in on, takes only a family whose parent turned the bot on', async () => {
    vi.stubEnv('BOT_BRIDGE_ENROLLMENT', 'family-opt-in');
    settings.rows.set('fam-on', true);
    settings.rows.set('fam-off', false);
    expect(await runtimeRoute({ familyId: 'fam-on' }, 'groceries.addItems')).toBe('runtime');
    expect(await runtimeRoute({ familyId: 'fam-on' }, 'tasks.createTodo')).toBe('runtime');
    expect(await runtimeRoute({ familyId: 'fam-on' }, 'finances.addTransaction')).toBe('local');
    expect(await runtimeRoute({ familyId: 'fam-off' }, 'groceries.addItems')).toBe('local');
    expect(await runtimeRoute({ familyId: 'fam-new' }, 'groceries.addItems')).toBe('local');
  });

  it('runs nothing when the family setting cannot be read', async () => {
    vi.stubEnv('BOT_BRIDGE_ENROLLMENT', 'family-opt-in');
    settings.fail = true;
    expect(await runtimeRoute({ familyId: 'fam-on' }, 'groceries.addItems')).toBe('unavailable');
    // A tool the bot does not take is not held up by the setting.
    expect(await runtimeRoute({ familyId: 'fam-on' }, 'calendar.createEvent')).toBe('local');
  });

  it('treats any other enrollment value as off', async () => {
    vi.stubEnv('BOT_BRIDGE_ENROLLMENT', 'everyone');
    settings.rows.set('fam-on', true);
    expect(await runtimeRoute({ familyId: 'fam-on' }, 'groceries.addItems')).toBe('local');
  });
});
