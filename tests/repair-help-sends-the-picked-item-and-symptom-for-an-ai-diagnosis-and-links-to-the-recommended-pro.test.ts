// components/home/diagnose-client.tsx — the Home "Repair Help" page
// (app/(app)/dashboard/home/diagnose/page.tsx). The member picks one of the
// household's items or a category, describes the symptom, and asks for an AI
// triage at POST /api/ai/home/diagnose. The answer shows with the recommended
// trade and a link to the Find a pro page filtered to that trade.
//
// The real DiagnoseClient, rendered with tests/helpers/module-harness.tsx; the
// only boundary mocked is the network (`fetch`).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { DiagnoseClient } = await import('@/components/home/diagnose-client');

type Asset = Parameters<typeof DiagnoseClient>[0]['assets'][number];

function asset(over: Partial<Asset>): Asset {
  return {
    id: 'asset-x', family_id: h.app.familyId, name: 'Item', category: null, brand: null, model: null,
    serial_number: null, location: null, purchase_date: null, purchase_price: null, install_date: null,
    warranty_expires: null, notes: null, photo_url: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
    ...over,
  } as Asset;
}

const DISHWASHER = asset({ id: 'asset-dw', name: 'Kitchen dishwasher', category: 'dishwasher', brand: 'Bosch', model: 'SHX78' });
const FURNACE = asset({ id: 'asset-fu', name: 'Basement furnace', category: 'hvac', brand: 'Carrier', model: '59TP6' });
// Asset categories are free text (components/modules/home-module.tsx: a plain Input).
const TYPED = asset({ id: 'asset-ty', name: 'Old dishwasher', category: 'Dishwasher', brand: 'Miele', model: 'G7' });
const SUMP = asset({ id: 'asset-sp', name: 'Sump', category: 'Sump pump', brand: null, model: null });

const fetchMock = vi.fn<(url: string, init: { method: string; body: string }) => Promise<unknown>>();

function reply(status: number, body: unknown) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });
}

let assets: Asset[] = [];
const view = () => render(h.hooks, createElement(DiagnoseClient, { assets }));

/** The control a home Field label wraps, found by the label's own text. */
function labelled(tree: ReactNode, label: string, type: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'span' && text(child) === label));
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const controls = nodes(wrapper.props.children as ReactNode).filter((node) => node.type === type);
  expect(controls).toHaveLength(1);
  return controls[0];
}

