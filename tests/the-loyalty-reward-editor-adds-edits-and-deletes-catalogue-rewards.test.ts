// app/(app)/admin/marketing/loyalty/reward-editor.tsx — the reward catalogue on
// the super-admin loyalty page. `AddReward` opens a blank form, `RewardRow`
// shows one reward with Edit and Delete, and both share `RewardForm`.
//
// The REAL component and the REAL server actions (./actions.ts), against an
// InMemorySupabase. Only module boundaries are replaced: the admin gate's
// session, the service client, next/cache, the locale provider and
// useConfirm. The fields are uncontrolled, so "typing" is modelled as the
// browser does it: the FormData the form's `action` receives is built from the
// rendered fields, with an edit applied only to an element the test LOCATED.
//
// The list is a server render that `revalidatePath` refreshes, so the screen
// here is re-read from the table with the page's own filter and order
// (page.tsx: deleted_at is null, ordered by sort).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { REFUSAL_DIGEST_PREFIX } from '@/lib/actions/refusal';
import { createInMemorySupabase, withFaults, type FaultCall, type InMemorySupabase } from './helpers/in-memory-supabase';
import { byName, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
// Transitions the component started, each settled to its outcome, and a gate
// the admin check waits on so a save can be observed while it is in flight.
const tx = vi.hoisted(() => ({
  running: [] as Promise<{ error: unknown }>[],
  pending: 0,
  gate: Promise.resolve() as Promise<void>,
  revalidated: [] as string[],
}));

vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return {
    ...react,
    // isPending is true from the moment an action starts until it settles, and
    // a rejected action is kept (React hands it to the error boundary).
    useTransition: () => [tx.pending > 0, (run: () => unknown) => {
      tx.pending += 1;
      tx.running.push(Promise.resolve().then(run).then(() => ({ error: null }), (error: unknown) => ({ error }))
        .finally(() => { tx.pending -= 1; }));
    }],
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/confirm', async () => {
  const asked: unknown[] = [];
  return { asked, useConfirm: () => async (request: unknown) => { asked.push(request); return h.confirmAnswer; } };
});
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => h.db, createServer: async () => h.db }));
vi.mock('@/lib/supabase/auth', () => ({
  getUser: async () => { await tx.gate; return { id: 'admin-1', email: 'root@example.com' }; },
  isSuperAdmin: async () => true,
}));
vi.mock('@/lib/auth/super-admin-assurance', () => ({
  superAdminAssurance: async () => ({ ok: true }),
  decideSuperAdminAssurance: () => ({ ok: true }),
  SUPER_ADMIN_STEP_UP_PATH: '/auth/step-up?next=%2Fadmin',
}));
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => { tx.revalidated.push(path); } }));

const { RewardRow, AddReward } = await import('@/app/(app)/admin/marketing/loyalty/reward-editor');
type Reward = Parameters<typeof RewardRow>[0]['reward'];
const confirmMock = await import('@/components/ui/confirm') as unknown as { asked: Record<string, unknown>[] };

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const L = (key: string) => t(`adminMarketingLoyaltyRewardEditor.${key}`);

let db: InMemorySupabase;
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;

