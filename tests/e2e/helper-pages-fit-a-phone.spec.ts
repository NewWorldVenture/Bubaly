import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { expect, test, type Page } from '@playwright/test';
import { reactBrowserScripts } from './helpers/react-browser';

// The two helper pass pages at phone width, laid out by the app's own built CSS.
//
// The helper's card (/h/<token>) is read by a babysitter standing in someone
// else's kitchen, on whatever phone they carry; the parents' page
// (/dashboard/helpers) is where a pass is made, its link handed over and its
// questions answered, often from a phone too. Both are mounted here with real
// React, the real helper components, Button/Input/QrCode and the app's
// Tailwind build, fed a realistic babysitter pass: two children, allergies,
// medicine, bedtime steps, emergency contacts, Wi-Fi, house notes, a long
// helper name, long notes and unbroken strings (an email address, a Wi-Fi
// password, a link) that are the usual way a phone page grows sideways.
//
// At 320, 375, 414 and 768 px, on a touch screen (coarse pointer, where the app's
// buttons take their 44 px minimum), each screen must:
//   - not scroll sideways, and have nothing that ends past the screen's edge;
//   - give every control (link, button, field, checkbox row, disclosure) a tap
//     area of at least 44 × 44 px;
//   - on the card, show the emergency call button on the first screen.
//
// No network, no server actions, no account: the actions and the card's three
// API calls are answered in the page. The fixture follows the components'
// import graph itself (collect), so a new import is picked up, not missed.
test.use({ trace: 'off', screenshot: 'off', video: 'off', hasTouch: true, isMobile: true, locale: 'en-US' });

const ORIGIN = 'https://helper-phone-fixture.invalid';
const { react, reactDom } = reactBrowserScripts();
const icons = fs.readFileSync(path.join(path.dirname(require.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.min.js'), 'utf8');

// Answered in the page, never loaded: framework, i18n, toasts, the confirm
// dialog, the server actions and the QR library (a fixed-size stand-in SVG).
const isolated = new Set([
  'react', 'react-dom', 'lucide-react', 'next/navigation', 'next/link', 'qrcode',
  '@/components/i18n/locale-provider', '@/components/i18n/use-format', '@/components/ui/toast', '@/components/ui/confirm',
  '@/app/(app)/dashboard/helpers/actions',
]);
const modules: Record<string, { source: string; imports: Record<string, string> }> = {};
function collect(filename: string): string {
  const id = path.resolve([filename, `${filename}.ts`, `${filename}.tsx`, path.join(filename, 'index.ts')]
    .find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) ?? filename);
  if (modules[id]) return id;
  const raw = fs.readFileSync(id, 'utf8');
  const source = /\.tsx?$/.test(id)
    ? ts.transpileModule(raw, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React } }).outputText
    : raw;
  const item = modules[id] = { source, imports: {} as Record<string, string> };
  for (const match of source.matchAll(/require\(["']([^"']+)["']\)/g)) {
    const name = match[1];
    if (isolated.has(name)) { item.imports[name] = name; continue; }
    item.imports[name] = collect(name.startsWith('@/') ? path.resolve(name.slice(2))
      : name.startsWith('.') ? path.resolve(path.dirname(id), name)
        : require.resolve(name, { paths: [path.dirname(id)] }));
  }
  return id;
}
const entries = {
  card: collect('components/helpers/helper-card-view.tsx'),
  closed: collect('components/helpers/helper-pass-closed.tsx'),
  manager: collect('components/helpers/helper-pass-manager.tsx'),
};

