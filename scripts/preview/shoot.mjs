#!/usr/bin/env node
// Owner previews of signed-in screens, without Supabase, auth or a Next server.
//
//   node scripts/preview/shoot.mjs [screen ...] [--out DIR] [--viewport phone|desktop]
//                                  [--theme light|dark] [--no-label] [--keep-build]
//
// Bundles scripts/preview/harness/entry.tsx and every scripts/preview/screens/*.tsx
// with Vite (Rolldown + Oxc, already in node_modules), compiles app/globals.css
// through the app's own Tailwind config, serves the result to headless Chromium
// from memory (no port is opened) and saves one PNG per screen, viewport and
// theme. Every request that leaves the preview origin is refused. A screen
// argument is a screen name or a screens/ file name; with none, all are shot.
// See scripts/preview/README.md.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const require = createRequire(join(repo, 'package.json'));

const ORIGIN = 'https://preview.local';
const VIEWPORTS = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
};

function parseArgs(argv) {
  const args = { screens: [], out: process.env.PREVIEW_OUT ?? resolve(repo, '../preview-out'), viewports: null, themes: null, label: true, keepBuild: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out') args.out = resolve(argv[++i]);
    else if (arg === '--viewport') (args.viewports ??= []).push(argv[++i]);
    else if (arg === '--theme') (args.themes ??= []).push(argv[++i]);
    else if (arg === '--no-label') args.label = false;
    else if (arg === '--keep-build') args.keepBuild = true;
    else if (arg === '--help' || arg === '-h') { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 13).join('\n')); process.exit(0); }
    else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}`);
    else args.screens.push(basename(arg, extname(arg)));
  }
  return args;
}

function screenFiles() {
  const dir = join(here, 'screens');
  return readdirSync(dir).filter((f) => f.endsWith('.tsx')).sort().map((f) => join(dir, f));
}

/** Virtual module listing every screen file, each loaded lazily so the app's
 *  modules evaluate only after entry.tsx put process.env in place. */
function screensPlugin(files) {
  const id = 'virtual:preview-screens';
  return {
    name: 'preview-screens',
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load(loadId) {
      if (loadId !== `\0${id}`) return null;
      const rows = files.map((file) => `  { file: ${JSON.stringify(basename(file))}, load: () => import(${JSON.stringify(file)}) },`);
      return `export default [\n${rows.join('\n')}\n];\n`;
    },
  };
}

/** Module mocks: a real app module swapped for a harness stand-in wherever it
 *  is imported (by '@/…' or a relative path). Keyed by the real file. */
function mocksPlugin() {
  const mocks = new Map([
    [join(repo, 'components/app/app-context.tsx'), join(here, 'harness/shims/app-context.tsx')],
    // Server actions the signed-in shell calls on mount or on a click.
    [join(repo, 'app/(app)/actions.ts'), join(here, 'harness/shims/app-actions.ts')],
    [join(repo, 'app/(app)/dashboard/navigation-actions.ts'), join(here, 'harness/shims/navigation-actions.ts')],
  ]);
  const mockedNames = ['app-context', 'actions'];
  return {
    name: 'preview-mocks',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || [...mocks.values()].includes(importer)) return null;
      if (!mockedNames.some((name) => source.includes(name))) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved && mocks.has(resolved.id) ? mocks.get(resolved.id) : null;
    },
  };
}

/** Vite's logger, minus the expected noise of bundling app modules that also
 *  run on the server (node:* built-ins they import but never call here). */
async function quietLogger(createLogger) {
  const logger = createLogger('warn');
  const externalized = new Set();
  const warn = logger.warn;
  logger.warn = (msg, options) => {
    const m = /Module "([^"]+)" has been externalized for browser compatibility/.exec(msg);
    if (m) { externalized.add(m[1]); return; }
    if (/PLUGIN_TIMINGS|INEFFECTIVE_DYNAMIC_IMPORT/.test(msg)) return;
    warn(msg, options);
  };
  logger.warnOnce = logger.warn;
  return { logger, externalized };
}

async function bundle(outDir, files) {
  const { build, createLogger } = await import(require.resolve('vite'));
  const { logger, externalized } = await quietLogger(createLogger);
  const loadConfig = require('tailwindcss/loadConfig');
  const tailwind = require('tailwindcss');
  const autoprefixer = require('autoprefixer');
  const twConfig = loadConfig(join(repo, 'tailwind.config.ts'));
  // The app's globs are relative to the repo; make them absolute and add the
  // harness so classes used only in screens or the frame are generated too.
  const content = [
    ...(Array.isArray(twConfig.content) ? twConfig.content : twConfig.content.files).map((glob) => (typeof glob === 'string' ? resolve(repo, glob) : glob)),
    join(here, '**/*.{ts,tsx}'),
  ];
  const shim = (name) => join(here, 'harness/shims', name);
  await build({
    configFile: false,
    root: here,
    mode: 'production',
    logLevel: 'warn',
    customLogger: logger,
    publicDir: false,
    envDir: false,
    resolve: {
      alias: [
        { find: /^next\/navigation$/, replacement: shim('next-navigation.ts') },
        { find: /^next\/link$/, replacement: shim('next-link.tsx') },
        { find: /^next\/dynamic$/, replacement: shim('next-dynamic.tsx') },
        { find: /^next\/image$/, replacement: shim('next-image.tsx') },
        { find: /^server-only$/, replacement: shim('empty.ts') },
        { find: /^next\/headers$/, replacement: shim('next-headers.ts') },
        // Server helpers that client modules import but never call here.
        { find: /^(node:)?crypto$/, replacement: shim('node/crypto.ts') },
        { find: /^(node:)?path$/, replacement: shim('node/path.ts') },
        { find: /^(node:)?fs(\/promises)?$/, replacement: shim('node/fs.ts') },
        { find: /^(node:)?stream$/, replacement: shim('node/stream.ts') },
        { find: /^@\//, replacement: `${repo}/` },
      ],
    },
    oxc: { jsx: { runtime: 'automatic' } },
    // CommonJS helpers from next/dist that client modules reach.
    // process.env reads go to the window object entry.tsx fills (harness/env.ts),
    // not Vite's default empty object, so NEXT_PUBLIC_* values can be set per screen.
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
      'process.env': 'globalThis.process.env',
      __dirname: JSON.stringify('/'),
      __filename: JSON.stringify('/index.js'),
    },
    css: { postcss: { plugins: [tailwind({ ...twConfig, content }), autoprefixer()] } },
    plugins: [mocksPlugin(), screensPlugin(files)],
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      sourcemap: false,
      cssCodeSplit: false,
      modulePreload: false,
      reportCompressedSize: false,
      chunkSizeWarningLimit: Number.MAX_SAFE_INTEGER,
      rolldownOptions: {
        input: { app: join(here, 'harness/entry.tsx') },
        output: { entryFileNames: 'app.js', chunkFileNames: 'chunks/[name]-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' },
        checks: { pluginTimings: false },
        onwarn(warning, warn) {
          if (['MODULE_LEVEL_DIRECTIVE', 'INEFFECTIVE_DYNAMIC_IMPORT', 'PLUGIN_TIMINGS'].includes(warning.code) || /use client|use server/.test(warning.message ?? '')) return;
          warn(warning);
        },
      },
    },
  });
  if (externalized.size) console.log(`(Server-side built-ins left out of the browser bundle: ${[...externalized].sort().join(', ')})`);
  const css = readdirSync(join(outDir, 'assets')).filter((f) => f.endsWith('.css'));
  const links = css.map((f) => `<link rel="stylesheet" href="/assets/${f}">`).join('\n    ');
  writeFileSync(join(outDir, 'index.html'), `<!doctype html>
