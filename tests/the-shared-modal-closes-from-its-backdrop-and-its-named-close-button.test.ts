// components/ui/modal.tsx — the shared dialog shell behind every <Modal> in the
// app. It has two controls of its own: the dimmed backdrop (a click outside the
// panel closes the dialog) and the X button in the header, named "Close dialog".
// Both call the caller's `onClose`; neither writes anything, so there is no role
// or plan to check.
//
// The REAL Modal, rendered with tests/helpers/module-harness.tsx inside a small
// host that owns `open` the way every call site does (`onClose={() =>
// setOpen(false)}`), so closing is asserted on the screen: the dialog leaves
// the tree.
import { createElement, useState, type FunctionComponent, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => {
  // No DOM in this suite: Modal portals into `document.body`, and the dialog
  // behaviour module records focus on `document` when it loads.
  (globalThis as Record<string, unknown>).document = {
    activeElement: null,
    body: { style: {} as Record<string, string> },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return (await import('./helpers/module-state')).createModuleState();
});

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
// The portal is the module boundary: render its content in place.
vi.mock('react-dom', async (original) => ({ ...await original<object>(), createPortal: (node: unknown) => node }));

const { Modal } = await import('@/components/ui/modal');

// createElement's third argument is the children; the props object leaves them out.
const Dialog = Modal as unknown as FunctionComponent<Omit<Parameters<typeof Modal>[0], 'children'> & { children?: ReactNode }>;

const closes = vi.fn();

function Host() {
  const [open, setOpen] = useState(true);
  return createElement('main', null,
    createElement('p', null, open ? 'host: open' : 'host: closed'),
    createElement(Dialog, {
      open,
      onClose: () => { closes(); setOpen(false); },
      title: 'Edit the pantry list',
      description: 'Change what is on the shelf.',
      headerAction: createElement('button', { type: 'button', 'aria-label': 'Pin this list' }),
    }, createElement('p', null, 'Rice, oats, lentils')));
}

const mount = () => render(h.hooks, createElement(Host));
const dialogs = (tree: ReturnType<typeof mount>) => nodes(tree).filter((node) => node.props.role === 'dialog');

function scrimOf(tree: ReturnType<typeof mount>): Node {
  const found = nodes(tree).filter((node) => typeof node.props.className === 'string'
    && (node.props.className as string).includes('overlay-scrim'));
  expect(found).toHaveLength(1);
  return found[0];
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  closes.mockReset();
});

describe('the shared modal', () => {
  it('renders a labelled, described modal dialog with the caller\'s content', () => {
    const tree = mount();
    const [dialog] = dialogs(tree);
    expect(dialogs(tree)).toHaveLength(1);
    expect(dialog.props['aria-modal']).toBe('true');
    const heading = nodes(tree).find((node) => node.type === 'h2');
    expect(text(heading)).toBe('Edit the pantry list');
    expect(dialog.props['aria-labelledby']).toBe(heading?.props.id);
    const description = nodes(tree).find((node) => node.props.id === dialog.props['aria-describedby']);
    expect(text(description)).toBe('Change what is on the shelf.');
    expect(text(dialog)).toContain('Rice, oats, lentils');
  });

  it('CONTROL-B490DF5B47B7 a click on the backdrop outside the panel closes the dialog', async () => {
    let tree = mount();
    const scrim = scrimOf(tree);
    // Decorative to assistive technology (Escape and the X button are the
    // named ways out), and a sibling of the panel, not its parent, so a click
    // inside the panel never reaches it.
    expect(scrim.props['aria-hidden']).toBe(true);
    const [dialog] = dialogs(tree);
    expect(nodes(dialog)).not.toContain(scrim);
    expect(text(tree)).toContain('host: open');

    await click(scrim);
    expect(closes).toHaveBeenCalledTimes(1);
    tree = mount();
    expect(dialogs(tree)).toHaveLength(0);
    expect(text(tree)).not.toContain('Rice, oats, lentils');
    expect(text(tree)).toContain('host: closed');
  });

  it('CONTROL-B30EAF9E077A the header X button is named "Close dialog", sits after the header action, and closes the dialog', async () => {
    let tree = mount();
    const close = byName(tree, 'Close dialog', 'button');
    const [dialog] = dialogs(tree);
    expect(nodes(dialog)).toContain(close);
    // Its only content is the icon, so the aria-label is its whole name.
    expect(text(close)).toBe('');
    const buttons = nodes(dialog).filter((node) => node.type === 'button');
    expect(buttons.map((b) => b.props['aria-label'])).toEqual(['Pin this list', 'Close dialog']);

    await click(close);
    expect(closes).toHaveBeenCalledTimes(1);
    tree = mount();
    expect(dialogs(tree)).toHaveLength(0);
    expect(text(tree)).toContain('host: closed');
  });

  it('renders nothing while closed, so neither control is reachable', () => {
    const tree = render(h.hooks, createElement(Dialog, { open: false, onClose: closes, title: 'Hidden' }, 'x'));
    expect(tree).toBeNull();
    expect(closes).not.toHaveBeenCalled();
  });
});