let css = '';
test.beforeAll(async () => {
  const config = { exports: {} as { default: import('tailwindcss').Config } };
  const code = ts.transpileModule(fs.readFileSync('tailwind.config.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  new Function('module', 'exports', 'require', code)(config, config.exports, require);
  css = (await postcss([tailwindcss(config.exports.default), autoprefixer()]).process(fs.readFileSync('app/globals.css', 'utf8'), { from: 'app/globals.css' })).css;
});

// ---- Fixture data: a babysitter's evening, with the long strings phones choke on.
const HOUR = 3_600_000;
const NOW = Date.now();
const iso = (offsetHours: number) => new Date(NOW + offsetHours * HOUR).toISOString();
const LONG_HELPER = 'Maximiliana Alexandrina Featherstonehaugh-Montgomery';

const CARD = {
  passId: 'pass-fixture', familyName: 'Fixture Family', helperName: LONG_HELPER, template: 'babysitter', state: 'active',
  startsAt: iso(-1), endsAt: iso(5), timezone: 'UTC',
  sections: ['children', 'allergies', 'medications', 'conditions', 'bedtime', 'schedule', 'emergency', 'house_notes', 'wifi', 'pets'],
  parentNote: 'Dinner is in the fridge (the blue container, reheat 3 minutes). Screens off at 7:30, one episode only if homework is finished. '
    + 'If the little one wakes up after bedtime, a glass of water and the night light usually does it; please do not let anyone talk you into a second dessert. '
    + 'Recipe notes: https://example.invalid/a-very-long-shared-link-to-the-family-recipe-folder-that-does-not-break-anywhere',
  codeWord: 'Pineapple',
  children: [
    {
      memberId: 'kid-1', firstName: 'Aurelia-Josephine', age: 8, allergies: ['peanuts', 'tree nuts', 'sesame'], conditions: ['mild asthma'],
      medications: [{ name: 'Albuterol inhaler', dosage: '2 puffs', instructions: 'Only if wheezing after running around; wait one minute between puffs and call us after.', times: ['as needed'] }],
      bedtime: { time: '19:30', windDownMinutes: 30, steps: ['Bath (not too hot)', 'Pyjamas and teeth', 'Two short stories, the dragon one first', 'Lights off, door open a crack'], notes: 'Likes the hallway light on until asleep.' },
    },
    {
      memberId: 'kid-2', firstName: 'Theo', age: 4, allergies: [], conditions: [],
      medications: [{ name: 'Children’s antihistamine', dosage: '5 ml', instructions: null, times: ['18:00'] }],
      bedtime: { time: '19:00', windDownMinutes: null, steps: ['Milk', 'Teeth', 'Song'], notes: null },
    },
  ],
  emergency: {
    number: '911', address: '1234 Synthetic Boulevard, Apartment 56B, Exampleton, NJ 07000',
    parents: [{ name: 'Parent One With A Rather Long Name', phone: '+1 (555) 010-2345' }, { name: 'Parent Two', phone: null }],
    contacts: [
      { name: 'Neighbour Example', relationship: 'Next-door neighbour', phone: '+1 (555) 010-9876', canPickup: true },
      { name: 'Grandparent Example-Longname', relationship: 'Grandparent', phone: '+1 (555) 010-5555', canPickup: false },
    ],
    plans: [{ title: 'Fire', instructions: 'Get everyone out by the front door.\nDo not stop for belongings.', safeLocation: 'The big oak tree across the street' }],
  },
  schedule: [{ title: 'Swim lesson pick-up', startsAt: iso(1), endsAt: iso(1.5), location: 'Community pool, side entrance by the car park', who: ['Aurelia-Josephine'] }],
  houseNotes: [
    { category: 'house', label: 'Thermostat', value: '20 °C', note: 'Hallway panel, press the up arrow twice.' },
    { category: 'house', label: 'Fuse box', value: null, note: 'In the garage, behind the bikes.' },
  ],
  wifi: [{ network: 'FixtureHomeNetwork-5G-Upstairs-Extender', password: 'Xk9pQ2rT7vW4yZ8bN3mL6hJ1fD5sA0gCq' }],
  pets: [{ name: 'Biscuit', species: 'dog', notes: 'Feed one scoop at 6 pm. Will pretend he has not eaten.' }],
};
const QUESTIONS = [
  { id: 'q1', question: 'Can Theo have a yoghurt before bed, or is that too close to brushing teeth?', answer: 'Yes, a small one is fine before teeth.', answeredAt: iso(-0.2), createdAt: iso(-0.5) },
  { id: 'q2', question: 'Where are the spare house keys?', answer: null, answeredAt: null, createdAt: iso(-0.1) },
];
const NOTES = [{ text: 'Both ate dinner. Aurelia-Josephine finished homework; Theo had a small tantrum about pyjamas but settled quickly.', at: iso(-0.3) }];

const pass = (over: Record<string, unknown>) => ({
  id: 'p', template: 'babysitter', helperName: 'Sam Example', helperContact: null, children: ['Aurelia-Josephine', 'Theo'],
  sections: ['children', 'allergies', 'medications', 'bedtime', 'emergency', 'house_notes', 'wifi'],
  startsAt: iso(-1), endsAt: iso(4), hasCodeWord: true, parentNote: null, createdAt: iso(-2),
  revokedAt: null, endedByHelperAt: null, lastOpenedAt: iso(-0.5), events: [], questions: [], ...over,
});
const PASSES = [
  pass({
    id: 'p-active', helperName: LONG_HELPER, helperContact: 'maximiliana.featherstonehaugh-montgomery@example-family-domain.invalid',
    events: [
      { id: 'e1', kind: 'emergency', topic: 'allergies', detail: 'Theo has a rash on his arm after dinner, is that an allergy, what do I do?', at: iso(-0.4) },
      { id: 'e2', kind: 'asked', topic: 'bedtime', detail: 'What time is bedtime for Aurelia-Josephine?', at: iso(-0.6) },
      { id: 'e3', kind: 'opened', topic: null, detail: null, at: iso(-0.9) },
    ],
    questions: [
      { id: 'mq1', question: 'Where are the spare house keys? The front door one is sticking and I want to be sure I can lock up when we go to the park.', answer: null, answeredAt: null, createdAt: iso(-0.1) },
      { id: 'mq2', question: 'Can Theo have a yoghurt?', answer: 'Yes, a small one.', answeredAt: iso(-0.2), createdAt: iso(-0.5) },
    ],
  }),
  pass({ id: 'p-soon', template: 'grandparent', helperName: 'Grandparent Example', startsAt: iso(20), endsAt: iso(68), lastOpenedAt: null, children: ['Theo'] }),
  pass({ id: 'p-tutor', template: 'tutor', helperName: 'Tutor Example', startsAt: iso(-30), endsAt: iso(-28), children: ['Aurelia-Josephine'], sections: ['children', 'emergency', 'schedule'], events: [{ id: 'e9', kind: 'note', topic: null, detail: 'Fractions done, spelling next week.', at: iso(-28.5) }] }),
  pass({ id: 'p-off', template: 'house_sitter', helperName: 'House Sitter Example', children: [], sections: ['emergency', 'house_notes', 'pets', 'wifi'], startsAt: iso(-72), endsAt: iso(48), revokedAt: iso(-24) }),
];
const KIDS = [{ id: 'kid-1', name: 'Aurelia-Josephine' }, { id: 'kid-2', name: 'Theo' }];

type Scene =
  | { kind: 'card' }
  | { kind: 'closed'; closed: string }
  | { kind: 'manager'; passes: 'list' | 'none' };

async function mount(page: Page, width: number, scene: Scene) {
  await page.setViewportSize({ width, height: 640 });
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url === `${ORIGIN}/`) {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en" class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body class="font-sans antialiased bg-bg text-fg"><div id="root"></div></body></html>' });
    } else if (url.startsWith(`${ORIGIN}/api/helper-pass/fixture-token/ask`)) {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({
        answer: { topic: 'allergies', answered: true, urgent: true, lines: [], offerToAskParents: true },
        text: ['Aurelia-Josephine is allergic to peanuts, tree nuts and sesame. If her lips swell or she has trouble breathing, call 911 now.'],
      }) });
    } else if (url === `${ORIGIN}/api/helper-pass/fixture-token?only=questions`) {
      // The card polls for the parents' answers every 20 seconds.
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ questions: QUESTIONS }) });
    } else throw new Error(`Unexpected request in helper phone fixture: ${url}`);
  });
  await page.goto(`${ORIGIN}/`);
  await page.addStyleTag({ content: css });
  for (const content of [react, reactDom, 'window.react = window.React;', icons]) await page.addScriptTag({ content });
  const messages = JSON.parse(fs.readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;
  await page.evaluate(({ sources, entries, messages, scene, data }) => {
    const w = window as unknown as Record<string, any>;
    const R = w.React, D = w.ReactDOM;
    const errors: string[] = w.__helperErrors = [];
    window.addEventListener('error', (e) => errors.push(e.message));
    window.addEventListener('unhandledrejection', (e) => { errors.push(String(e.reason)); e.preventDefault(); });
    const t = (key: string, vars: Record<string, unknown> = {}) =>
      Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), messages[key] ?? key);
    const when = (v: string) => new Date(v).toISOString().slice(0, 16).replace('T', ' ');
    const format = { fmtDateTime: (v: string) => `Sat, Dec 19, ${when(v).slice(11)}`, fmtTime: (v: string) => when(v).slice(11), fmtTimeAgo: () => '12 minutes ago' };
    const inert = () => { throw new Error('This fixture does not run that action'); };
    const mocks: Record<string, unknown> = {
      react: R, 'react-dom': D, 'lucide-react': w.LucideReact,
      'next/navigation': { useRouter: () => ({ refresh() {}, push: inert, replace: inert }) },
      'next/link': { default: (props: Record<string, unknown>) => R.createElement('a', props, props.children) },
      qrcode: { default: { toString: async (_v: string, o: { width: number }) => `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${o.width}"><rect data-qr="1" width="100%" height="100%" fill="#000"/></svg>` } },
      '@/components/i18n/locale-provider': { useTranslations: () => t, useLocale: () => ({ code: 'en-US', dir: 'ltr' }), useFamilyTimeZone: () => 'UTC', usePlural: () => t },
      '@/components/i18n/use-format': { useFormat: () => format },
      '@/components/ui/toast': { useToast: () => ({ success() {}, error(m: string) { errors.push(`toast: ${m}`); } }) },
      '@/components/ui/confirm': { useConfirm: () => async () => false },
      '@/app/(app)/dashboard/helpers/actions': {
        createHelperPassAction: async () => ({ ok: true, path: '/h/hp_0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJ' }),
        answerHelperQuestionAction: inert, extendHelperPassAction: inert, revokeHelperPassAction: inert, rotateHelperPassLinkAction: inert,
      },
    };
    const loaded: Record<string, { exports: Record<string, any> }> = {};
    const load = (id: string): any => {
      if (id in mocks) return mocks[id];
      if (loaded[id]) return loaded[id].exports;
      const item = sources[id];
      if (!item) throw new Error(`Unexpected fixture module ${id}`);
      const m = loaded[id] = { exports: {} };
      new Function('require', 'module', 'exports', item.source)((name: string) => load(item.imports[name]), m, m.exports);
      return m.exports;
    };
    const element = scene.kind === 'card'
      ? R.createElement(load(entries.card).HelperCardView, { token: 'fixture-token', card: data.card, initialQuestions: data.questions, initialNotes: data.notes })
      : scene.kind === 'closed'
        ? R.createElement(load(entries.closed).HelperPassClosed, { kind: scene.closed, startsAt: data.card.endsAt })
        // The signed-in shell's content column at phone width: .app-main's gutter.
        : R.createElement('main', { className: 'app-main pb-24 pt-4' }, R.createElement('div', { className: 'mx-auto max-w-[1480px] space-y-5' },
          R.createElement('h1', { className: 'text-2xl font-bold' }, t('helpers.pageTitleParents')),
          R.createElement(load(entries.manager).HelperPassManager, { kids: data.kids, passes: scene.passes === 'list' ? data.passes : [], nowIso: new Date().toISOString() })));
    D.createRoot(document.getElementById('root')).render(element);
  }, { sources: modules, entries, messages, scene, data: { card: CARD, questions: QUESTIONS, notes: NOTES, passes: PASSES, kids: KIDS } });
  await page.locator('#root > *').first().waitFor();
}