<html lang="en-US" class="dark">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <title>Bubaly preview (fixture data)</title>
    ${links}
  </head>
  <body class="font-sans antialiased">
    <div id="root"></div>
    <script type="module" src="/app.js"></script>
  </body>
</html>
`);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon' };

/** Serves the bundle, then the app's public/ folder, from memory. */
async function serve(context, outDir) {
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort('blockedbyclient');
    const path = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    for (const base of [outDir, join(repo, 'public')]) {
      const file = resolve(base, `.${path}`);
      if (!file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) continue;
      return route.fulfill({ status: 200, body: readFileSync(file), headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' } });
    }
    return route.fulfill({ status: 404, body: 'Not in the preview bundle' });
  });
}

/** Adds a strip under the shot that says it is a fixture preview, so the label
 *  never covers the design. Falls back to the in-page badge without sharp. */
async function loadSharp() {
  try { return require('sharp'); } catch { return null; }
}

function escapeXml(text) {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

async function labelled(sharp, png, scale, text) {
  const image = sharp(png);
  const { width } = await image.metadata();
  const height = Math.round(28 * scale);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <rect width="100%" height="100%" fill="#1e1b4b"/>
  <text x="${Math.round(12 * scale)}" y="${Math.round(18.5 * scale)}" font-family="Inter, DejaVu Sans, sans-serif" font-size="${Math.round(12 * scale)}" font-weight="600" fill="#ffffff">${escapeXml(text)}</text>
</svg>`;
  return image
    .extend({ bottom: height, background: '#1e1b4b' })
    .composite([{ input: Buffer.from(svg), gravity: 'south' }])
    .png()
    .toBuffer();
}

