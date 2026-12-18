// components/guardian/rules-editor.tsx — the list on /guardian/rules. It shows
// the family's call-routing rules in priority order, and lets a parent expand
// one, switch it on or off, delete it (after a question), and compose a new one
// in a dialog: name, description, trust levels, a time window, days, contexts,
// a caller pattern, what to do with the call, and a priority.
//
// The real RulesEditor, rendered with tests/helpers/module-harness.tsx. The
// three server actions are the module boundary: each test says what they
// answer and reads what they were asked. The role check lives in those actions
// (isManager, app/(app)/guardian/actions.ts); a refusal reaches this component
// as `{ ok: false, error }`, which is what the failure cases feed it.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { describeDbError } from '@/lib/supabase/errors';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const env = vi.hoisted(() => ({
  create: vi.fn(),
  toggle: vi.fn(),
  remove: vi.fn(),
  dialog: { open: false, onClose: undefined as undefined | (() => void) },
  confirm: { answer: true, asked: [] as { title?: string; body?: string }[] },
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title?: string; body?: string }) => { env.confirm.asked.push(question); return env.confirm.answer; },
}));
// The focus trap needs a real DOM node; what the dialog hands it is recorded,
// so a test can press Escape the way the hook would: by calling its onClose.
vi.mock('@/lib/a11y/use-dialog-behavior', () => ({
  useDialogBehavior: (_ref: unknown, open: boolean, options: { onClose?: () => void }) => {
    env.dialog.open = open;
    env.dialog.onClose = options.onClose;
  },
}));
vi.mock('@/app/(app)/guardian/actions', () => ({
  createRuleAction: (input: unknown) => env.create(input),
  toggleRuleAction: (id: string, isActive: boolean) => env.toggle(id, isActive),
  deleteRuleAction: (id: string) => env.remove(id),
}));

const { RulesEditor } = await import('@/components/guardian/rules-editor');
type Rule = Parameters<typeof RulesEditor>[0]['rules'][number];

const NIGHT: Rule = {
  id: 'r-night', name: 'Night block', description: 'No strangers after bedtime', priority: 20,
  is_active: true, ai_suggested: true,
  condition_trust_levels: ['unknown', 'suspected_spam'],
  condition_time_start: '22:00', condition_time_end: '07:00',
  condition_days_of_week: [0, 6], condition_contexts: ['sleeping'],
  condition_caller_pattern: '^\\+1900', action_routing_mode: 'blocked',
};
const FAMILY: Rule = {
  id: 'r-family', name: 'Family rings', description: null, priority: 5,
  is_active: false, ai_suggested: false,
  condition_trust_levels: null, condition_time_start: null, condition_time_end: null,
  condition_days_of_week: null, condition_contexts: null, condition_caller_pattern: null,
  action_routing_mode: 'immediate_ring',
};

let rules: Rule[] = [NIGHT, FAMILY];
const screen = () => render(h.hooks, createElement(RulesEditor, { rules }));

const ruleRows = (tree: ReactNode) => nodes(tree).filter((node) => typeof node.key === 'string' && node.key.startsWith('r-'));
function row(tree: ReactNode, id: string): Node {
  const found = ruleRows(tree).filter((node) => node.key === id);
  expect(found).toHaveLength(1);
  return found[0];
}
const summary = (rowNode: Node) => text(nodes(rowNode).filter((node) => node.type === 'p')[0]);
const aiBadges = (rowNode: Node) => nodes(rowNode).filter((node) => node.type === 'span' && text(node) === 'AI');
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');

