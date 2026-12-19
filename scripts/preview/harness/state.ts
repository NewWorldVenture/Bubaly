// Page-level values the shims read: which path the screen pretends to be on and
// what a press of a link or router call would have done. Set by entry.tsx
// before the screen renders.
export const previewState = {
  pathname: '/home',
  search: '',
  /** Navigations the screen asked for; shown nowhere, reported for debugging. */
  navigations: [] as string[],
};