const MUG: Reward = {
  id: 'reward-mug', name: 'Bubaly mug', description: 'A sturdy mug', cost_points: 1500, kind: 'swag',
  value_cents: 1200, image_url: 'https://cdn.example.com/mug.png', stock: 7, is_active: true, sort: 20,
};
const CREDIT: Reward = {
  id: 'reward-credit', name: 'Five dollars off', description: null, cost_points: 500, kind: 'credit',
  value_cents: null, image_url: null, stock: null, is_active: false, sort: 10,
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.confirmAnswer = true; h.timeZone = 'UTC';
  tx.running = []; tx.pending = 0; tx.gate = Promise.resolve(); tx.revalidated = [];
  confirmMock.asked.length = 0;
  db.seed('loyalty_rewards', []);
  db.seed('marketing_audit_logs', []);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

const rewards = () => db.table('loyalty_rewards');
const live = () => rewards().filter((row) => row.deleted_at == null)
  .sort((a, b) => Number(a.sort) - Number(b.sort)) as unknown as Reward[];
const audits = () => db.table('marketing_audit_logs').map((row) => `${row.action} ${row.resource} ${row.resource_id}`);

/** The rewards card of the page: one row per live reward, then Add reward. */
function Catalogue() {
  return createElement('section', null,
    createElement('div', null, live().map((reward) => createElement(RewardRow, { key: reward.id, reward }))),
    createElement(AddReward));
}
const screen = () => render(h.hooks, createElement(Catalogue));

/** What every started action came to, once they have all settled. */
async function settled(): Promise<{ error: unknown }[]> {
  await settle();
  const outcomes = await Promise.all(tx.running.splice(0));
  await settle();
  return outcomes;
}
async function click(node: Node): Promise<{ error: unknown }[]> {
  await (node.props.onClick as (event: unknown) => unknown)({ preventDefault() {}, stopPropagation() {} });
  return settled();
}

const forms = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'form');
function openForm(tree: ReactNode): Node {
  const all = forms(tree);
  expect(all).toHaveLength(1);
  return all[0];
}
const controls = (formNode: Node) => nodes(formNode.props.children as ReactNode)
  .filter((node) => node.type === 'input' || node.type === 'select');

/** The control inside the <label> whose visible caption is `caption`. */
function field(formNode: Node, caption: string): Node {
  const labels = nodes(formNode.props.children as ReactNode).filter((node) => {
    if (node.type !== 'label') return false;
    const span = nodes(node.props.children as ReactNode).find((child) => child.type === 'span');
    return (span ? text(span) : text(node)).trim() === caption;
  });
  expect(labels, `one label reading "${caption}"`).toHaveLength(1);
  const inside = controls(labels[0]);
  expect(inside, `"${caption}" labels one control`).toHaveLength(1);
  return inside[0];
}

type Edits = Map<Node, string | boolean>;

/** `new FormData(form)` as the browser builds it, after the user's edits. */
function formData(formNode: Node, edits: Edits): FormData {
  const fields = controls(formNode);
  for (const edited of edits.keys()) expect(fields, 'an edited element is a field of this form').toContain(edited);
  const data = new FormData();
  for (const control of fields) {
    const name = control.props.name;
    if (typeof name !== 'string' || control.props.disabled) continue;
    if (control.props.type === 'checkbox') {
      const checked = edits.has(control) ? edits.get(control) : control.props.defaultChecked;
      if (checked) data.append(name, 'on');
      continue;
    }
    const value = edits.has(control) ? edits.get(control) : control.props.value ?? control.props.defaultValue ?? '';
    data.append(name, String(value));
  }
  return data;
}

/** Edit located fields, press the form's submit button, and wait for the save. */
async function save(formNode: Node, edits: Edits = new Map()): Promise<{ error: unknown }[]> {
  (formNode.props.action as (data: FormData) => unknown)(formData(formNode, edits));
  return settled();
}

async function addForm(): Promise<Node> {
  await click(byName(screen(), L('addReward'), 'button'));
  return openForm(screen());
}
async function editForm(name: string): Promise<Node> {
  const row = rowOf(screen(), name);
  await click(byName(row, L('edit'), 'button'));
  return openForm(screen());
}
/** The row <div> that shows a reward's name. */
function rowOf(tree: ReactNode, name: string): Node {
  // The innermost <div> holding both the name and the row's buttons.
  const holding = nodes(tree).filter((node) => node.type === 'div'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'p' && text(child) === name)
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'button'));
  const row = holding[holding.length - 1];
  if (!row) throw new Error(`no row for ${name}`);
  return row;
}
const saved = (name: string) => {
  const row = rewards().find((reward) => reward.name === name);
  if (!row) throw new Error(`no saved reward named ${name}`);
  return row;
};