/** Tap "New Rule" and hand back the screen with the dialog on it. */
async function openDialog(): Promise<ReactNode> {
  await click(byName(screen(), 'New Rule', 'button'));
  const tree = screen();
  expect(dialogs(tree)).toHaveLength(1);
  return tree;
}
function byPlaceholder(tree: ReactNode, placeholder: string, type: string): Node {
  const found = nodes(dialogs(tree)[0]).filter((node) => node.type === type && node.props.placeholder === placeholder);
  expect(found).toHaveLength(1);
  return found[0];
}
/** A captioned field: the <label> with that text, and the input its htmlFor names. */
function labelled(tree: ReactNode, caption: string): { label: Node; input: Node } {
  const labels = nodes(dialogs(tree)[0]).filter((node) => node.type === 'label' && text(node) === caption);
  expect(labels).toHaveLength(1);
  const id = labels[0].props.htmlFor;
  expect(typeof id).toBe('string');
  const inputs = nodes(dialogs(tree)[0]).filter((node) => node.type === 'input' && node.props.id === id);
  expect(inputs).toHaveLength(1);
  return { label: labels[0], input: inputs[0] };
}
/** A captioned row of buttons: the caption, and the group its id names. */
function group(tree: ReactNode, caption: string): { caption: Node; group: Node; buttons: Node[] } {
  const captions = nodes(dialogs(tree)[0]).filter((node) => node.type === 'span' && text(node) === caption);
  expect(captions).toHaveLength(1);
  const groups = nodes(dialogs(tree)[0]).filter((node) => node.props.role === 'group' && node.props['aria-labelledby'] === captions[0].props.id);
  expect(groups).toHaveLength(1);
  return { caption: captions[0], group: groups[0], buttons: nodes(groups[0]).filter((node) => node.type === 'button') };
}
const pressed = (buttons: Node[]) => buttons.filter((node) => node.props['aria-pressed'] === true).map((node) => text(node).trim());
const NAME_PLACEHOLDER = 'Rule name (e.g. Quiet hours)';
/** Give the rule a name, which is what arms the Create button. */
function named(name = 'Quiet hours'): ReactNode {
  change(byPlaceholder(screen(), NAME_PLACEHOLDER, 'input'), name);
  return screen();
}
/** Tap "Create Rule" and hand back what the server action was asked to save. */
async function createRule(): Promise<Record<string, unknown>> {
  const button = byName(screen(), 'Create Rule', 'button');
  expect(button.props.disabled).toBe(false);
  await click(button);
  expect(env.create).toHaveBeenCalledTimes(1);
  return env.create.mock.calls[0][0] as Record<string, unknown>;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  rules = [NIGHT, FAMILY];
  h.toasts.success = [];
  h.toasts.error = [];
  env.confirm.answer = true;
  env.confirm.asked = [];
  env.dialog.open = false;
  env.dialog.onClose = undefined;
  env.create.mockReset().mockResolvedValue({ ok: true, data: { id: 'r-new' } });
  env.toggle.mockReset().mockResolvedValue({ ok: true });
  env.remove.mockReset().mockResolvedValue({ ok: true });
});

