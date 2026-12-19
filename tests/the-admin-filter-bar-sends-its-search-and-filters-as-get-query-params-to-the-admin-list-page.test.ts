// components/admin/filter-bar.tsx — the filter row above every admin list
// (users, admins, audit, audit logs, AI activity, content, support, support
// tickets). It writes nothing: FilterForm is a plain GET form whose fields
// become the list page's query string, FilterSelect submits that form the
// moment an option is picked, and FilterSearchInput is the free-text field the
// browser submits on Enter (the form's only text field, so implicit submission
// applies). The admin pages themselves gate who reaches them; the bar takes no
// role.
//
// The real components, rendered with tests/helpers/module-harness.tsx, laid
// out the way app/(app)/admin/users/page.tsx mounts them.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));

const { FilterForm, FilterSelect, FilterSearchInput } = await import('@/components/admin/filter-bar');

const roleOptions = [
  { value: '', label: 'All roles' },
  { value: 'admin', label: 'Admin' },
  { value: 'parent', label: 'Parent' },
];
const statusOptions = [
  { value: '', label: 'All statuses' },
  { value: 'active', label: 'Active' },
  { value: 'no_account', label: 'No account' },
];

function bar(sp: { q?: string; role?: string; status?: string }, hidden: Record<string, string | undefined> = { tab: 'all' }) {
  const fields: ReactNode = [
    createElement(FilterSearchInput, { key: 'q', name: 'q', defaultValue: sp.q, placeholder: 'Search users by name, email or family' }),
    createElement(FilterSelect, { key: 'role', name: 'role', label: 'Role', defaultValue: sp.role ?? '', options: roleOptions }),
    createElement(FilterSelect, { key: 'status', name: 'status', label: 'Status', defaultValue: sp.status, options: statusOptions }),
  ];
  return render(h.hooks, formWith({ action: '/admin/users', hidden, children: fields }));
}

/** The form as a page mounts it: `<FilterForm action hidden>{fields}</FilterForm>`. */
const formWith = (props: { action: string; hidden?: Record<string, string | undefined>; children: ReactNode }) => createElement(FilterForm, props);