describe('adding a reward', () => {
  it('the Add reward button opens a blank reward form in its place', async () => {
    db.seed('loyalty_rewards', [MUG]);
    const before = screen();
    expect(forms(before)).toHaveLength(0);

    await click(byName(before, L('addReward'), 'button'));

    const opened = screen();
    const formNode = openForm(opened);
    // The button is replaced by the form; the list above it is untouched.
    expect(nodes(opened).filter((node) => node.type === 'button' && text(node).trim() === L('addReward'))).toHaveLength(0);
    expect(has(opened, 'Bubaly mug')).toBe(true);
    // A new reward: no id travels with it, and every field starts at its default.
    expect(controls(formNode).map((control) => control.props.name)).toEqual(
      ['name', 'description', 'cost_points', 'kind', 'value_cents', 'stock', 'image_url', 'sort', 'is_active']);
    expect(field(formNode, L('rewardName')).props.defaultValue).toBe('');
    expect(field(formNode, L('kind')).props.defaultValue).toBe('credit');
    expect(field(formNode, L('active')).props.defaultChecked).toBe(true);
  });

  it('the reward form saves a new reward through saveRewardAction, closes, and the list shows it', async () => {
    const formNode = await addForm();
    const outcomes = await save(formNode, new Map([[field(formNode, L('rewardName')), 'Tote bag']]));

    expect(outcomes).toEqual([{ error: null }]);
    expect(rewards()).toHaveLength(1);
    expect(saved('Tote bag')).toMatchObject({
      name: 'Tote bag', description: null, cost_points: 0, kind: 'credit', value_cents: null,
      image_url: null, stock: null, is_active: true, sort: 0, created_by: 'admin-1',
    });
    expect(audits()).toEqual([`create loyalty_reward ${saved('Tote bag').id}`]);
    expect(tx.revalidated).toEqual(['/admin/marketing/loyalty']);
    const after = screen();
    expect(forms(after)).toHaveLength(0);
    expect(text(rowOf(after, 'Tote bag'))).toContain('Tote bag');
    expect(byName(after, L('addReward'), 'button')).toBeTruthy();
  });

  it('a reward name of only spaces is refused in the form, which stays open and says a name is required', async () => {
    const formNode = await addForm();
    const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map(text);
    expect(alerts(formNode)).toEqual([]);

    // `required` lets spaces through, and the action saves nothing for a blank name.
    await save(formNode, new Map([[field(formNode, L('rewardName')), '   ']]));

    expect(rewards()).toHaveLength(0);
    const still = openForm(screen());
    expect(alerts(still)).toEqual([t('actions.nameIsRequired')]);
    expect(byName(still, L('saveReward'), 'button').props.disabled).toBe(false);

    // A real name then saves, and the form closes.
    expect(await save(still, new Map([[field(still, L('rewardName')), 'Tote bag']]))).toEqual([{ error: null }]);
    expect(rewards().map((row) => row.name)).toEqual(['Tote bag']);
    const after = screen();
    expect(forms(after)).toHaveLength(0);
    expect(alerts(after)).toEqual([]);
  });

  it('the Reward name field is required and its text becomes the reward\'s name', async () => {
    const formNode = await addForm();
    const name = field(formNode, L('rewardName'));
    expect(name.props).toMatchObject({ name: 'name', required: true, placeholder: L('eG10AccountCredit') });

    await save(formNode, new Map([[name, '  Movie night voucher  ']]));

    expect(rewards().map((row) => row.name)).toEqual(['Movie night voucher']);
    expect(text(nodes(rowOf(screen(), 'Movie night voucher')).find((node) => node.type === 'p'))).toBe('Movie night voucher');
  });

  it('the Description field is saved and shown under the reward\'s name', async () => {
    const formNode = await addForm();
    const description = field(formNode, L('description'));
    expect(description.props).toMatchObject({ name: 'description', defaultValue: '' });
    expect(description.props.required).toBeUndefined();

    await save(formNode, new Map([[field(formNode, L('rewardName')), 'Tote bag'], [description, 'Canvas, with the logo']]));

    expect(saved('Tote bag').description).toBe('Canvas, with the logo');
    expect(text(rowOf(screen(), 'Tote bag'))).toContain('Canvas, with the logo');
  });

  it('the Cost (points) field is a required whole number from zero up, saved and shown on the row\'s badge', async () => {
    const formNode = await addForm();
    const cost = field(formNode, L('costPoints'));
    expect(cost.props).toMatchObject({ name: 'cost_points', type: 'number', min: '0', required: true, defaultValue: 0 });

    await save(formNode, new Map([[field(formNode, L('rewardName')), 'Tote bag'], [cost, '2750']]));

    expect(saved('Tote bag').cost_points).toBe(2750);
    expect(text(rowOf(screen(), 'Tote bag'))).toContain('2,750');
  });

  it('the Kind select offers every reward kind and saves the one picked, which the row names', async () => {
    const formNode = await addForm();
    const kind = field(formNode, L('kind'));
    expect(kind.type).toBe('select');
    expect(kind.props.name).toBe('kind');
    const options = nodes(kind.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((option) => [option.props.value, text(option)])).toEqual([
      ['credit', 'Account credit'], ['free_month', 'Free month'], ['discount', 'Discount'],
      ['swag', 'Swag'], ['donation', 'Donation'], ['custom', 'Custom'],
    ]);

    await save(formNode, new Map([[field(formNode, L('rewardName')), 'Tree planted'], [kind, 'donation']]));

    expect(saved('Tree planted').kind).toBe('donation');
    expect(text(rowOf(screen(), 'Tree planted'))).toContain('Donation');
  });

  it('the Value (cents) field is optional, saved as a number, and shown again when the reward is edited', async () => {
    const formNode = await addForm();
    const value = field(formNode, L('valueCentsOptional'));
    expect(value.props).toMatchObject({ name: 'value_cents', type: 'number', min: '0', defaultValue: '', placeholder: L('eG100010') });
    expect(value.props.required).toBeUndefined();

    await save(formNode, new Map([[field(formNode, L('rewardName')), 'Tote bag'], [value, '1850']]));

    expect(saved('Tote bag').value_cents).toBe(1850);
    expect(field(await editForm('Tote bag'), L('valueCentsOptional')).props.defaultValue).toBe(1850);
  });

  it('the Stock field saves a count the row shows, and left blank means unlimited', async () => {
    const first = await addForm();
    const stock = field(first, L('stockBlankUnlimited'));
    expect(stock.props).toMatchObject({ name: 'stock', type: 'number', min: '0', defaultValue: '' });

    await save(first, new Map([[field(first, L('rewardName')), 'Tote bag'], [stock, '42']]));
    expect(saved('Tote bag').stock).toBe(42);
    expect(text(rowOf(screen(), 'Tote bag'))).toContain('42 in stock');

    const second = await addForm();
    await save(second, new Map([[field(second, L('rewardName')), 'Free month']]));
    expect(saved('Free month').stock).toBeNull();
    expect(text(rowOf(screen(), 'Free month'))).toContain('unlimited');
    expect(text(rowOf(screen(), 'Free month'))).not.toContain('in stock');
  });

  it('the Image URL field is optional, saved, and shown again when the reward is edited', async () => {
    const formNode = await addForm();
    const image = field(formNode, L('imageUrlOptional'));
    expect(image.props).toMatchObject({ name: 'image_url', defaultValue: '' });
    expect(image.props.required).toBeUndefined();

    await save(formNode, new Map([[field(formNode, L('rewardName')), 'Tote bag'], [image, 'https://cdn.example.com/tote.jpg']]));

    expect(saved('Tote bag').image_url).toBe('https://cdn.example.com/tote.jpg');
    expect(field(await editForm('Tote bag'), L('imageUrlOptional')).props.defaultValue).toBe('https://cdn.example.com/tote.jpg');
  });

  it('the Sort order field is saved and places the reward in the list', async () => {
    db.seed('loyalty_rewards', [MUG, CREDIT]);
    const formNode = await addForm();
    const sort = field(formNode, L('sortOrder'));
    expect(sort.props).toMatchObject({ name: 'sort', type: 'number', defaultValue: 0 });

    await save(formNode, new Map([[field(formNode, L('rewardName')), 'Tote bag'], [sort, '15']]));

    expect(saved('Tote bag').sort).toBe(15);
    // Between the credit (10) and the mug (20), not first as the default 0 would put it.
    const names = nodes(screen()).filter((node) => node.type === 'p' && node.props.className === 'font-semibold').map(text);
    expect(names).toEqual(['Five dollars off', 'Tote bag', 'Bubaly mug']);
  });

  it('the Active checkbox starts ticked, and unticking it saves the reward as inactive with an Inactive badge', async () => {
    const first = await addForm();
    const active = field(first, L('active'));
    expect(active.props).toMatchObject({ name: 'is_active', type: 'checkbox', defaultChecked: true });

    await save(first, new Map<Node, string | boolean>([[field(first, L('rewardName')), 'Hidden perk'], [active, false]]));
    expect(saved('Hidden perk').is_active).toBe(false);
    expect(text(rowOf(screen(), 'Hidden perk'))).toContain(L('inactive'));

    // Left ticked, the reward is live and carries no badge.
    const second = await addForm();
    await save(second, new Map([[field(second, L('rewardName')), 'Open perk']]));
    expect(saved('Open perk').is_active).toBe(true);
    expect(text(rowOf(screen(), 'Open perk'))).not.toContain(L('inactive'));
  });
});

