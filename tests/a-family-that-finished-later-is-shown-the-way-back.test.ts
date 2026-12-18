// "Finish later" saves the family and marks onboarding completed, with the
// calendar, household details, members or PIN still open. The setup nudges on
// Home and the dashboard used to show only while onboarding was NOT completed,
// so exactly the families who chose to finish later never saw a way back. A
// recent finish now qualifies for two weeks, and the dashboard card still
// appears only when the completeness check finds something left and every read
// answered.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FINISH_SETUP_WINDOW_DAYS, offersFinishSetup } from '@/lib/onboarding/finish-later';
import { computeCompleteness, type CompletenessSignals } from '@/lib/onboarding/completeness';

const state = vi.hoisted(() => ({ client: vi.fn(), progress: vi.fn(), resolve: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: state.client }));
vi.mock('@/lib/server/onboarding-progress', () => ({ getOnboardingProgress: state.progress, resolveCompleteness: state.resolve }));

const { loadFinishSetupNudge } = await import('@/lib/server/finish-setup-nudge');

const NOW = new Date('2026-12-18T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const finishedLater: CompletenessSignals = { hasName: true, hasFamily: true, hasQuestionnaire: false, hasGoals: false, valueEngaged: false, memberCount: 0, hasPin: false, source: 'wizard', status: 'completed' };
const everythingDone: CompletenessSignals = { ...finishedLater, hasQuestionnaire: true, hasGoals: true, valueEngaged: true, memberCount: 2, hasPin: true };

describe('who is offered the rest of setup', () => {
  it('a family still in the wizard, reset, or with no record yet', () => {
    expect(offersFinishSetup(null, NOW)).toBe(true);
    expect(offersFinishSetup({ status: 'in_progress' }, NOW)).toBe(true);
    expect(offersFinishSetup({ status: 'reset' }, NOW)).toBe(true);
  });

  it('a family that finished in the last two weeks', () => {
    expect(FINISH_SETUP_WINDOW_DAYS).toBe(14);
    expect(offersFinishSetup({ status: 'completed', completed_at: daysAgo(0) }, NOW)).toBe(true);
    expect(offersFinishSetup({ status: 'completed', completed_at: daysAgo(14) }, NOW)).toBe(true);
  });

  it('not a family that finished longer ago, or whose finish time cannot be read', () => {
    expect(offersFinishSetup({ status: 'completed', completed_at: daysAgo(15) }, NOW)).toBe(false);
    expect(offersFinishSetup({ status: 'completed', completed_at: null }, NOW)).toBe(false);
    expect(offersFinishSetup({ status: 'completed', completed_at: 'not a date' }, NOW)).toBe(false);
  });
});

describe('the dashboard card', () => {
  beforeEach(() => {
    for (const mock of [state.client, state.progress, state.resolve]) mock.mockReset();
    state.client.mockReturnValue({});
  });

  it('shows how far setup is for a family that finished later a few days ago', async () => {
    const result = computeCompleteness(finishedLater);
    state.progress.mockResolvedValue({ status: 'completed', completed_at: daysAgo(3) });
    state.resolve.mockResolvedValue({ result, progress: null, readFailures: [] });
    expect(await loadFinishSetupNudge('user-1', 'family-1', NOW)).toEqual({ score: result.score });
    expect(result.score).toBeLessThan(100);
    expect(state.resolve).toHaveBeenCalledExactlyOnceWith({}, 'user-1', 'family-1');
  });

  it('is not shown, and nothing more is read, once the finish is weeks old', async () => {
    state.progress.mockResolvedValue({ status: 'completed', completed_at: daysAgo(40) });
    expect(await loadFinishSetupNudge('user-1', 'family-1', NOW)).toBeNull();
    expect(state.resolve).not.toHaveBeenCalled();
  });

  it('is not shown when nothing is left', async () => {
    state.progress.mockResolvedValue({ status: 'completed', completed_at: daysAgo(1) });
    state.resolve.mockResolvedValue({ result: computeCompleteness(everythingDone), progress: null, readFailures: [] });
    expect(await loadFinishSetupNudge('user-1', 'family-1', NOW)).toBeNull();
  });

  it('is not shown on a guess when a read did not answer or threw', async () => {
    state.progress.mockResolvedValue(null);
    state.resolve.mockResolvedValue({ result: computeCompleteness(finishedLater), progress: null, readFailures: ['family_onboarding'] });
    expect(await loadFinishSetupNudge('user-1', 'family-1', NOW)).toBeNull();
    state.client.mockImplementation(() => { throw new Error('no service key'); });
    expect(await loadFinishSetupNudge('user-1', 'family-1', NOW)).toBeNull();
  });

  it('sends a family that has not brought a calendar in to the page that connects one', () => {
    const calendar = computeCompleteness(finishedLater).missing.find((piece) => piece.key === 'value');
    expect(calendar?.href).toBe('/dashboard/sync');
  });
});