type Fit = { scrollWidth: number; past: string[]; small: string[] };

/** What runs off the screen's sides, and every control whose tap area is under 44 × 44 px. */
function fit(page: Page): Promise<Fit> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const describe = (e: Element) => {
      const text = (e.getAttribute('aria-label') || (e as HTMLElement).innerText || (e as HTMLInputElement).placeholder || e.getAttribute('name') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''} "${text}"`;
    };
    const visible = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== 'hidden'; };
    const past = Array.from(document.querySelectorAll('#root *')).filter(visible)
      .filter((e) => { const r = e.getBoundingClientRect(); return r.right > vw + 0.5 || r.left < -0.5; })
      .map((e) => { const r = e.getBoundingClientRect(); return `${describe(e)} spans ${Math.round(r.left)}–${Math.round(r.right)} (screen ${vw})`; });
    const targets = Array.from(document.querySelectorAll('#root :is(a[href], button, select, textarea, summary, input:not([type=checkbox]):not([type=radio]), label:has(> input[type=checkbox]))'));
    const small = targets.filter(visible).filter((e) => !e.closest('.sr-only'))
      .filter((e) => { const r = e.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5; })
      .map((e) => { const r = e.getBoundingClientRect(); return `${describe(e)} is ${Math.round(r.width)}×${Math.round(r.height)}`; });
    return { scrollWidth: document.documentElement.scrollWidth, past, small };
  });
}

async function expectFits(page: Page, width: number, what: string) {
  const found = await fit(page);
  expect(found.past, `${what}: nothing ends past the screen at ${width} px`).toEqual([]);
  expect(found.scrollWidth, `${what}: the page does not scroll sideways at ${width} px`).toBe(width);
  expect(found.small, `${what}: every control is at least 44 × 44 px at ${width} px`).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __helperErrors: string[] }).__helperErrors)).toEqual([]);
}

const SHOTS = process.env.HELPER_PHONE_SHOTS;

// 320 (the smallest phones), 375 and 414 (most phones) and 768 (a tablet held upright).
for (const width of [320, 375, 414, 768]) {
  test.describe(`at ${width} px`, () => {
    test('the touch emulation matches a phone (coarse pointer)', async ({ page }) => {
      await mount(page, width, { kind: 'closed', closed: 'ended' });
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    });

    test("the helper's card fits, and the emergency call is on the first screen", async ({ page }) => {
      await mount(page, width, { kind: 'card' });
      const call = page.getByRole('link', { name: 'Call 911' });
      await expect(call).toBeVisible();
      const box = (await call.boundingBox())!;
      expect(box.y + box.height, 'the call button ends inside the first 568 px (an iPhone SE screen)').toBeLessThanOrEqual(568);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `card-${width}.png`), fullPage: true });
      await expectFits(page, width, 'card');

      // An answer that is urgent puts a second call button in the Ask box.
      await page.getByRole('textbox', { name: 'Your question' }).fill('Is the rash on her arm an allergy? What do I do?');
      await page.getByRole('button', { name: 'Ask', exact: true }).click();
      await expect(page.getByRole('link', { name: 'Call 911' })).toHaveCount(2);
      await expectFits(page, width, 'card with an urgent answer');

      // "I'm done" asks before it ends the pass; both answers fit side by side or wrap.
      await page.getByRole('button', { name: "I'm done for today" }).click();
      await expect(page.getByRole('button', { name: 'Yes, end it' })).toBeVisible();
      await expectFits(page, width, 'card asking to end');
    });

    for (const closed of ['not_found', 'scheduled', 'ended', 'revoked', 'rate_limited', 'done']) {
      test(`the closed card (${closed}) fits`, async ({ page }) => {
        await mount(page, width, { kind: 'closed', closed });
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expectFits(page, width, `closed ${closed}`);
      });
    }

    test("the parents' list of passes fits, with its activity open", async ({ page }) => {
      await mount(page, width, { kind: 'manager', passes: 'list' });
      await expect(page.getByText(LONG_HELPER)).toBeVisible();
      for (const summary of await page.locator('summary').all()) await summary.click();
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `parents-list-${width}.png`), fullPage: true });
      await expectFits(page, width, 'pass list');
    });

    test("the parents' create form fits, and the link it hands over fits with its QR code", async ({ page }) => {
      await mount(page, width, { kind: 'manager', passes: 'none' });
      await page.getByRole('combobox', { name: /^Starts/ }).selectOption('later');
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `parents-create-${width}.png`), fullPage: true });
      await expectFits(page, width, 'create form');

      await page.getByRole('textbox', { name: /^Their name/ }).fill(LONG_HELPER);
      await page.getByRole('combobox', { name: /^Starts/ }).selectOption('now');
      await page.getByRole('button', { name: 'Create pass' }).click();
      const reveal = page.getByRole('region', { name: /Link for .* is ready/ });
      await expect(reveal).toBeVisible();
      await expect(reveal.locator('svg rect[data-qr]')).toHaveCount(1);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `parents-link-${width}.png`), fullPage: true });
      await expectFits(page, width, 'link reveal');
    });
  });
}