describe('the form\'s two buttons', () => {
  const buttons = (formNode: Node) => nodes(formNode.props.children as ReactNode).filter((node) => node.type === 'button');

  it('the Save reward button is the form\'s submit, and is disabled with a spinner while the save is in flight', async () => {
    const formNode = await addForm();
    const saveButton = byName(formNode, L('saveReward'), 'button');
    // The only button of the form that submits it (no type is type="submit").
    expect(buttons(formNode).filter((button) => (button.props.type ?? 'submit') === 'submit')).toEqual([saveButton]);
    expect(saveButton.props.disabled).toBe(false);
    expect(nodes(saveButton).some((node) => String(node.props.className).includes('animate-spin'))).toBe(false);

    let release = () => {};
    tx.gate = new Promise<void>((resolve) => { release = resolve; });
    (formNode.props.action as (data: FormData) => unknown)(formData(formNode, new Map([[field(formNode, L('rewardName')), 'Tote bag']])));
    await settle();

    const busy = byName(openForm(screen()), L('saveReward'), 'button');
    expect(busy.props.disabled).toBe(true);
    expect(nodes(busy).some((node) => String(node.props.className).includes('animate-spin'))).toBe(true);
    expect(rewards()).toHaveLength(0);

    release();
    expect(await settled()).toEqual([{ error: null }]);
    expect(rewards().map((row) => row.name)).toEqual(['Tote bag']);
    expect(forms(screen())).toHaveLength(0);
  });

  it('a save the database refuses is thrown to the error page with its reason, and the form stays open', async () => {
    const formNode = await addForm();
    faultOn = (table, calls) => (table === 'loyalty_rewards' && calls.some((call) => call.method === 'insert')
      ? { code: '23514', message: 'violates check constraint' } : null);

    const outcomes = await save(formNode, new Map([[field(formNode, L('rewardName')), 'Tote bag']]));

    expect(outcomes).toHaveLength(1);
    expect((outcomes[0].error as { digest?: string }).digest).toBe(`${REFUSAL_DIGEST_PREFIX}invalid`);
    expect(rewards()).toHaveLength(0);
    expect(tx.revalidated).toEqual([]);
    // Not closed as if it had saved, and usable again.
    const still = openForm(screen());
    expect(byName(still, L('saveReward'), 'button').props.disabled).toBe(false);
  });

  it('the Cancel button closes the new-reward form without saving anything', async () => {
    const formNode = await addForm();
    const cancel = byName(formNode, L('cancel'), 'button');
    expect(cancel.props.type).toBe('button');

    expect(await click(cancel)).toEqual([]);

    const after = screen();
    expect(forms(after)).toHaveLength(0);
    expect(byName(after, L('addReward'), 'button')).toBeTruthy();
    expect(rewards()).toHaveLength(0);
    expect(db.table('marketing_audit_logs')).toHaveLength(0);
  });

  it('the Cancel button on an edit returns to the row with the reward unchanged', async () => {
    db.seed('loyalty_rewards', [MUG]);
    const formNode = await editForm('Bubaly mug');

    await click(byName(formNode, L('cancel'), 'button'));

    const after = screen();
    expect(forms(after)).toHaveLength(0);
    expect(text(rowOf(after, 'Bubaly mug'))).toContain('1,500');
    expect(rewards()[0]).toMatchObject(MUG);
    expect(db.table('marketing_audit_logs')).toHaveLength(0);
  });
});

