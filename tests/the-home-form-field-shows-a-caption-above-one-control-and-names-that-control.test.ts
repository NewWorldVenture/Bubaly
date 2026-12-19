// components/home/field.tsx — the labelled field the Home and Auto forms are
// built from (Repair Help, Find a pro, the Service log and Warranties; Vehicles,
// Insurance, Licenses, Registration, Rentals, Service and Accident). It has one
// control of its own: a <label> that shows a caption above the single control it
// is handed and WRAPS that control, so the caption is the control's accessible
// name and a click on the caption lands on the control.
//
// The real Field, rendered three ways:
//   - with tests/helpers/module-harness.tsx, alone and inside the real Repair
//     Help page (DiagnoseClient), where only the network (`fetch`), the locale
//     provider (the real en-US catalogue) and the UI kit's Button, Select and
//     Textarea (plain host elements) are replaced;
//   - with react-dom's own server renderer around the REAL UI-kit Input, Select
//     and Textarea, for the markup a browser is handed.
//
// The browser's half cannot be driven without a DOM: moving focus to the
// control when the caption is clicked. That is what a browser does for the
// first control nested in a <label> that has no `for`, so the markup case pins
// exactly that nesting, and the other cases reach every control through its
// caption and nothing else.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement, isValidElement, type FunctionComponent, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, change, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { Field } = await import('@/components/home/field');
const { DiagnoseClient } = await import('@/components/home/diagnose-client');

// ── how a browser resolves a wrapping label ──────────────────────────────────

/** The elements a <label> can label (HTML: "labelable elements"). */
const LABELABLE = new Set(['input', 'select', 'textarea', 'button', 'meter', 'output', 'progress']);
const labelable = (tree: ReactNode): Node[] => nodes(tree).filter((node) => typeof node.type === 'string' && LABELABLE.has(node.type));
const inside = (node: Node): Node[] => nodes(node.props.children as ReactNode);

/** What a label reads as: its text, without the text held inside a control. */
function caption(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(caption).join('');
  if (!isValidElement<{ children?: ReactNode }>(node)) return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  return typeof node.type === 'string' && LABELABLE.has(node.type) ? '' : caption(node.props.children);
}

/**
 * What a screen reader calls a control: its own aria-label, or else the caption
 * of each <label> without a `for` whose FIRST labelable descendant it is.
 */
function accessibleName(tree: ReactNode, control: Node): string {
  const own = control.props['aria-label'];
  if (typeof own === 'string') return own;
  return nodes(tree)
    .filter((node) => node.type === 'label' && node.props.htmlFor === undefined && labelable(node.props.children as ReactNode)[0] === control)
    .map((label) => caption(label).trim())
    .join(' ');
}

/** The one control under a caption, found the way a person finds it: by the words above it. */
function under(tree: ReactNode, words: string): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label' && caption(node).trim() === words);
  expect(labels, `labels captioned "${words}"`).toHaveLength(1);
  const controls = labelable(labels[0].props.children as ReactNode);
  expect(controls, `controls under "${words}"`).toHaveLength(1);
  return controls[0];
}

const option = (value: string, label: string) => createElement('option', { key: value, value }, label);
/**
 * `<Field label={label}>{control}</Field>`, as the forms write it. The cast only
 * lets `createElement` take the child as its third argument: Field's own props
 * require `children`, which JSX fills in from the nesting.
 */
const field = (label: string, control: ReactElement) =>
  createElement(Field as FunctionComponent<{ label: string; children?: ReactNode }>, { label }, control);

// ── the markup a browser is handed ───────────────────────────────────────────

/**
 * One <label> is the whole of the markup; it has no `for` pointing anywhere
 * else; the caption comes first; and the only labelable element in it is the
 * control, still carrying its own name.
 */