describe('the list of routing rules', () => {
  it('shows every rule in priority order with what it does and when', () => {
    const tree = screen();
    expect(ruleRows(tree).map((node) => node.key)).toEqual(['r-family', 'r-night']);
    expect(has(row(tree, 'r-family'), 'Family rings')).toBe(true);
    expect(has(row(tree, 'r-family'), '#5')).toBe(true);
    expect(summary(row(tree, 'r-family'))).toBe('→ Ring Immediately');
    expect(aiBadges(row(tree, 'r-family'))).toHaveLength(0);
    expect(has(row(tree, 'r-night'), '#20')).toBe(true);
    expect(summary(row(tree, 'r-night'))).toBe('→ Blocked · ★ ⚠ · 22:00–07:00');
    expect(aiBadges(row(tree, 'r-night'))).toHaveLength(1);
    expect(dialogs(tree)).toHaveLength(0);
  });

  it('says there are no rules yet when the family has none', () => {
    rules = [];
    const tree = screen();
    expect(ruleRows(tree)).toHaveLength(0);
    expect(has(tree, 'No rules yet. Create your first rule to customize how calls are handled.')).toBe(true);
  });

  it('CONTROL-E5BF55C63723 the expand button opens one rule\'s conditions, and collapses them again', async () => {
    let tree = screen();
    const closed = byName(row(tree, 'r-night'), 'Expand', 'button');
    expect(closed.props['aria-expanded']).toBe(false);
    expect(has(tree, 'No strangers after bedtime')).toBe(false);

    await click(closed);
    tree = screen();
    const open = byName(row(tree, 'r-night'), 'Collapse', 'button');
    expect(open.props['aria-expanded']).toBe(true);
    const details = text(row(tree, 'r-night'));
    expect(details).toContain('No strangers after bedtime');
    expect(details).toContain('Trust Levels★ Unknown, ⚠ Suspected Spam');
    expect(details).toContain('Time22:00 – 07:00');
    expect(details).toContain('DaysSun, Sat');
    expect(details).toContain('Pattern^\\+1900');
    // The other rule stayed closed.
    expect(byName(row(tree, 'r-family'), 'Expand', 'button').props['aria-expanded']).toBe(false);

    // Opening the other one closes this one: one set of conditions at a time.
    await click(byName(row(tree, 'r-family'), 'Expand', 'button'));
    tree = screen();
    expect(byName(row(tree, 'r-family'), 'Collapse', 'button').props['aria-expanded']).toBe(true);
    expect(byName(row(tree, 'r-night'), 'Expand', 'button').props['aria-expanded']).toBe(false);
    expect(has(tree, 'No strangers after bedtime')).toBe(false);

    await click(byName(row(tree, 'r-family'), 'Collapse', 'button'));
    tree = screen();
    expect(allByName(tree, 'Collapse', 'button')).toHaveLength(0);
    expect(allByName(tree, 'Expand', 'button')).toHaveLength(2);
  });

  it('CONTROL-480651290836 the switch turns an active rule off on the server and on the screen', async () => {
    let tree = screen();
    const toggle = byName(row(tree, 'r-night'), 'Toggle', 'button');
    expect(toggle.props.role).toBe('switch');
    expect(toggle.props['aria-checked']).toBe(true);

    await click(toggle);
    expect(env.toggle.mock.calls).toEqual([['r-night', false]]);
    tree = screen();
    expect(byName(row(tree, 'r-night'), 'Toggle', 'button').props['aria-checked']).toBe(false);
    // The other rule was not touched.
    expect(byName(row(tree, 'r-family'), 'Toggle', 'button').props['aria-checked']).toBe(false);
    expect(h.toasts.success).toEqual(['Rule disabled']);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-480651290836 the switch turns an inactive rule on', async () => {
    await click(byName(row(screen(), 'r-family'), 'Toggle', 'button'));
    expect(env.toggle.mock.calls).toEqual([['r-family', true]]);
    const tree = screen();
    expect(byName(row(tree, 'r-family'), 'Toggle', 'button').props['aria-checked']).toBe(true);
    expect(byName(row(tree, 'r-night'), 'Toggle', 'button').props['aria-checked']).toBe(true);
    expect(h.toasts.success).toEqual(['Rule enabled']);
  });

  it('CONTROL-480651290836 the switch stays where it was and shows the reason when the server refuses', async () => {
    env.toggle.mockResolvedValue({ ok: false, error: 'Could not update the Guardian routing rule.' });
    await click(byName(row(screen(), 'r-night'), 'Toggle', 'button'));
    expect(env.toggle.mock.calls).toEqual([['r-night', false]]);
    expect(byName(row(screen(), 'r-night'), 'Toggle', 'button').props['aria-checked']).toBe(true);
    expect(h.toasts.error).toEqual(['Could not update the Guardian routing rule.']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-90B978B38F68 the delete button asks first, and does nothing when the answer is no', async () => {
    env.confirm.answer = false;
    await click(byName(row(screen(), 'r-night'), 'Delete', 'button'));
    expect(env.confirm.asked).toEqual([{
      title: 'Delete this rule?',
      body: 'Whatever this rule was routing or blocking goes back to the default. This can’t be undone.',
    }]);
    expect(env.remove).not.toHaveBeenCalled();
    expect(ruleRows(screen()).map((node) => node.key)).toEqual(['r-family', 'r-night']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-90B978B38F68 the delete button removes the rule on the server and from the screen once confirmed', async () => {
    await click(byName(row(screen(), 'r-night'), 'Delete', 'button'));
    expect(env.confirm.asked).toHaveLength(1);
    expect(env.remove.mock.calls).toEqual([['r-night']]);
    let tree = screen();
    expect(ruleRows(tree).map((node) => node.key)).toEqual(['r-family']);
    expect(has(tree, 'Night block')).toBe(false);
    expect(h.toasts.success).toEqual(['Rule deleted']);

    // Deleting the last one brings the empty state back.
    await click(byName(row(tree, 'r-family'), 'Delete', 'button'));
    expect(env.remove.mock.calls).toEqual([['r-night'], ['r-family']]);
    tree = screen();
    expect(ruleRows(tree)).toHaveLength(0);
    expect(has(tree, 'No rules yet.')).toBe(true);
  });

  it('CONTROL-90B978B38F68 the delete button keeps the rule and shows the reason when the server refuses', async () => {
    env.remove.mockResolvedValue({ ok: false, error: 'Could not delete the Guardian routing rule.' });
    await click(byName(row(screen(), 'r-night'), 'Delete', 'button'));
    expect(env.remove.mock.calls).toEqual([['r-night']]);
    expect(ruleRows(screen()).map((node) => node.key)).toEqual(['r-family', 'r-night']);
    expect(h.toasts.error).toEqual(['Could not delete the Guardian routing rule.']);
    expect(h.toasts.success).toEqual([]);
  });
});

describe('what a rule row shows for conditions that are not really set', () => {
  it('shows no stray 0 for a rule whose condition lists are empty rather than missing', async () => {
    rules = [{ ...FAMILY, id: 'r-open', name: 'Open line', priority: 3, condition_trust_levels: [], condition_days_of_week: [], condition_contexts: [] }];
    expect(summary(row(screen(), 'r-open'))).toBe('→ Ring Immediately');
    await click(byName(row(screen(), 'r-open'), 'Expand', 'button'));
    expect(text(row(screen(), 'r-open'))).toBe('Open line#3→ Ring Immediately');
  });

  it('shows no time window for a rule that has only one end of one, because the matcher applies none', async () => {
    rules = [
      { ...FAMILY, id: 'r-start', name: 'Start only', priority: 1, condition_time_start: '22:00' },
      { ...FAMILY, id: 'r-end', name: 'End only', priority: 2, condition_time_end: '07:00' },
    ];
    expect(summary(row(screen(), 'r-start'))).toBe('→ Ring Immediately');
    expect(summary(row(screen(), 'r-end'))).toBe('→ Ring Immediately');
    await click(byName(row(screen(), 'r-start'), 'Expand', 'button'));
    expect(text(row(screen(), 'r-start'))).toBe('Start only#1→ Ring Immediately');
  });

  it('shows an expanded rule\'s contexts by name, not by stored slug', async () => {
    rules = [{ ...NIGHT, condition_contexts: ['do_not_disturb', 'sleeping'] }];
    await click(byName(row(screen(), 'r-night'), 'Expand', 'button'));
    expect(text(row(screen(), 'r-night'))).toContain('Context🔕 Do Not Disturb, 😴 Sleeping');
    expect(has(row(screen(), 'r-night'), 'do_not_disturb')).toBe(false);
  });
});

describe('a tap that never reaches the server', () => {
  const offline = new TypeError('Failed to fetch');

  it('CONTROL-480651290836 the switch stays where it was and says why', async () => {
    env.toggle.mockRejectedValue(offline);
    await click(byName(row(screen(), 'r-night'), 'Toggle', 'button'));
    expect(env.toggle.mock.calls).toEqual([['r-night', false]]);
    expect(byName(row(screen(), 'r-night'), 'Toggle', 'button').props['aria-checked']).toBe(true);
    expect(h.toasts.error).toEqual([describeDbError(offline, 'Could not update the Guardian routing rule.')]);
    expect(h.toasts.error[0].trim()).not.toBe('');
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-90B978B38F68 the delete button keeps the rule and says why', async () => {
    env.remove.mockRejectedValue(offline);
    await click(byName(row(screen(), 'r-night'), 'Delete', 'button'));
    expect(env.remove.mock.calls).toEqual([['r-night']]);
    expect(ruleRows(screen()).map((node) => node.key)).toEqual(['r-family', 'r-night']);
    expect(h.toasts.error).toEqual([describeDbError(offline, 'Could not delete the Guardian routing rule.')]);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-D06AF7AF0A61 the Create Rule button comes back from Creating…, keeps what was typed and says why', async () => {
    env.create.mockRejectedValue(offline);
    await openDialog();
    named('Typed offline');
    await createRule();

    const tree = screen();
    expect(h.toasts.error).toEqual([describeDbError(offline, 'Could not create the Guardian routing rule.')]);
    expect(h.toasts.success).toEqual([]);
    expect(dialogs(tree)).toHaveLength(1);
    expect(allByName(dialogs(tree)[0], 'Creating…', 'button')).toHaveLength(0);
    expect(byName(dialogs(tree)[0], 'Create Rule', 'button').props.disabled).toBe(false);
    expect(byPlaceholder(tree, NAME_PLACEHOLDER, 'input').props.value).toBe('Typed offline');
    expect(ruleRows(tree).map((node) => node.key)).toEqual(['r-family', 'r-night']);
  });
});

describe('the new rule dialog', () => {
  const HALF_WINDOW = 'Set both a start and an end time, or leave both empty. With only one, the rule would apply at any hour.';
  const alerts = (tree: ReactNode) => nodes(dialogs(tree)[0]).filter((node) => node.props.role === 'alert').map((node) => text(node));

  it('CONTROL-1EAAAC2B32E7 CONTROL-C22682C22628 a window with only one end cannot be saved, and the dialog says what to do', async () => {
    await openDialog();
    expect(alerts(named('Half a window'))).toEqual([]);

    // Start without end.
    change(labelled(screen(), 'Time Start').input, '22:00');
    let tree = screen();
    expect(alerts(tree)).toEqual([HALF_WINDOW]);
    const blocked = byName(dialogs(tree)[0], 'Create Rule', 'button');
    expect(blocked.props.disabled).toBe(true);
    await click(blocked);
    expect(env.create).not.toHaveBeenCalled();

    // Both ends: the rule can be saved.
    change(labelled(screen(), 'Time End').input, '07:00');
    tree = screen();
    expect(alerts(tree)).toEqual([]);
    expect(byName(dialogs(tree)[0], 'Create Rule', 'button').props.disabled).toBe(false);

    // End without start is half a window too.
    change(labelled(screen(), 'Time Start').input, '');
    tree = screen();
    expect(alerts(tree)).toEqual([HALF_WINDOW]);
    expect(byName(dialogs(tree)[0], 'Create Rule', 'button').props.disabled).toBe(true);
    expect(env.create).not.toHaveBeenCalled();
  });

  it.each([
    ['0', 1], ['-5', 1], ['5000', 999], ['', 100], ['42', 42],
  ])('CONTROL-62EC22717E0D a priority typed as "%s" is saved, and listed, as %i: inside the 1–999 the field states', async (typed, kept) => {
    const caption = 'Priority (lower = higher priority)';
    change(labelled(await openDialog(), caption).input, typed);
    named();
    const saved = await createRule();
    expect(saved.priority).toBe(kept);
    expect(has(row(screen(), 'r-new'), `#${kept}`)).toBe(true);
  });

  it('CONTROL-71CDAC140EA8 the rule name is saved, and listed, without the spaces typed around it', async () => {
    await openDialog();
    named('  Quiet hours  ');
    const saved = await createRule();
    expect(saved.name).toBe('Quiet hours');
    const names = nodes(row(screen(), 'r-new')).filter((node) => node.type === 'span' && text(node).includes('Quiet hours')).map((node) => text(node));
    expect(names).toEqual(['Quiet hours']);
  });

  it('CONTROL-670B006360F0 the New Rule button opens a dialog named by its heading', async () => {
    const before = screen();
    expect(dialogs(before)).toHaveLength(0);
    const open = byName(before, 'New Rule', 'button');

    await click(open);
    const tree = screen();
    const dialog = dialogs(tree)[0];
    expect(dialogs(tree)).toHaveLength(1);
    expect(dialog.props['aria-modal']).toBe('true');
    const heading = nodes(dialog).filter((node) => node.type === 'h2');
    expect(heading).toHaveLength(1);
    expect(text(heading[0])).toBe('New Rule');
    expect(dialog.props['aria-labelledby']).toBe(heading[0].props.id);
    expect(has(dialog, 'All conditions must match for the rule to apply.')).toBe(true);
    expect(env.dialog.open).toBe(true);
    expect(env.create).not.toHaveBeenCalled();
  });

  it('CONTROL-6B536A624668 the dialog closes through its own onClose (Escape), saving nothing', async () => {
    await openDialog();
    named('Half typed');
    expect(typeof env.dialog.onClose).toBe('function');
    env.dialog.onClose!();
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(env.create).not.toHaveBeenCalled();
    expect(ruleRows(tree).map((node) => node.key)).toEqual(['r-family', 'r-night']);
  });

  it('CONTROL-07B7E2E3AA6B a tap on the backdrop behind the dialog closes it, saving nothing', async () => {
    const tree = await openDialog();
    const backdrops = nodes(tree).filter((node) => node.type === 'div' && node.props['aria-hidden'] === true && typeof node.props.onClick === 'function');
    expect(backdrops).toHaveLength(1);
    // The backdrop is beside the dialog, not around it: a tap inside the panel is not a tap on it.
    expect(nodes(backdrops[0]).some((node) => node.props.role === 'dialog')).toBe(false);
    await click(backdrops[0]);
    expect(dialogs(screen())).toHaveLength(0);
    expect(env.create).not.toHaveBeenCalled();
  });

  it('CONTROL-71CDAC140EA8 the rule name field is saved as the rule\'s name and shown in the list', async () => {
    const tree = await openDialog();
    const field = byPlaceholder(tree, NAME_PLACEHOLDER, 'input');
    expect(field.props.value).toBe('');
    change(field, 'Grandma always rings');
    expect(byPlaceholder(screen(), NAME_PLACEHOLDER, 'input').props.value).toBe('Grandma always rings');

    const saved = await createRule();
    expect(saved.name).toBe('Grandma always rings');
    expect(has(row(screen(), 'r-new'), 'Grandma always rings')).toBe(true);
  });

  it('CONTROL-6BD93A737826 the description box is saved and shown when the new rule is expanded', async () => {
    const tree = await openDialog();
    const box = byPlaceholder(tree, 'Description (optional)', 'textarea');
    expect(box.props.value).toBe('');
    change(box, 'Lets the school through during pickup');
    expect(byPlaceholder(screen(), 'Description (optional)', 'textarea').props.value).toBe('Lets the school through during pickup');
    named();

    const saved = await createRule();
    expect(saved.description).toBe('Lets the school through during pickup');
    await click(byName(row(screen(), 'r-new'), 'Expand', 'button'));
    expect(has(row(screen(), 'r-new'), 'Lets the school through during pickup')).toBe(true);
  });

  it('CONTROL-E9D2869847F1 the trust levels caption names the group of trust buttons', async () => {
    const trust = group(await openDialog(), 'Trust Levels (any of these)');
    expect(typeof trust.caption.props.id).toBe('string');
    expect(trust.group.props['aria-labelledby']).toBe(trust.caption.props.id);
    expect(trust.buttons.map((node) => text(node).trim())).toEqual([
      '★★★★★ Immediate Family', '★★★★ Close Family', '★★★ Trusted Friend', '★★ Known Contact',
      '★ Unknown', '⚠ Suspected Spam', '❌ Blocked',
    ]);
  });

  it('CONTROL-8AB290A54478 the trust level buttons each switch one level on or off, and the chosen ones are saved', async () => {
    let trust = group(await openDialog(), 'Trust Levels (any of these)');
    expect(trust.buttons).toHaveLength(7);
    expect(trust.buttons.every((node) => node.props.type === 'button')).toBe(true);
    expect(pressed(trust.buttons)).toEqual([]);

    await click(byName(trust.group, '★★★ Trusted Friend', 'button'));
    await click(byName(group(screen(), 'Trust Levels (any of these)').group, '★★★★ Close Family', 'button'));
    await click(byName(group(screen(), 'Trust Levels (any of these)').group, '❌ Blocked', 'button'));
    trust = group(screen(), 'Trust Levels (any of these)');
    expect(pressed(trust.buttons)).toEqual(['★★★★ Close Family', '★★★ Trusted Friend', '❌ Blocked']);
    // A second tap takes a level back out.
    await click(byName(trust.group, '★★★ Trusted Friend', 'button'));
    expect(pressed(group(screen(), 'Trust Levels (any of these)').buttons)).toEqual(['★★★★ Close Family', '❌ Blocked']);
    named();

    const saved = await createRule();
    expect(saved.condition_trust_levels).toEqual(['close_family', 'blocked']);
    expect(summary(row(screen(), 'r-new'))).toBe('→ AI Screens First · ★★★★ ❌');
  });

  it('CONTROL-D3D65A231E7C the Time Start caption is the label of the start time input', async () => {
    const start = labelled(await openDialog(), 'Time Start');
    expect(start.label.props.htmlFor).toBe(start.input.props.id);
    expect(start.input.props.type).toBe('time');
    expect(start.input.props.id).not.toBe(labelled(screen(), 'Time End').input.props.id);
  });

  it('CONTROL-1EAAAC2B32E7 the start time input is saved as the start of the rule\'s window', async () => {
    const start = labelled(await openDialog(), 'Time Start').input;
    expect(start.props.value).toBe('');
    change(start, '21:15');
    change(labelled(screen(), 'Time End').input, '06:45');
    expect(labelled(screen(), 'Time Start').input.props.value).toBe('21:15');
    named();

    const saved = await createRule();
    expect(saved.condition_time_start).toBe('21:15');
    expect(summary(row(screen(), 'r-new'))).toBe('→ AI Screens First · 21:15–06:45');
  });

  it('CONTROL-277D91B8B9F8 the Time End caption is the label of the end time input', async () => {
    const end = labelled(await openDialog(), 'Time End');
    expect(end.label.props.htmlFor).toBe(end.input.props.id);
    expect(end.input.props.type).toBe('time');
    expect(end.input.props.id).not.toBe(labelled(screen(), 'Time Start').input.props.id);
  });

  it('CONTROL-C22682C22628 the end time input is saved as the end of the rule\'s window', async () => {
    const end = labelled(await openDialog(), 'Time End').input;
    expect(end.props.value).toBe('');
    change(labelled(screen(), 'Time Start').input, '13:05');
    change(end, '14:35');
    expect(labelled(screen(), 'Time End').input.props.value).toBe('14:35');
    named();

    const saved = await createRule();
    expect(saved.condition_time_end).toBe('14:35');
    await click(byName(row(screen(), 'r-new'), 'Expand', 'button'));
    expect(text(row(screen(), 'r-new'))).toContain('Time13:05 – 14:35');
  });

  it('CONTROL-2127C0E73DD3 the Days of Week caption names the group of seven day buttons', async () => {
    const days = group(await openDialog(), 'Days of Week');
    expect(typeof days.caption.props.id).toBe('string');
    expect(days.group.props['aria-labelledby']).toBe(days.caption.props.id);
    expect(days.buttons).toHaveLength(7);
    expect(days.buttons.map((node) => node.key)).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  });

  it('CONTROL-F5FFD6AD7B58 the day buttons each switch one day on or off, and the chosen days are saved', async () => {
    const dayButtons = () => group(screen(), 'Days of Week').buttons;
    const chosen = () => dayButtons().filter((node) => node.props['aria-pressed'] === true).map((node) => node.key);
    await openDialog();
    expect(dayButtons().every((node) => node.props.type === 'button')).toBe(true);
    expect(chosen()).toEqual([]);

    await click(dayButtons()[3]);
    await click(dayButtons()[1]);
    await click(dayButtons()[6]);
    expect(chosen()).toEqual(['Mon', 'Wed', 'Sat']);
    // A second tap takes a day back out.
    await click(dayButtons()[3]);
    expect(chosen()).toEqual(['Mon', 'Sat']);
    named();

    const saved = await createRule();
    expect(saved.condition_days_of_week).toEqual([1, 6]);
    await click(byName(row(screen(), 'r-new'), 'Expand', 'button'));
    expect(text(row(screen(), 'r-new'))).toContain('DaysMon, Sat');
  });

  it('CONTROL-760B44D22729 the Context caption names the group of context buttons', async () => {
    const contexts = group(await openDialog(), 'Context');
    expect(typeof contexts.caption.props.id).toBe('string');
    expect(contexts.group.props['aria-labelledby']).toBe(contexts.caption.props.id);
    expect(contexts.buttons.map((node) => text(node))).toEqual(['🚗 Driving', '💼 Meeting', '😴 Sleeping', '🌴 Vacation', '🔕 Do Not Disturb']);
  });

  it('CONTROL-25300473B893 the context buttons each switch one context on or off, and the chosen ones are saved', async () => {
    const contexts = () => group(screen(), 'Context');
    await openDialog();
    expect(contexts().buttons.every((node) => node.props.type === 'button')).toBe(true);
    expect(pressed(contexts().buttons)).toEqual([]);

    await click(byName(contexts().group, '🔕 Do Not Disturb', 'button'));
    await click(byName(contexts().group, '🚗 Driving', 'button'));
    await click(byName(contexts().group, '🌴 Vacation', 'button'));
    expect(pressed(contexts().buttons)).toEqual(['🚗 Driving', '🌴 Vacation', '🔕 Do Not Disturb']);
    await click(byName(contexts().group, '🌴 Vacation', 'button'));
    expect(pressed(contexts().buttons)).toEqual(['🚗 Driving', '🔕 Do Not Disturb']);
    named();

    const saved = await createRule();
    expect(saved.condition_contexts).toEqual(['do_not_disturb', 'driving']);
    await click(byName(row(screen(), 'r-new'), 'Expand', 'button'));
    // Under the names the buttons carry, not the stored slugs.
    expect(text(row(screen(), 'r-new'))).toContain('Context🔕 Do Not Disturb, 🚗 Driving');
    expect(has(row(screen(), 'r-new'), 'do_not_disturb')).toBe(false);
  });

  it('CONTROL-E37BF9CBF666 the caller pattern field is saved and shown when the new rule is expanded', async () => {
    const placeholder = 'Caller number/name pattern (regex, optional)';
    const field = byPlaceholder(await openDialog(), placeholder, 'input');
    expect(field.props.value).toBe('');
    change(field, '^\\+4420');
    expect(byPlaceholder(screen(), placeholder, 'input').props.value).toBe('^\\+4420');
    named();

    const saved = await createRule();
    expect(saved.condition_caller_pattern).toBe('^\\+4420');
    await click(byName(row(screen(), 'r-new'), 'Expand', 'button'));
    expect(text(row(screen(), 'r-new'))).toContain('Pattern^\\+4420');
  });

  it('CONTROL-0CD64B4AA0CD the Action caption names the group of six routing choices', async () => {
    const action = group(await openDialog(), 'Action');
    expect(typeof action.caption.props.id).toBe('string');
    expect(action.group.props['aria-labelledby']).toBe(action.caption.props.id);
    expect(action.buttons.map((node) => text(node).trim())).toEqual([
      'Ring Immediately', 'Ring + AI Summary', 'AI Screens First', 'Voicemail First', 'Silent — AI Handles', 'Blocked',
    ]);
  });

  it('CONTROL-A727D19C803D the action buttons pick exactly one routing choice, which is saved and shown', async () => {
    const action = () => group(screen(), 'Action');
    await openDialog();
    expect(action().buttons.every((node) => node.props.type === 'button')).toBe(true);
    expect(pressed(action().buttons)).toEqual(['AI Screens First']);

    await click(byName(action().group, 'Blocked', 'button'));
    expect(pressed(action().buttons)).toEqual(['Blocked']);
    await click(byName(action().group, 'Voicemail First', 'button'));
    expect(pressed(action().buttons)).toEqual(['Voicemail First']);
    named();

    const saved = await createRule();
    expect(saved.action_routing_mode).toBe('voicemail_first');
    expect(summary(row(screen(), 'r-new'))).toBe('→ Voicemail First');
  });

  it('CONTROL-BD64E8CB44D3 the Priority caption is the label of the priority input', async () => {
    const priority = labelled(await openDialog(), 'Priority (lower = higher priority)');
    expect(priority.label.props.htmlFor).toBe(priority.input.props.id);
    expect(priority.input.props.type).toBe('number');
    expect(priority.input.props.min).toBe('1');
    expect(priority.input.props.max).toBe('999');
  });

  it('CONTROL-62EC22717E0D the priority input is saved and decides where the new rule sits in the list', async () => {
    const caption = 'Priority (lower = higher priority)';
    const priority = labelled(await openDialog(), caption).input;
    expect(priority.props.value).toBe('100');
    change(priority, '7');
    expect(labelled(screen(), caption).input.props.value).toBe('7');
    named();

    const saved = await createRule();
    expect(saved.priority).toBe(7);
    const tree = screen();
    // Between #5 and #20, not at the end where a default 100 would put it.
    expect(ruleRows(tree).map((node) => node.key)).toEqual(['r-family', 'r-new', 'r-night']);
    expect(has(row(tree, 'r-new'), '#7')).toBe(true);
  });

  it('CONTROL-88A33411E9CA the Cancel button closes the dialog and saves nothing', async () => {
    await openDialog();
    const tree = named('Never saved');
    const cancel = byName(dialogs(tree)[0], 'Cancel', 'button');
    await click(cancel);
    const after = screen();
    expect(dialogs(after)).toHaveLength(0);
    expect(env.create).not.toHaveBeenCalled();
    expect(has(after, 'Never saved')).toBe(false);
    expect(ruleRows(after).map((node) => node.key)).toEqual(['r-family', 'r-night']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-D06AF7AF0A61 the Create Rule button is off until the rule has a name', async () => {
    const tree = await openDialog();
    expect(byName(dialogs(tree)[0], 'Create Rule', 'button').props.disabled).toBe(true);
    expect(byName(dialogs(named('   '))[0], 'Create Rule', 'button').props.disabled).toBe(true);
    expect(byName(dialogs(named('Quiet hours'))[0], 'Create Rule', 'button').props.disabled).toBe(false);
    expect(env.create).not.toHaveBeenCalled();
  });

  it('CONTROL-D06AF7AF0A61 the Create Rule button saves a rule with only a name as an unconditional rule, closes the dialog and lists it', async () => {
    await openDialog();
    named('Screen everyone');
    const saved = await createRule();
    expect(saved).toEqual({
      name: 'Screen everyone',
      description: '',
      priority: 100,
      condition_trust_levels: undefined,
      condition_time_start: undefined,
      condition_time_end: undefined,
      condition_days_of_week: undefined,
      condition_contexts: undefined,
      condition_caller_pattern: undefined,
      action_routing_mode: 'ai_handle_first',
    });
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(h.toasts.success).toEqual(['Rule created']);
    expect(h.toasts.error).toEqual([]);
    expect(ruleRows(tree).map((node) => node.key)).toEqual(['r-family', 'r-night', 'r-new']);
    const created = row(tree, 'r-new');
    expect(has(created, 'Screen everyone')).toBe(true);
    expect(has(created, '#100')).toBe(true);
    expect(summary(created)).toBe('→ AI Screens First');
    // A rule a parent wrote is on, and is not marked as the AI's.
    expect(byName(created, 'Toggle', 'button').props['aria-checked']).toBe(true);
    expect(aiBadges(created)).toHaveLength(0);
    // And it is a real row: its switch reaches the server with the id the server gave it.
    await click(byName(created, 'Toggle', 'button'));
    expect(env.toggle.mock.calls).toEqual([['r-new', false]]);
  });

  it('CONTROL-D06AF7AF0A61 the Create Rule button reads Creating… and cannot be pressed twice while the save is in flight', async () => {
    let finish: (value: unknown) => void = () => {};
    env.create.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await openDialog();
    const create = byName(dialogs(named('Slow save'))[0], 'Create Rule', 'button');
    const running = (create.props.onClick as () => Promise<void>)();
    await settle();

    const during = dialogs(screen())[0];
    expect(allByName(during, 'Create Rule', 'button')).toHaveLength(0);
    expect(byName(during, 'Creating…', 'button').props.disabled).toBe(true);
    expect(env.create).toHaveBeenCalledTimes(1);

    finish({ ok: true, data: { id: 'r-new' } });
    await running;
    await settle();
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(has(row(tree, 'r-new'), 'Slow save')).toBe(true);
    expect(env.create).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-D06AF7AF0A61 the Create Rule button keeps the dialog and what was typed, and shows the reason, when the server refuses', async () => {
    env.create.mockResolvedValue({ ok: false, error: 'Only a parent or guardian can change Guardian settings.' });
    await openDialog();
    named('Refused rule');
    await createRule();

    const tree = screen();
    expect(h.toasts.error).toEqual(['Only a parent or guardian can change Guardian settings.']);
    expect(h.toasts.success).toEqual([]);
    expect(dialogs(tree)).toHaveLength(1);
    expect(byPlaceholder(tree, NAME_PLACEHOLDER, 'input').props.value).toBe('Refused rule');
    expect(byName(dialogs(tree)[0], 'Create Rule', 'button').props.disabled).toBe(false);
    expect(ruleRows(tree).map((node) => node.key)).toEqual(['r-family', 'r-night']);
  });
});
