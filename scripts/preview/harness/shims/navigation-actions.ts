// Stand-in for app/(app)/dashboard/navigation-actions.ts (server actions) in
// the preview harness only: nothing saved yet, so the sidebar shows its
// defaults instead of "Your navigation could not be loaded".
export async function loadSidebarPrefs() {
  return { nav: null, children: null };
}
export async function saveSidebarNavAction(_input: unknown) {
  return { ok: true as const };
}
