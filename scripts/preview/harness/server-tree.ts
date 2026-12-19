// Renders a tree that holds async server components, for a screen whose page
// is a server component that is pure given its props (it may call
// getTranslations(), which falls back to en-US here: shims/next-headers.ts).
//
// React in the browser cannot render an async component, so every element
// whose component is an `async function` is called here, awaited, and replaced
// by what it returned, recursively, also inside props that hold elements
// (children, slots, arrays or objects of sections). Client components are left
// as elements for React to render as usual.
//
//   element: () => resolveServerTree(<BubalyHome data={data} />)
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';

const AsyncFunction = (async () => {}).constructor;

function isAsyncComponent(type: unknown): type is (props: unknown) => Promise<ReactNode> {
  return typeof type === 'function' && type instanceof AsyncFunction;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

async function resolveValue(value: unknown, depth: number): Promise<unknown> {
  if (depth > 40) return value;
  if (isValidElement(value)) return resolveElement(value, depth + 1);
  if (Array.isArray(value)) {
    const out = await Promise.all(value.map((item) => resolveValue(item, depth + 1)));
    return out.some((item, i) => item !== value[i]) ? out : value;
  }
  if (isPlainObject(value)) {
    const entries = await Promise.all(Object.entries(value).map(async ([k, v]) => [k, await resolveValue(v, depth + 1)] as const));
    return entries.some(([k, v]) => v !== value[k]) ? Object.fromEntries(entries) : value;
  }
  return value;
}

async function resolveElement(element: ReactElement, depth: number): Promise<unknown> {
  if (isAsyncComponent(element.type)) {
    return resolveValue(await element.type(element.props), depth + 1);
  }
  const props = (element.props ?? {}) as Record<string, unknown>;
  const next = await resolveValue(props, depth + 1);
  return next === props ? element : cloneElement(element, next as Record<string, unknown>);
}

/** The tree with every async server component already rendered. */
export async function resolveServerTree(node: ReactNode): Promise<ReactElement> {
  return (await resolveValue(node, 0)) as ReactElement;
}