async function waitReady(page) {
  await page.waitForFunction(() => window.__PREVIEW_READY__ === true || typeof window.__PREVIEW_ERROR__ === 'string', null, { timeout: 30_000 });
  const error = await page.evaluate(() => window.__PREVIEW_ERROR__);
  if (error) throw new Error(error);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const files = screenFiles();
  if (!files.length) throw new Error('No screens in scripts/preview/screens');
  const buildDir = join(tmpdir(), `bubaly-preview-build-${process.pid}`);
  mkdirSync(args.out, { recursive: true });

  const started = Date.now();
  console.log(`Bundling ${files.length} screen file(s)…`);
  await bundle(buildDir, files);
  console.log(`Bundled in ${((Date.now() - started) / 1000).toFixed(1)}s`);

  const sharp = args.label ? await loadSharp() : null;
  const { chromium } = require('playwright');
  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    throw new Error(`Chromium did not start. Install it once with \`npx playwright install --only-shell chromium\` (scripts/preview/README.md says what to do where downloads are blocked).\n${error.message}`);
  }
  const shots = [];
  const problems = [];
  try {
    const indexContext = await browser.newContext({ ...VIEWPORTS.desktop });
    await serve(indexContext, buildDir);
    const indexPage = await indexContext.newPage();
    const pageErrors = [];
    indexPage.on('pageerror', (e) => pageErrors.push(e.message));
    await indexPage.goto(`${ORIGIN}/`);
    try { await waitReady(indexPage); } catch (e) { throw new Error(`${e.message}${pageErrors.length ? `\n${pageErrors.join('\n')}` : ''}`); }
    const index = await indexPage.evaluate(() => window.__PREVIEW_INDEX__);
    await indexContext.close();

    const wanted = args.screens.length
      ? index.filter((s) => args.screens.includes(s.name) || args.screens.includes(basename(s.file, '.tsx')))
      : index;
    const missing = args.screens.filter((a) => !index.some((s) => s.name === a || basename(s.file, '.tsx') === a));
    if (missing.length) throw new Error(`Unknown screen(s): ${missing.join(', ')}. Known: ${index.map((s) => s.name).join(', ')}`);

    for (const screen of wanted) {
      for (const viewportName of screen.viewports.filter((v) => !args.viewports || args.viewports.includes(v))) {
        for (const theme of screen.themes.filter((t) => !args.themes || args.themes.includes(t))) {
          const context = await browser.newContext({ ...VIEWPORTS[viewportName], colorScheme: theme, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'America/New_York' });
          await serve(context, buildDir);
          const page = await context.newPage();
          const errors = [];
          page.on('pageerror', (e) => errors.push(e.message));
          page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
          const query = new URLSearchParams({ screen: screen.name, theme, viewport: viewportName });
          if (Object.keys(screen.env).length) query.set('env', JSON.stringify(screen.env));
          if (!args.label || sharp) query.set('badge', '0');
          const file = join(args.out, `${screen.name}.${viewportName}.${theme}.png`);
          try {
            await page.goto(`${ORIGIN}/?${query}`);
            await waitReady(page);
            const png = await page.screenshot({ fullPage: screen.fullPage, animations: 'disabled', caret: 'hide' });
            const label = `PREVIEW · FIXTURE DATA — ${screen.name} · ${viewportName} · ${theme}`;
            writeFileSync(file, sharp ? await labelled(sharp, png, VIEWPORTS[viewportName].deviceScaleFactor, label) : png);
            const late = await page.evaluate(() => window.__PREVIEW_ERROR__);
            if (late) throw new Error(`${late} (the shot was taken but shows the error)`);
            const report = await page.evaluate(() => window.__PREVIEW_REPORT__);
            shots.push({ screen: screen.name, viewport: viewportName, theme, file, requests: report.calls, unmatched: report.unmatched });
            for (const u of report.unmatched) problems.push(`${screen.name}: no fixture for ${u}`);
            console.log(`  ✓ ${relative(process.cwd(), file) || file}`);
          } catch (e) {
            problems.push(`${screen.name} (${viewportName}, ${theme}): ${e.message}`);
            console.log(`  ✗ ${screen.name} ${viewportName} ${theme}: ${e.message}`);
          }
          for (const err of errors) problems.push(`${screen.name} (${viewportName}, ${theme}) console: ${err}`);
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
    if (!args.keepBuild) rmSync(buildDir, { recursive: true, force: true });
    else console.log(`Build kept at ${buildDir}`);
  }

  const manifest = {
    note: 'Owner previews rendered from FIXTURE data by scripts/preview/shoot.mjs. Not production data or a production capture.',
    createdAt: new Date().toISOString(),
    commit: (() => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(); } catch { return null; } })(),
    shots,
    problems,
  };
  // Keep earlier shots of other screens in the manifest; replace this run's.
  const manifestFile = join(args.out, 'manifest.json');
  try {
    const before = JSON.parse(readFileSync(manifestFile, 'utf8'));
    const fresh = new Set(shots.map((s) => s.file));
    manifest.shots = [...before.shots.filter((s) => !fresh.has(s.file) && existsSync(s.file)), ...shots];
  } catch { /* first run in this folder */ }
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  if (problems.length) {
    console.log(`\n${problems.length} problem(s):\n  ${[...new Set(problems)].join('\n  ')}`);
  }
  console.log(`\n${shots.length} screenshot(s) in ${args.out}`);
  if (shots.length === 0 || problems.some((p) => !p.includes('console:') && !p.includes('no fixture'))) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