const theForm = (tree: ReactNode) => {
  const forms = nodes(tree).filter((node) => node.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
};
const field = (tree: ReactNode, type: string, name: string): Node => {
  const found = nodes(tree).filter((node) => node.type === type && node.props.name === name);
  expect(found).toHaveLength(1);
  return found[0];
};

/**
 * The URL a browser navigates to when this GET form submits: every named,
 * enabled field in document order, each with its current value. `typed` sets
 * the current value of a field that MUST exist — a name the form does not
 * carry throws, so a value can only reach the URL through a real field.
 */
function navigation(formNode: Node, typed: Record<string, string> = {}): string {
  expect(formNode.props.method).toBe('GET');
  const named = nodes(formNode.props.children as ReactNode)
    .filter((node) => typeof node.props.name === 'string' && !node.props.disabled);
  for (const name of Object.keys(typed)) {
    if (!named.some((node) => node.props.name === name)) throw new Error(`no field named ${name}`);
  }
  const params = new URLSearchParams();
  for (const node of named) {
    const name = node.props.name as string;
    const value = name in typed ? typed[name] : (node.props.value ?? node.props.defaultValue ?? '');
    params.append(name, String(value));
  }
  return `${formNode.props.action as string}?${params.toString()}`;
}

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the admin filter bar', () => {
  it('CONTROL-154DF233E929 the filter form is a GET form to the list page that carries the search and every filter in the URL', () => {
    const tree = bar({ q: 'ada', role: 'parent', status: 'active' });
    const form = theForm(tree);
    expect(form.props.action).toBe('/admin/users');
    expect(form.props.method).toBe('GET');
    // No client handler: the browser itself submits it, so filters work with
    // no client-side fetching.
    expect(form.props.onSubmit).toBeUndefined();
    // Its children are inside it, so they submit with it.
    const inside = nodes(form.props.children as ReactNode);
    expect(inside.filter((node) => node.type === 'select').map((node) => node.props.name)).toEqual(['role', 'status']);
    expect(inside.filter((node) => node.type === 'input' && node.props.name === 'q')).toHaveLength(1);
    expect(navigation(form)).toBe('/admin/users?tab=all&q=ada&role=parent&status=active');
  });

  it('CONTROL-CA6512639DCE the hidden inputs keep the page context (the tab) in the URL and drop context keys that have no value', () => {
    const tree = bar({}, { tab: 'admins', family: undefined, page: '' });
    const hiddenInputs = nodes(theForm(tree)).filter((node) => node.type === 'input' && node.props.type === 'hidden');
    expect(hiddenInputs).toHaveLength(1);
    expect(hiddenInputs[0].props.name).toBe('tab');
    expect(hiddenInputs[0].props.value).toBe('admins');
    expect(navigation(theForm(tree), { q: 'grace' })).toBe('/admin/users?tab=admins&q=grace&role=&status=');

    // Without `hidden` there is no context field at all.
    resetHookSlots(h.hooks);
    const plain = render(h.hooks, formWith({ action: '/admin/audit', children: createElement(FilterSearchInput, { name: 'q', placeholder: 'Search' }) }));
    expect(nodes(plain).filter((node) => node.props.type === 'hidden')).toHaveLength(0);
    expect(navigation(theForm(plain), { q: 'login' })).toBe('/admin/audit?q=login');
  });

  it('CONTROL-180F242F6EAD picking a role in the named select submits the form at once with that role in the URL', () => {
    const tree = bar({ q: 'ada', status: 'active' });
    const role = field(tree, 'select', 'role');
    expect(role.props['aria-label']).toBe('Role');
    expect(role.props.defaultValue).toBe('');
    expect(nodes(role).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)])).toEqual([
      ['', 'All roles'], ['admin', 'Admin'], ['parent', 'Parent'],
    ]);
    // A select with no current value starts on "All …" (the '' option).
    const status = field(tree, 'select', 'status');
    expect(status.props['aria-label']).toBe('Status');
    expect(status.props.defaultValue).toBe('active');

    const requestSubmit = vi.fn();
    const onChange = role.props.onChange as (event: unknown) => void;
    onChange({ currentTarget: { value: 'admin', form: { requestSubmit } }, target: { value: 'admin' } });
    expect(requestSubmit).toHaveBeenCalledTimes(1);
    expect(requestSubmit).toHaveBeenCalledWith();
    // What that submit sends: the picked role, with the search and the other
    // filter kept.
    expect(navigation(theForm(tree), { role: 'admin' })).toBe('/admin/users?tab=all&q=ada&role=admin&status=active');

    // A select rendered outside any form does not throw on change.
    expect(() => onChange({ currentTarget: { value: 'parent', form: null } })).not.toThrow();
  });

  it('CONTROL-0AFE564C8530 the search label wraps its input, so clicking anywhere in the box focuses the field, and its icon is decorative', () => {
    const tree = bar({});
    const labels = nodes(tree).filter((node) => node.type === 'label');
    expect(labels).toHaveLength(1);
    const label = labels[0];
    const inputs = nodes(label.props.children as ReactNode).filter((node) => node.type === 'input');
    expect(inputs).toHaveLength(1);
    expect(inputs[0].props.name).toBe('q');
    // The focus ring of the whole box follows the field's focus.
    expect(String(label.props.className)).toContain('focus-within:ring-2');
    // The only other child is the search icon, which carries no text.
    expect(text(label)).toBe('');
  });

  it('CONTROL-B18BE34573D4 typing a search and pressing Enter sends it as q, with the filters kept', () => {
    const tree = bar({ q: 'old', role: 'admin' });
    const search = field(tree, 'input', 'q');
    expect(search.props.defaultValue).toBe('old');
    expect(search.props.placeholder).toBe('Search users by name, email or family');
    // A plain text field (no type): the form's only text field, so Enter
    // submits the form even though it has no submit button.
    expect(search.props.type).toBeUndefined();
    const textFields = nodes(theForm(tree)).filter((node) => node.type === 'input' && node.props.type !== 'hidden');
    expect(textFields).toEqual([search]);
    expect(navigation(theForm(tree), { q: 'grace hopper' })).toBe('/admin/users?tab=all&q=grace+hopper&role=admin&status=');

    // A blank search starts empty.
    resetHookSlots(h.hooks);
    expect(field(bar({}), 'input', 'q').props.defaultValue).toBeUndefined();
  });
});
