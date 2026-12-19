// The one type a preview screen file needs. A screen is a React element plus the
// fixture data around it: what /api/* answers, which path the page pretends to
// be on, and which sizes and themes to shoot. Everything here is FIXTURE data
// for owner previews; none of it reaches the production app (nothing under
// app/, components/ or lib/ imports this folder).
import type { ReactElement } from 'react';
import type { AppContextValue } from '@/components/app/app-context';

export type PreviewViewport = 'phone' | 'desktop';
export type PreviewTheme = 'light' | 'dark';

/** What a stubbed request answers. `json` wins over `text`; `sse` sends an
 *  event stream, one `data:` line per entry. */
export type FixtureResponse = {
  status?: number;
  json?: unknown;
  text?: string;
  sse?: string[];
  headers?: Record<string, string>;
  /** Hold the answer this long (ms). Use a very large number to keep a screen
   *  in its loading state. */
  delayMs?: number;
};

export type FixtureRequest = {
  method: string;
  url: URL;
  /** Parsed JSON body when the request sent JSON, else the raw string or null. */
  body: unknown;
  headers: Headers;
  /** How many times this same route was called before, starting at 0. */
  call: number;
};

export type FixtureHandler =
  | FixtureResponse
  | ((request: FixtureRequest) => FixtureResponse | Promise<FixtureResponse>);

export type PreviewScreen = {
  /** Unique, kebab-case. Becomes the file name: <name>.<viewport>.<theme>.png */
  name: string;
  /** One line on what the screen shows, written into the manifest. */
  description?: string;
  /**
   * What to render. A function may return a promise: use it for a server
   * component that is pure given its props, by calling it directly,
   * `element: () => HomeHero({ name: 'Maya' })`. Server components that read
   * cookies, headers or the database cannot render here.
   */
  element: ReactElement | (() => ReactElement | Promise<ReactElement>);
  /**
   * Same-origin requests the screen makes, keyed "METHOD /path" or "/path"
   * (any method). Paths match exactly, or as a prefix when the key ends in *.
   * Unmatched same-origin requests answer 404 and are reported as warnings.
   * Supabase calls go to /__supabase/... (see harness/env.ts).
   */
  api?: Record<string, FixtureHandler>;
  /** usePathname()/useSearchParams() values. Default "/home". */
  pathname?: string;
  search?: string;
  /** Overrides on the fixture signed-in context that useApp() returns
   *  (harness/fixtures/app.ts: the Rivera family, viewer Maya, a parent). */
  app?: Partial<AppContextValue>;
  /** Extra NEXT_PUBLIC_* values, read before any app module loads. */
  env?: Record<string, string>;
  /** 'column' (default) centres the element like the app's main column;
   *  'none' renders it bare on the page background (full screens, fixed UI). */
  frame?: 'column' | 'none';
  viewports?: PreviewViewport[];
  themes?: PreviewTheme[];
  /** Capture the whole scrollable page instead of one viewport. */
  fullPage?: boolean;
  /** Wait until this CSS selector is present before shooting. */
  waitFor?: string;
  /** Runs in the browser after the first render, before the shot: click,
   *  type, open a sheet. Gets the frame's root element. */
  play?: (root: HTMLElement, tools: PlayTools) => Promise<void> | void;
};

export type PlayTools = {
  /** Type into a React-controlled input or textarea. */
  fill: (element: Element | null, value: string) => void;
  click: (element: Element | null) => void;
  /** Resolves when the selector matches, or rejects after `timeoutMs`. */
  waitFor: (selector: string, timeoutMs?: number) => Promise<Element>;
  sleep: (ms: number) => Promise<void>;
  viewport: PreviewViewport;
};

export function defineScreen(screen: PreviewScreen): PreviewScreen;
export function defineScreen(screens: PreviewScreen[]): PreviewScreen[];
export function defineScreen(screen: PreviewScreen | PreviewScreen[]) {
  return screen;
}