const itemSelect = (tree: ReactNode) => labelled(tree, 'Which item?', 'select');
const categorySelect = (tree: ReactNode) => labelled(tree, 'Category (if not listed)', 'select');
const symptomBox = (tree: ReactNode) => labelled(tree, "What's happening?", 'textarea');
const diagnose = (tree: ReactNode) => byName(tree, 'Diagnose', 'button');
const sent = (call = 0) => JSON.parse(fetchMock.mock.calls[call][1].body) as Record<string, unknown>;
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => n.props.value);
/** The option a controlled select shows for its value (the first when none matches, as the browser does). */
function shownOption(select: Node): string {
  const options = nodes(select.props.children as ReactNode).filter((n) => n.type === 'option');
  return text(options.find((o) => o.props.value === select.props.value) ?? options[0]);
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  assets = [DISHWASHER, FURNACE];
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('Repair Help', () => {
  it('CONTROL-FF75432AD258 the Which item picker lists the household items, fills the category from the picked item, and sends that item', async () => {
    let tree = view();
    const picker = itemSelect(tree);
    expect(optionValues(picker)).toEqual(['', 'asset-dw', 'asset-fu']);
    expect(text(picker)).toContain('Kitchen dishwasher');
    expect(text(picker)).toContain('Basement furnace');
    expect(picker.props.value).toBe('');

    change(picker, 'asset-fu');
    tree = view();
    expect(itemSelect(tree).props.value).toBe('asset-fu');
    // The category follows the picked item, and the screen shows it.
    expect(categorySelect(tree).props.value).toBe('hvac');
    expect(shownOption(categorySelect(tree))).toBe('HVAC');

    change(symptomBox(tree), 'Blows cold air only');
    tree = view();
    fetchMock.mockReturnValueOnce(reply(200, { text: 'Check the filter.', recommendedTrade: 'hvac', recommendedTradeLabel: 'HVAC' }));
    await click(diagnose(tree));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/home/diagnose');
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    expect(sent()).toEqual({
      assetId: 'asset-fu', assetName: 'Basement furnace', category: 'hvac', brand: 'Carrier', model: '59TP6', symptom: 'Blows cold air only',
    });

    // Back to "pick or describe": the item and its category are cleared.
    tree = view();
    change(itemSelect(tree), '');
    tree = view();
    expect(itemSelect(tree).props.value).toBe('');
    expect(categorySelect(tree).props.value).toBe('');
  });

  it('CONTROL-D74708D1CDFD the Category picker sets the category sent when no item is picked', async () => {
    let tree = view();
    const category = categorySelect(tree);
    expect(optionValues(category)).toEqual(['', 'hvac', 'water_heater', 'refrigerator', 'dishwasher', 'washer', 'dryer', 'oven', 'roof', 'garbage_disposal', 'other']);
    expect(category.props.value).toBe('');

    change(category, 'water_heater');
    change(symptomBox(view()), 'No hot water upstairs');
    tree = view();
    expect(categorySelect(tree).props.value).toBe('water_heater');
    expect(shownOption(categorySelect(tree))).toBe('Water Heater');

    fetchMock.mockReturnValueOnce(reply(200, { text: 'Relight the pilot.', recommendedTrade: 'plumbing', recommendedTradeLabel: 'Plumbing' }));
    await click(diagnose(tree));
    expect(sent()).toEqual({ assetId: null, assetName: '', category: 'water_heater', brand: '', model: '', symptom: 'No hot water upstairs' });
  });

  it('CONTROL-7D4506D99287 the What is happening box holds the symptom, and Diagnose stays off while it is blank', async () => {
    let tree = view();
    const box = symptomBox(tree);
    expect(box.props.value).toBe('');
    expect(String(box.props.placeholder)).toContain("dishwasher won't drain");
    expect(diagnose(tree).props.disabled).toBe(true);

    change(box, '   ');
    tree = view();
    expect(diagnose(tree).props.disabled).toBe(true);

    change(symptomBox(tree), 'Grinding noise on spin');
    tree = view();
    expect(symptomBox(tree).props.value).toBe('Grinding noise on spin');
    expect(diagnose(tree).props.disabled).toBe(false);

    fetchMock.mockReturnValueOnce(reply(200, { text: 'Check the drum bearing.', recommendedTrade: 'appliance', recommendedTradeLabel: 'Appliance Repair' }));
    await click(diagnose(tree));
    expect(sent().symptom).toBe('Grinding noise on spin');
  });

  it('CONTROL-76FAC6D29387 the Diagnose button is busy while asking, then shows the answer; a refusal or a network failure shows its message', async () => {
    let tree = view();
    change(itemSelect(tree), 'asset-dw');
    change(symptomBox(view()), 'Standing water after every cycle');
    tree = view();
    const button = diagnose(tree);
    expect(button.type).toBe('button');
    expect(text(button)).toContain('Diagnose');

    let answer!: (value: unknown) => void;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const running = (button.props.onClick as () => Promise<void>)();
    tree = view();
    expect(diagnose(tree).props.disabled).toBe(true);
    expect(diagnose(tree).props['data-loading']).toBe(true);
    answer({ ok: true, status: 200, json: async () => ({ text: 'Clean the drain filter.', recommendedTrade: 'appliance', recommendedTradeLabel: 'Appliance Repair' }) });
    await running;
    await settle();
    tree = view();
    expect(diagnose(tree).props.disabled).toBe(false);
    expect(text(tree)).toContain('Clean the drain filter.');
    expect(text(tree)).toContain('Recommended pro:');
    expect(text(tree)).toContain('Appliance Repair');
    expect(sent()).toMatchObject({ assetId: 'asset-dw', assetName: 'Kitchen dishwasher', category: 'dishwasher', brand: 'Bosch', model: 'SHX78' });

    // The route's own refusal is shown, and the old answer is gone.
    fetchMock.mockReturnValueOnce(reply(429, { error: 'Too many diagnosis requests. Please wait.' }));
    await click(diagnose(tree));
    tree = view();
    expect(text(tree)).toContain('Too many diagnosis requests. Please wait.');
    expect(text(tree)).not.toContain('Clean the drain filter.');

    // A refusal without a message falls back to the translated one.
    fetchMock.mockReturnValueOnce(reply(500, {}));
    await click(diagnose(tree));
    tree = view();
    expect(text(tree)).toContain('Diagnosis failed.');

    fetchMock.mockReturnValueOnce(Promise.reject(new TypeError('Failed to fetch')));
    await click(diagnose(tree));
    tree = view();
    expect(text(tree)).toContain('Network error.');
    expect(text(tree)).not.toContain('Diagnosis failed.');
    expect(diagnose(tree).props.disabled).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('CONTROL-183C7EE97B77 the Find a pro link opens the pros page filtered to the recommended trade', async () => {
    let tree = view();
    expect(nodes(tree).filter((n) => n.type === 'a')).toHaveLength(0);
    change(symptomBox(tree), 'Shingles blown off');
    change(categorySelect(view()), 'roof');
    tree = view();
    fetchMock.mockReturnValueOnce(reply(200, { text: 'Tarp the area.', recommendedTrade: 'roofing', recommendedTradeLabel: 'Roofing' }));
    await click(diagnose(tree));
    tree = view();
    const links = nodes(tree).filter((n) => n.type === 'a');
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('/dashboard/home/pros?trade=roofing');
    expect(text(links[0]).replace(/\s+/g, ' ').trim()).toBe('Find a Roofing pro');
  });

  it('a picked item whose free-text category matches a listed one shows and sends that listed category', async () => {
    assets = [TYPED, SUMP];
    let tree = view();
    change(itemSelect(tree), 'asset-ty');
    tree = view();
    // "Dishwasher" typed on the item is the listed Dishwasher, not a hidden "—".
    expect(categorySelect(tree).props.value).toBe('dishwasher');
    expect(shownOption(categorySelect(tree))).toBe('Dishwasher');
    change(symptomBox(tree), 'Leaks from the door');
    tree = view();
    fetchMock.mockReturnValueOnce(reply(200, { text: 'Check the gasket.', recommendedTrade: 'appliance', recommendedTradeLabel: 'Appliance Repair' }));
    await click(diagnose(tree));
    expect(sent()).toMatchObject({ assetId: 'asset-ty', category: 'dishwasher' });
  });

  it('a picked item whose category is not listed shows that category in the picker rather than an empty dash', async () => {
    assets = [TYPED, SUMP];
    let tree = view();
    change(itemSelect(tree), 'asset-sp');
    tree = view();
    const category = categorySelect(tree);
    expect(category.props.value).toBe('sump_pump');
    expect(shownOption(category)).toBe('Sump pump');
    change(symptomBox(tree), 'Runs nonstop');
    tree = view();
    fetchMock.mockReturnValueOnce(reply(200, { text: 'Check the float.', recommendedTrade: 'plumbing', recommendedTradeLabel: 'Plumbing' }));
    await click(diagnose(tree));
    expect(sent()).toMatchObject({ assetId: 'asset-sp', category: 'sump_pump' });

    // Choosing a listed category afterwards drops the extra option.
    change(categorySelect(view()), 'other');
    tree = view();
    expect(optionValues(categorySelect(tree))).not.toContain('sump_pump');
    expect(shownOption(categorySelect(tree))).toBe('Other');
  });
});
