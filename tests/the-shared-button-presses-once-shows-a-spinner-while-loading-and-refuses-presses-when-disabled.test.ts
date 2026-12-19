// components/ui/button.tsx — the shared Button behind almost every press in
// the web app. It is one control: a native <button> that takes a look (variant
// and size), forwards everything else a caller hands it (onClick, type,
// aria-label, name, a ref) and turns itself off while `disabled` or `loading`,
// showing a spinner in front of its label for the second.
//
// The real Button is rendered twice over: through React's own server renderer,
// for the HTML a browser is given (a `disabled` attribute is what makes a
// browser refuse the press), and through the forwardRef render function itself,
// for the element whose onClick a press calls. Nothing is mocked: the Button
// calls no server action, hook or router.
import { createElement, createRef, type ReactElement, type ReactNode, type Ref } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, text, type Node } from './helpers/module-harness';
import { at } from './helpers/source-order';
import { Button, type ButtonProps } from '@/components/ui/button';

type Rendered = { render: (props: ButtonProps, ref: Ref<HTMLButtonElement>) => ReactElement };

/** The element the Button returns, with the ref a parent passed. */
function element(props: ButtonProps, ref: Ref<HTMLButtonElement> = null): Node {
  const tree = (Button as unknown as Rendered).render(props, ref);
  const buttons = nodes(tree).filter((node) => node.type === 'button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0]).toBe(tree);
  return buttons[0];
}

/** The HTML a browser receives for the Button. */
const html = (props: ButtonProps, children?: ReactNode) => renderToStaticMarkup(createElement(Button, props, children));
const openingTag = (markup: string) => markup.slice(0, markup.indexOf('>') + 1);
const classes = (node: Node) => String(node.props.className).split(/\s+/);

describe('the shared Button', () => {
  it('CONTROL-0BD8F245897C is a native button named by its label that calls onClick once per press', async () => {
    const onClick = vi.fn();
    const button = element({ onClick, children: 'Save changes' });
    expect(byName(button, 'Save changes', 'button')).toBe(button);
    expect(button.props.disabled).toBeFalsy();
    expect(nodes(button).filter((node) => node.type !== 'button')).toHaveLength(0);

    const markup = html({ onClick }, 'Save changes');
    expect(markup).toMatch(/^<button class="[^"]+">Save changes<\/button>$/);
    expect(openingTag(markup)).not.toContain('disabled=');

    expect(onClick).not.toHaveBeenCalled();
    await click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    await click(button);
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('is turned off for the browser, with no spinner, when the screen disables it', () => {
    const button = element({ disabled: true, onClick: vi.fn(), children: 'Add' });
    expect(button.props.disabled).toBe(true);
    expect(text(button)).toBe('Add');
    const markup = html({ disabled: true }, 'Add');
    // A browser does not dispatch a click to a button carrying `disabled`.
    expect(openingTag(markup)).toMatch(/^<button disabled="" class="/);
    expect(markup).not.toContain('<svg');
    expect(classes(button)).toEqual(expect.arrayContaining(['disabled:cursor-not-allowed', 'disabled:opacity-50']));
  });

  it('is turned off and shows a spinner in front of its label while loading', () => {
    const button = element({ loading: true, onClick: vi.fn(), children: 'Sign in' });
    expect(button.props.disabled).toBe(true);
    expect(text(button)).toBe('Sign in');
    // `loading` is the Button's own prop: it never reaches the DOM.
    expect(button.props).not.toHaveProperty('loading');

    const markup = html({ loading: true }, 'Sign in');
    expect(openingTag(markup)).toMatch(/^<button disabled="" class="/);
    expect(openingTag(markup)).not.toContain('loading=');
    const spinners = markup.match(/<svg[^>]*>/g) ?? [];
    expect(spinners).toHaveLength(1);
    expect(spinners[0]).toContain('animate-spin');
    expect(at(markup, '<svg')).toBeLessThan(at(markup, 'Sign in'));

    const idle = html({ loading: false }, 'Sign in');
    expect(idle).not.toContain('<svg');
    expect(openingTag(idle)).not.toContain('disabled=');
  });

  it('stays off when a caller both disables it and finishes loading', () => {
    expect(element({ disabled: true, loading: false, children: 'Pay' }).props.disabled).toBe(true);
    expect(element({ disabled: false, loading: true, children: 'Pay' }).props.disabled).toBe(true);
    expect(element({ disabled: false, loading: false, children: 'Pay' }).props.disabled).toBe(false);
  });

  it('is the brand-filled medium button unless a caller picks another look, and every look is different', () => {
    const plain = element({ children: 'Go' });
    expect(classes(plain)).toEqual(expect.arrayContaining(['bg-brand', 'text-brand-fg', 'h-11', 'px-5', 'focus-ring', '[@media(pointer:coarse)]:min-h-[44px]']));
    expect(plain.props).not.toHaveProperty('variant');
    expect(plain.props).not.toHaveProperty('size');
    expect(openingTag(html({ variant: 'danger', size: 'lg' }, 'Go'))).not.toMatch(/variant|size/);

    const fills = {
      primary: 'bg-brand', secondary: 'bg-elevated', outline: 'bg-transparent', ghost: 'bg-transparent', danger: 'bg-danger',
    } as const;
    const variants = ['primary', 'secondary', 'outline', 'ghost', 'danger'] as const;
    const looks = variants.map((variant) => {
      const node = element({ variant, children: 'Go' });
      expect(classes(node), variant).toContain(fills[variant]);
      return String(node.props.className);
    });
    expect(new Set(looks).size).toBe(5);
    expect(classes(element({ variant: 'danger', children: 'Delete' }))).toEqual(expect.arrayContaining(['bg-danger', 'text-danger-fg']));
    expect(classes(element({ variant: 'danger', children: 'Delete' }))).not.toContain('bg-brand');
    expect(classes(element({ variant: 'outline', children: 'Cancel' }))).toContain('border-border');
    expect(classes(element({ variant: 'ghost', children: 'Cancel' }))).not.toContain('border');

    const heights = { sm: 'h-9', md: 'h-11', lg: 'h-[3.25rem]', icon: 'h-10' } as const;
    const sizes = ['sm', 'md', 'lg', 'icon'] as const;
    const shapes = sizes.map((size) => {
      const node = element({ size, children: 'Go' });
      expect(classes(node), size).toContain(heights[size]);
      return String(node.props.className);
    });
    expect(new Set(shapes).size).toBe(4);
    expect(classes(element({ size: 'icon', children: 'x' }))).toEqual(expect.arrayContaining(['w-10', 'p-0']));
  });

  it("keeps a caller's own classes alongside its look", () => {
    const button = element({ className: 'w-full mt-4', children: 'Continue' });
    expect(classes(button)).toEqual(expect.arrayContaining(['w-full', 'mt-4', 'bg-brand', 'h-11']));
    expect(html({ className: 'w-full mt-4' }, 'Continue')).toMatch(/class="[^"]*\bw-full mt-4"/);
  });

  it('hands the browser the type, name, value and accessible name a caller gives it', () => {
    const submit = element({ type: 'submit', name: 'intent', value: 'archive', form: 'settings', children: 'Archive' });
    expect(submit.props.type).toBe('submit');
    expect(submit.props.name).toBe('intent');
    expect(submit.props.value).toBe('archive');
    expect(openingTag(html({ type: 'submit', name: 'intent', value: 'archive', form: 'settings' }, 'Archive')))
      .toMatch(/^<button (?=[^>]*type="submit")(?=[^>]*name="intent")(?=[^>]*value="archive")(?=[^>]*form="settings")/);
    expect(element({ type: 'button', children: 'Cancel' }).props.type).toBe('button');

    // An icon-only button is named by the aria-label its caller passes.
    const icon = element({ size: 'icon', 'aria-label': 'Close panel', title: 'Close panel', children: createElement('svg') });
    expect(byName(icon, 'Close panel', 'button')).toBe(icon);
    expect(openingTag(html({ size: 'icon', 'aria-label': 'Close panel' }))).toContain('aria-label="Close panel"');
  });

  it('hands other pointer and keyboard handlers through untouched', () => {
    const onKeyDown = vi.fn();
    const onFocus = vi.fn();
    const button = element({ onKeyDown, onFocus, children: 'Menu' });
    expect(button.props.onKeyDown).toBe(onKeyDown);
    expect(button.props.onFocus).toBe(onFocus);
  });

  it('gives a parent that asks for it a ref to the button itself', () => {
    const ref = createRef<HTMLButtonElement>();
    const button = element({ children: 'Open' }, ref);
    expect((button.props as { ref?: unknown }).ref).toBe(ref);
    expect(Button.displayName).toBe('Button');
  });
});