function expectWrapped(html: string, words: string, tag: 'input' | 'select' | 'textarea', name: string): void {
  expect(html.match(/<label\b/g)).toHaveLength(1);
  expect(html.startsWith('<label')).toBe(true);
  expect(html.endsWith('</label>')).toBe(true);
  expect(html.slice(0, at(html, '>') + 1)).not.toMatch(/\sfor=/);
  expect(html.match(/<(?:input|select|textarea|button|meter|output|progress)\b/g)).toEqual([`<${tag}`]);
  const control = html.slice(at(html, `<${tag}`));
  expect(control.slice(0, at(control, '>') + 1)).toContain(`name="${name}"`);
  expect(at(html, `>${words}</span>`)).toBeLessThan(at(html, `<${tag}`));
  expect(html.match(/<span\b/g)).toHaveLength(1);
}

// ── the Repair Help page ─────────────────────────────────────────────────────

type Asset = Parameters<typeof DiagnoseClient>[0]['assets'][number];

const asset = (over: Partial<Asset>): Asset => ({
  id: 'asset-x', family_id: h.app.familyId, name: 'Item', category: null, brand: null, model: null,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', ...over,
} as Asset);
const DISHWASHER = asset({ id: 'asset-dw', name: 'Kitchen dishwasher', category: 'dishwasher', brand: 'Bosch', model: 'SHX78' });
const FURNACE = asset({ id: 'asset-fu', name: 'Basement furnace', category: 'hvac', brand: 'Carrier', model: '59TP6' });

const fetchMock = vi.fn<(url: string, init: { method: string; body: string }) => Promise<unknown>>();
const repairHelp = () => render(h.hooks, createElement(DiagnoseClient, { assets: [DISHWASHER, FURNACE] }));

// ── every form that uses the field ───────────────────────────────────────────

