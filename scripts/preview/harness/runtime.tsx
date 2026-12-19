// Renders one preview screen (?screen=<name>&theme=<light|dark>&viewport=<...>)
// or, with no screen, an index of every screen. Signals readiness to the
// Playwright side through window.__PREVIEW_READY__ / __PREVIEW_ERROR__.
import { Component, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import screenFiles from 'virtual:preview-screens';
import type { PlayTools, PreviewScreen, PreviewViewport } from './define-screen';
import { installFetchStub, stubReport } from './fetch-stub';
import { PreviewProviders } from './providers';
import { fixtureApp } from './fixtures/app';
import { FixtureAppProvider } from './shims/app-context';
import { previewState } from './state';

type Loaded = PreviewScreen & { file: string };

type PreviewWindow = Window & {
  __PREVIEW_READY__?: boolean;
  __PREVIEW_ERROR__?: string;
  __PREVIEW_INDEX__?: unknown;
  __PREVIEW_REPORT__?: unknown;
};
const w = window as PreviewWindow;

async function loadScreens(): Promise<Loaded[]> {
  const all: Loaded[] = [];
  for (const entry of screenFiles) {
    const mod = await entry.load();
    const list = Array.isArray(mod.default) ? mod.default : [mod.default];
    for (const screen of list) all.push({ ...screen, file: entry.file });
  }
  return all;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

async function waitForSelector(selector: string, timeoutMs = 8000): Promise<Element> {
  const start = performance.now();
  for (;;) {
    const found = document.querySelector(selector);
    if (found) return found;
    if (performance.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${selector}`);
    await sleep(50);
  }
}

/** Until no stubbed request is in flight for 250ms, at most `limitMs`. */
async function settle(limitMs = 4000) {
  const start = performance.now();
  let quietSince = performance.now();
  while (performance.now() - start < limitMs) {
    await sleep(50);
    if (stubReport.pending > 0) quietSince = performance.now();
    else if (performance.now() - quietSince >= 250) break;
  }
  await frames();
}

function fill(element: Element | null, value: string) {
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) throw new Error('fill: not an input or textarea');
  const proto = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

function click(element: Element | null) {
  if (!(element instanceof HTMLElement)) throw new Error('click: no element');
  element.click();
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { w.__PREVIEW_ERROR__ = `${error.name}: ${error.message}`; }
  render() {
    if (this.state.error) {
      return <pre className="m-4 whitespace-pre-wrap rounded-xl border border-danger p-4 text-sm text-danger">Preview error: {this.state.error.message}</pre>;
    }
    return this.props.children;
  }
}

function Mounted({ onMount, children }: { onMount: () => void; children: ReactNode }) {
  useEffect(() => { onMount(); }, [onMount]);
  return <>{children}</>;
}

/** Small corner label so a preview can never pass for a production capture. */
function FixtureBadge() {
  return (
    <div
      aria-hidden
      data-preview-badge
      style={{ position: 'fixed', left: 8, top: 8, zIndex: 2147483647, pointerEvents: 'none', font: '600 10px/1.2 Inter, system-ui, sans-serif', letterSpacing: '0.04em', textTransform: 'uppercase', padding: '3px 7px', borderRadius: 999, background: 'rgba(124, 58, 237, 0.85)', color: '#fff' }}
    >
      Preview · fixture data
    </div>
  );
}

function renderIndex(screens: Loaded[]) {
  w.__PREVIEW_INDEX__ = screens.map((s) => ({
    name: s.name, file: s.file, description: s.description ?? '', viewports: s.viewports ?? ['phone', 'desktop'],
    themes: s.themes ?? ['light', 'dark'], fullPage: Boolean(s.fullPage), env: s.env ?? {},
  }));
  document.documentElement.classList.add('dark');
  createRoot(document.getElementById('root')!).render(
    <main className="mx-auto max-w-2xl space-y-3 p-6">
      <h1 className="text-xl font-semibold">Bubaly preview screens (fixture data)</h1>
      <ul className="space-y-2">
        {screens.map((s) => (
          <li key={s.name} className="rounded-xl border border-border bg-surface p-3">
            <a className="font-medium text-brand-text" href={`?screen=${encodeURIComponent(s.name)}&theme=dark`}>{s.name}</a>
            <p className="text-sm text-muted">{s.description} ({s.file})</p>
          </li>
        ))}
      </ul>
    </main>,
  );
  w.__PREVIEW_READY__ = true;
}

export async function start(params: URLSearchParams) {
  try {
    const screens = await loadScreens();
    const names = new Set<string>();
    for (const s of screens) {
      if (names.has(s.name)) throw new Error(`Two preview screens are named ${s.name}`);
      names.add(s.name);
    }
    const name = params.get('screen');
    if (!name) { renderIndex(screens); return; }
    const screen = screens.find((s) => s.name === name);
    if (!screen) throw new Error(`No preview screen named ${name}`);

    const theme = params.get('theme') === 'light' ? 'light' : 'dark';
    const viewport = (params.get('viewport') === 'desktop' ? 'desktop' : 'phone') as PreviewViewport;
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(theme);
    root.style.colorScheme = theme;
    root.lang = 'en-US';
    document.body.classList.add('font-sans', 'antialiased');

    previewState.pathname = screen.pathname ?? '/home';
    previewState.search = screen.search ?? '';
    installFetchStub(screen.api ?? {});

    const container = document.getElementById('root')!;
    const frame = screen.frame ?? 'column';
    const element = typeof screen.element === 'function' ? await screen.element() : screen.element;
    const content = frame === 'column'
      ? <main className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-6 sm:py-8">{element}</main>
      : element;

    let resolveMount: () => void = () => {};
    const mounted = new Promise<void>((resolve) => { resolveMount = resolve; });
    createRoot(container).render(
      <Boundary>
        <PreviewProviders>
          <FixtureAppProvider value={{ ...fixtureApp, ...screen.app }}>
            <Mounted onMount={resolveMount}>{content}</Mounted>
          </FixtureAppProvider>
        </PreviewProviders>
      </Boundary>,
    );
    if (params.get('badge') !== '0') {
      const badge = document.createElement('div');
      document.body.appendChild(badge);
      createRoot(badge).render(<FixtureBadge />);
    }

    await mounted;
    await document.fonts.ready;
    await settle();
    if (screen.waitFor) await waitForSelector(screen.waitFor);
    if (screen.play) {
      const tools: PlayTools = { fill, click, waitFor: waitForSelector, sleep, viewport };
      await screen.play(container, tools);
      await settle();
    }
    await frames();
    w.__PREVIEW_REPORT__ = { calls: stubReport.calls, unmatched: stubReport.unmatched, navigations: previewState.navigations };
    w.__PREVIEW_READY__ = true;
  } catch (error) {
    w.__PREVIEW_ERROR__ = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}