describe('a reward row', () => {
  it('shows the name, cost, description, kind and stock, and marks an inactive reward', () => {
    db.seed('loyalty_rewards', [MUG, CREDIT]);
    const tree = screen();
    const mug = text(rowOf(tree, 'Bubaly mug'));
    expect(mug).toContain('1,500');
    expect(mug).toContain('A sturdy mug');
    expect(mug).toContain('Swag');
    expect(mug).toContain('7 in stock');
    expect(mug).not.toContain(L('inactive'));
    const credit = text(rowOf(tree, 'Five dollars off'));
    expect(credit).toContain('500');
    expect(credit).toContain('Account credit');
    expect(credit).toContain('unlimited');
    expect(credit).toContain(L('inactive'));
  });

  it('the Edit button swaps that row, and only that row, for a form filled with the reward\'s values', async () => {
    db.seed('loyalty_rewards', [MUG, CREDIT]);

    await click(byName(rowOf(screen(), 'Bubaly mug'), L('edit'), 'button'));

    const tree = screen();
    const formNode = openForm(tree);
    expect(field(formNode, L('rewardName')).props.defaultValue).toBe('Bubaly mug');
    expect(field(formNode, L('description')).props.defaultValue).toBe('A sturdy mug');
    expect(field(formNode, L('costPoints')).props.defaultValue).toBe(1500);
    expect(field(formNode, L('kind')).props.defaultValue).toBe('swag');
    expect(field(formNode, L('valueCentsOptional')).props.defaultValue).toBe(1200);
    expect(field(formNode, L('stockBlankUnlimited')).props.defaultValue).toBe(7);
    expect(field(formNode, L('imageUrlOptional')).props.defaultValue).toBe('https://cdn.example.com/mug.png');
    expect(field(formNode, L('sortOrder')).props.defaultValue).toBe(20);
    expect(field(formNode, L('active')).props.defaultChecked).toBe(true);
    // The other reward is still a row, with its own Edit.
    expect(byName(rowOf(tree, 'Five dollars off'), L('edit'), 'button')).toBeTruthy();
    expect(nodes(tree).filter((node) => node.type === 'p' && text(node) === 'Bubaly mug')).toHaveLength(0);
  });

  it('the edit form carries the reward\'s id in a hidden field, so saving changes that reward and adds none', async () => {
    db.seed('loyalty_rewards', [MUG, CREDIT]);
    const formNode = await editForm('Five dollars off');
    const hidden = controls(formNode).filter((control) => control.props.type === 'hidden');
    expect(hidden.map((control) => [control.props.name, control.props.value])).toEqual([['id', 'reward-credit']]);

    const outcomes = await save(formNode, new Map<Node, string | boolean>([
      [field(formNode, L('rewardName')), 'Ten dollars off'],
      [field(formNode, L('costPoints')), '900'],
      [field(formNode, L('active')), true],
    ]));

    expect(outcomes).toEqual([{ error: null }]);
    expect(rewards()).toHaveLength(2);
    expect(rewards().find((row) => row.id === 'reward-credit')).toMatchObject({ name: 'Ten dollars off', cost_points: 900, is_active: true, kind: 'credit', sort: 10 });
    expect(rewards().find((row) => row.id === 'reward-mug')).toMatchObject(MUG);
    expect(audits()).toEqual(['update loyalty_reward reward-credit']);
    // Back to a row, showing what was saved.
    const after = screen();
    expect(forms(after)).toHaveLength(0);
    const row = text(rowOf(after, 'Ten dollars off'));
    expect(row).toContain('900');
    expect(row).not.toContain(L('inactive'));
    expect(has(after, 'Five dollars off')).toBe(false);
  });

  it('an edit of a reward that is gone is thrown to the error page as not saved, and the form stays open', async () => {
    db.seed('loyalty_rewards', [MUG]);
    const formNode = await editForm('Bubaly mug');
    db.replace('loyalty_rewards', []);

    const outcomes = await save(formNode, new Map([[field(formNode, L('rewardName')), 'Bubaly cup']]));

    expect((outcomes[0].error as { digest?: string }).digest).toBe(`${REFUSAL_DIGEST_PREFIX}notSaved`);
    expect(rewards()).toHaveLength(0);
    expect(tx.revalidated).toEqual([]);
  });

  it('the Delete button is named Delete, removes that reward from the catalogue, and the list drops it', async () => {
    db.seed('loyalty_rewards', [MUG, CREDIT]);
    const remove = byName(rowOf(screen(), 'Bubaly mug'), t('a11y.delete'), 'button');
    expect(remove.props.disabled).toBe(false);

    const outcomes = await click(remove);

    expect(outcomes).toEqual([{ error: null }]);
    // A soft delete: the row is kept for the ledger, stamped and switched off.
    const mug = rewards().find((row) => row.id === 'reward-mug');
    expect(mug?.deleted_at).toEqual(expect.any(String));
    expect(mug?.is_active).toBe(false);
    expect(rewards().find((row) => row.id === 'reward-credit')).toMatchObject(CREDIT);
    expect(audits()).toEqual(['delete loyalty_reward reward-mug']);
    expect(tx.revalidated).toEqual(['/admin/marketing/loyalty']);
    const after = screen();
    expect(has(after, 'Bubaly mug')).toBe(false);
    expect(has(after, 'Five dollars off')).toBe(true);
  });

  it('the Delete button asks first, naming the reward, and a declined question deletes nothing', async () => {
    db.seed('loyalty_rewards', [MUG, CREDIT]);
    h.confirmAnswer = false;

    const outcomes = await click(byName(rowOf(screen(), 'Bubaly mug'), t('a11y.delete'), 'button'));

    expect(confirmMock.asked).toEqual([{
      title: 'Delete “Bubaly mug”?', body: t('confirm.cannotBeUndone'), confirmLabel: t('a11y.delete'),
    }]);
    // No action ran: nothing deleted, nothing audited, and the row is still there.
    expect(outcomes).toEqual([]);
    expect(rewards().find((row) => row.id === 'reward-mug')).toMatchObject(MUG);
    expect(rewards().find((row) => row.id === 'reward-mug')?.deleted_at).toBeUndefined();
    expect(db.table('marketing_audit_logs')).toHaveLength(0);
    const after = screen();
    expect(byName(rowOf(after, 'Bubaly mug'), t('a11y.delete'), 'button').props.disabled).toBe(false);

    // Asked again on the next press, and a yes deletes.
    h.confirmAnswer = true;
    expect(await click(byName(rowOf(after, 'Bubaly mug'), t('a11y.delete'), 'button'))).toEqual([{ error: null }]);
    expect(confirmMock.asked).toHaveLength(2);
    expect(has(screen(), 'Bubaly mug')).toBe(false);
  });

  it('the Delete button is disabled and shows a spinner while the delete is in flight', async () => {
    db.seed('loyalty_rewards', [MUG]);
    let release = () => {};
    tx.gate = new Promise<void>((resolve) => { release = resolve; });
    const remove = byName(rowOf(screen(), 'Bubaly mug'), t('a11y.delete'), 'button');
    expect(nodes(remove).some((node) => String(node.props.className).includes('animate-spin'))).toBe(false);

    void (remove.props.onClick as () => unknown)();
    await settle();

    const busy = byName(rowOf(screen(), 'Bubaly mug'), t('a11y.delete'), 'button');
    expect(busy.props.disabled).toBe(true);
    expect(nodes(busy).some((node) => String(node.props.className).includes('animate-spin'))).toBe(true);
    expect(rewards()[0].deleted_at).toBeUndefined();

    release();
    expect(await settled()).toEqual([{ error: null }]);
    expect(has(screen(), 'Bubaly mug')).toBe(false);
  });

  it('a delete the database refuses is thrown to the error page, and the reward stays listed and deletable', async () => {
    db.seed('loyalty_rewards', [MUG]);
    faultOn = (table, calls) => (table === 'loyalty_rewards' && calls.some((call) => call.method === 'update')
      ? { code: '42501', message: 'permission denied' } : null);

    const outcomes = await click(byName(rowOf(screen(), 'Bubaly mug'), t('a11y.delete'), 'button'));

    expect(outcomes).toHaveLength(1);
    expect((outcomes[0].error as { digest?: string }).digest).toBe(`${REFUSAL_DIGEST_PREFIX}notAllowed`);
    expect(rewards()[0]).toMatchObject(MUG);
    expect(rewards()[0].deleted_at).toBeUndefined();
    expect(byName(rowOf(screen(), 'Bubaly mug'), t('a11y.delete'), 'button').props.disabled).toBe(false);
  });
});