const ROOT = process.cwd();
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return walk(path);
    return path.endsWith('.tsx') ? [path] : [];
  });
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the Home form field', () => {
  it('CONTROL-FE8E8F3648FC the label shows its caption above the control it wraps, and that caption is the name the control is reached by', () => {
    const typed: string[] = [];
    const tree = render(h.hooks, field('Policy number', createElement('input', {
      name: 'policy_number', defaultValue: 'HW-1',
      onChange: (event: { target: { value: string } }) => { typed.push(event.target.value); },
    })));

    // One label, and it is the whole field: nothing is rendered outside it.
    const labels = nodes(tree).filter((node) => node.type === 'label');
    expect(labels).toHaveLength(1);
    const [label] = labels;
    expect(nodes(tree)[0]).toBe(label);
    // No `for`: a label that points somewhere else stops naming what it wraps.
    expect(label.props.htmlFor).toBeUndefined();

    // The caption is shown once, as the words handed in, before the control.
    const spans = inside(label).filter((node) => node.type === 'span');
    expect(spans).toHaveLength(1);
    expect(text(spans[0])).toBe('Policy number');
    expect(text(tree)).toBe('Policy number');
    const control = under(tree, 'Policy number');
    expect(at(inside(label), spans[0])).toBeLessThan(at(inside(label), control));

    // The control is the one handed in, untouched, and the caption names it.
    expect(control.type).toBe('input');
    expect(control.props.name).toBe('policy_number');
    expect(control.props.defaultValue).toBe('HW-1');
    expect(control.props['aria-label']).toBeUndefined();
    expect(accessibleName(tree, control)).toBe('Policy number');

    // Typing into the control reached by its caption reaches the form's own handler.
    expect(typed).toEqual([]);
    change(control, 'HW-2209');
    expect(typed).toEqual(['HW-2209']);
  });

  it('CONTROL-FE8E8F3648FC fields side by side each name their own control, and a dropdown\'s options or a box\'s text are not read as part of the caption', () => {
    const tree = render(h.hooks, createElement('form', null,
      field('Provider', createElement('input', { name: 'provider', defaultValue: 'Acme Heating' })),
      field('Cost', createElement('input', { name: 'cost', type: 'number' })),
      field('Notes', createElement('textarea', { name: 'description', defaultValue: 'Replaced the anode rod' })),
      field('Trade', createElement('select', { name: 'trade', defaultValue: 'electrician' },
        [option('plumber', 'Plumber'), option('electrician', 'Electrician')])),
    ));

    expect(under(tree, 'Provider').props.name).toBe('provider');
    expect(under(tree, 'Cost').props.name).toBe('cost');
    expect(under(tree, 'Notes').props.name).toBe('description');
    expect(under(tree, 'Trade').props.name).toBe('trade');
    expect(under(tree, 'Notes').type).toBe('textarea');
    expect(under(tree, 'Trade').type).toBe('select');

    // Every control in the form has a name, each its own, in reading order.
    const controls = labelable(tree);
    expect(controls.map((control) => control.props.name)).toEqual(['provider', 'cost', 'description', 'trade']);
    expect(controls.map((control) => accessibleName(tree, control))).toEqual(['Provider', 'Cost', 'Notes', 'Trade']);

    // The dropdown keeps its options; they are its choices, not its name.
    expect(text(under(tree, 'Trade'))).toBe('PlumberElectrician');
    expect(accessibleName(tree, under(tree, 'Trade'))).not.toContain('Plumber');
  });

  it('CONTROL-FE8E8F3648FC the page markup nests an input, a dropdown and a text box inside their label with no "for" pointing elsewhere, so a click on the caption lands on that control', async () => {
    // The REAL UI-kit controls the Home forms pass in, not the harness stand-ins.
    const kit = await vi.importActual<typeof import('@/components/ui/input')>('@/components/ui/input');

    const input = renderToStaticMarkup(field('Company', createElement(kit.Input, { name: 'company' })));
    expectWrapped(input, 'Company', 'input', 'company');

    const select = renderToStaticMarkup(field('Trade', createElement(kit.Select, { name: 'trade', defaultValue: 'electrician' },
      [option('plumber', 'Plumber'), option('electrician', 'Electrician')])));
    expectWrapped(select, 'Trade', 'select', 'trade');
    // The options sit inside the dropdown, after the caption has closed.
    expect(at(select, '>Trade</span>')).toBeLessThan(at(select, '<option'));
    expect(at(select, '</select>')).toBeLessThan(at(select, '</label>'));

    const textarea = renderToStaticMarkup(field('Notes', createElement(kit.Textarea, { name: 'notes', rows: 2 })));
    expectWrapped(textarea, 'Notes', 'textarea', 'notes');
    expect(at(textarea, '</textarea>')).toBeLessThan(at(textarea, '</label>'));
  });

  it('CONTROL-FE8E8F3648FC a caption is shown as it was written, never read as markup', () => {
    const html = renderToStaticMarkup(field('Parts & labour <est.>', createElement('input', { name: 'cost' })));
    expect(html).toContain('>Parts &amp; labour &lt;est.&gt;</span>');
    expect(html).not.toContain('<est.>');
    expectWrapped(html, 'Parts &amp; labour &lt;est.&gt;', 'input', 'cost');
  });

  it('CONTROL-FE8E8F3648FC on the Repair Help page every control is named by the caption above it, and what is picked and typed under those captions is what gets sent', async () => {
    // Reachable: /dashboard/home/diagnose renders this client.
    expect(existsSync('app/(app)/dashboard/home/diagnose/page.tsx')).toBe(true);
    expect(readFileSync('app/(app)/dashboard/home/diagnose/page.tsx', 'utf8')).toContain('<DiagnoseClient');

    let tree = repairHelp();
    const fields = labelable(tree).filter((node) => node.type !== 'button');
    expect(fields.map((node) => node.type)).toEqual(['select', 'select', 'textarea']);
    expect(fields.map((node) => accessibleName(tree, node))).toEqual(['Which item?', 'Category (if not listed)', "What's happening?"]);

    // Diagnose is its own button, not swallowed by the label above it.
    const diagnose = byName(tree, 'Diagnose', 'button');
    expect(nodes(tree).filter((node) => node.type === 'label' && inside(node).includes(diagnose))).toHaveLength(0);
    expect(diagnose.props.disabled).toBe(true);

    change(under(tree, "What's happening?"), 'Leaks under the door');
    tree = repairHelp();
    expect(under(tree, "What's happening?").props.value).toBe('Leaks under the door');
    expect(byName(tree, 'Diagnose', 'button').props.disabled).toBe(false);
    // Typing under one caption left the other two alone.
    expect(under(tree, 'Which item?').props.value).toBe('');
    expect(under(tree, 'Category (if not listed)').props.value).toBe('');

    change(under(tree, 'Which item?'), 'asset-dw');
    tree = repairHelp();
    expect(under(tree, 'Which item?').props.value).toBe('asset-dw');
    expect(under(tree, 'Category (if not listed)').props.value).toBe('dishwasher');

    change(under(tree, 'Category (if not listed)'), 'washer');
    tree = repairHelp();
    expect(under(tree, 'Category (if not listed)').props.value).toBe('washer');
    expect(under(tree, 'Which item?').props.value).toBe('asset-dw');
    expect(under(tree, "What's happening?").props.value).toBe('Leaks under the door');

    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ text: 'Clean the door gasket.', recommendedTrade: 'appliance', recommendedTradeLabel: 'Appliance Repair' }) });
    await click(byName(tree, 'Diagnose', 'button'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/home/diagnose');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      assetId: 'asset-dw', assetName: 'Kitchen dishwasher', category: 'washer', brand: 'Bosch', model: 'SHX78', symptom: 'Leaks under the door',
    });

    // The answer shows, and the three fields still hold what was entered.
    tree = repairHelp();
    expect(text(tree)).toContain('Clean the door gasket.');
    expect(under(tree, "What's happening?").props.value).toBe('Leaks under the door');
  });

  it('CONTROL-FE8E8F3648FC every form built on the field hands it a caption and exactly one input, dropdown or text box, so no control is left without a name', () => {
    const files = [...walk(join(ROOT, 'components')), ...walk(join(ROOT, 'app'))]
      .filter((file) => readFileSync(file, 'utf8').includes("from '@/components/home/field'"))
      .map((file) => relative(ROOT, file).split('\\').join('/'));
    // The four Home screens the field was written for all still use it.
    expect(files).toEqual(expect.arrayContaining([
      'components/home/diagnose-client.tsx', 'components/home/pros-client.tsx',
      'components/home/service-client.tsx', 'components/home/warranties-client.tsx',
    ]));

    const uses = files.flatMap((file) => {
      const source = readFileSync(join(ROOT, file), 'utf8');
      return [...source.matchAll(/<Field\b([^>]*)>([\s\S]*?)<\/Field>/g)].map((match) => ({
        where: `${file}:${source.slice(0, match.index).split('\n').length}`,
        file, open: match[1], body: match[2],
      }));
    });
    // The pattern saw every use: one per `<Field` in those files, and at least one per file.
    const openings = files.map((file) => (readFileSync(join(ROOT, file), 'utf8').match(/<Field\b/g) ?? []).length);
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.length).toBe(openings.reduce((sum, count) => sum + count, 0));
    expect(new Set(uses.map((use) => use.file))).toEqual(new Set(files));

    // A label names only the FIRST control it wraps, and a button or link
    // inside one is activated by a click on the caption. So: a caption, one
    // input/dropdown/text box, and nothing else that can be pressed.
    const controls = (body: string) => body.match(/<(?:Input|Select|Textarea|input|select|textarea)\b/g) ?? [];
    const odd = uses.filter((use) => !/\blabel=/.test(use.open)
      || controls(use.body).length !== 1
      || /<(?:Button|button|a|Link|label|Field)\b/.test(use.body));
    expect(odd.map((use) => use.where)).toEqual([]);
  });
});
