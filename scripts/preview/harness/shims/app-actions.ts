// Stand-in for app/(app)/actions.ts (server actions) in the preview harness
// only. Nothing is saved: every action answers that it did not run.
const notHere = { ok: false as const, error: 'Preview: server actions do not run here' };
export async function updateMyProfileAction(_input: unknown) { return notHere; }
export async function setActiveFamilyAction(_familyId: string): Promise<{ ok: boolean; error?: string }> { return notHere; }
export async function setDefaultDashboardAction(..._args: unknown[]) { return notHere; }
