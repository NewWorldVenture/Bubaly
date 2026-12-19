// The phone app's shared text field (mobile/src/components/Field.tsx), which
// the sign-in screen, the assistant composer and the grocery "add" box use.
//
// The real Field and the real AppText are rendered; only react-native (no
// native runtime here) and the theme hook are replaced. The field is
// stateless, so a "render" is calling it and expanding the function
// components it returns into a plain element tree.
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const mobileRequire = createRequire(new URL('../mobile/package.json', import.meta.url));
const resolveNative = (name: string) => { try { return mobileRequire.resolve(name); } catch { return name; } };
vi.doMock(resolveNative('react-native'), () => ({ View: 'View', Text: 'Text', TextInput: 'TextInput' }));
const colors = { muted: 'muted-grey', brandText: 'brand-ink', danger: 'danger-red', borderInput: 'input-border', surface: 'surface', fg: 'ink' };
vi.doMock('../mobile/src/theme/theme', () => ({
  useTheme: () => ({
    colors,
    radius: { lg: 14 },
    spacing: [0, 4, 8, 12, 16, 20],
    layout: { touchTarget: 44 },
    font: { size: { xs: 11, sm: 13, base: 16, lg: 18, '2xl': 24, '3xl': 30 }, weight: { regular: '400', medium: '500', semibold: '600', bold: '700' } },
  }),
}));

// Dynamic import keeps the native app out of the web TS project.
const fieldModule = '../mobile/src/components/Field';
const { Field } = await import(fieldModule) as { Field: (props: Record<string, unknown>) => unknown };

type El = { type: unknown; props: Record<string, unknown> };
function expand(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(expand);
  if (!value || typeof value !== 'object' || !('props' in value)) return value;
  const el = value as El;
  if (typeof el.type === 'function') return expand((el.type as (p: Record<string, unknown>) => unknown)(el.props));
  return { type: el.type, props: { ...el.props, children: expand(el.props.children) } };
}
function flat(value: unknown): El[] {
  if (Array.isArray(value)) return value.flatMap(flat);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const el = value as El; return [el, ...flat(el.props.children)];
}
const render = (props: Record<string, unknown>) => flat(expand(Field(props)));
const input = (tree: El[]) => { const found = tree.filter(el => el.type === 'TextInput'); expect(found).toHaveLength(1); return found[0]; };
const texts = (tree: El[]) => tree.filter(el => el.type === 'Text');
const styleOf = (el: El) => Object.assign({}, ...(el.props.style as unknown[]).flat().filter(Boolean)) as Record<string, unknown>;

describe('the phone text field', () => {
  it('the text input is named by its visible label, passes typing and submit through, and shows the label above it', () => {
    const onChangeText = vi.fn(); const onSubmitEditing = vi.fn();
    const tree = render({ label: 'Email', value: 'kim@example.org', onChangeText, onSubmitEditing, placeholder: 'you@example.com', keyboardType: 'email-address' });
    const field = input(tree);
    expect(field.props.accessibilityLabel).toBe('Email');
    expect(field.props.value).toBe('kim@example.org');
    expect(field.props.placeholder).toBe('you@example.com');
    expect(field.props.keyboardType).toBe('email-address');
    expect(field.props.placeholderTextColor).toBe('muted-grey');
    expect(field.props.selectionColor).toBe('brand-ink');
    // The label is the only Text before the input and reads "Email".
    expect(texts(tree).map(t => t.props.children)).toEqual(['Email']);
    // The user types, then presses the return key.
    (field.props.onChangeText as (v: string) => void)('kim.lee@example.org');
    expect(onChangeText).toHaveBeenCalledWith('kim.lee@example.org');
    (field.props.onSubmitEditing as () => void)();
    expect(onSubmitEditing).toHaveBeenCalledTimes(1);
    // Without an error the boundary is the 3:1 input border, not the danger colour.
    expect(styleOf(field)).toMatchObject({ borderColor: 'input-border', borderWidth: 1, minHeight: 48, color: 'ink', backgroundColor: 'surface' });
  });

  it('the text input keeps a caller-given accessible name when it has no visible label', () => {
    const onChangeText = vi.fn();
    const tree = render({ placeholder: 'Add an item…', accessibilityLabel: 'New grocery item', value: '', onChangeText, editable: false });
    const field = input(tree);
    expect(field.props.accessibilityLabel).toBe('New grocery item');
    expect(field.props.editable).toBe(false);
    expect(texts(tree)).toHaveLength(0);
    (field.props.onChangeText as (v: string) => void)('oat milk');
    expect(onChangeText).toHaveBeenCalledWith('oat milk');
  });

  it('the text input shows its error under it and turns its border to the danger colour', () => {
    const tree = render({ label: 'Password', value: 'hunter22', secureTextEntry: true, error: 'Invalid login credentials' });
    const field = input(tree);
    expect(field.props.secureTextEntry).toBe(true);
    expect(styleOf(field).borderColor).toBe('danger-red');
    const shown = texts(tree).map(t => t.props.children);
    expect(shown).toEqual(['Password', 'Invalid login credentials']);
    const message = texts(tree)[1];
    expect(styleOf(message).color).toBe('danger-red');
    // A caller's own style is layered over the field's, not dropped.
    const styled = input(render({ label: 'Note', style: { minHeight: 120 } }));
    expect(styleOf(styled).minHeight).toBe(120);
  });

  it('the text input announces its error to screen readers when it appears', () => {
    const tree = render({ label: 'Password', value: 'hunter22', error: 'Invalid login credentials' });
    const message = texts(tree).find(t => t.props.children === 'Invalid login credentials')!;
    expect(message.props.accessibilityRole).toBe('alert');
    expect(message.props.accessibilityLiveRegion).toBe('polite');
    // The label is not an alert.
    expect(texts(tree).find(t => t.props.children === 'Password')!.props.accessibilityRole).toBeUndefined();
  });

  it('the text input shows no error line and the normal border once the error clears', () => {
    const tree = render({ label: 'Password', value: '', error: null });
    expect(texts(tree).map(t => t.props.children)).toEqual(['Password']);
    expect(styleOf(input(tree)).borderColor).toBe('input-border');
  });
});
