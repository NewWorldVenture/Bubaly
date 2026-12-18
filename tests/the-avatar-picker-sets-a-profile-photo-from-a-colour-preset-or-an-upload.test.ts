// components/ui/avatar-picker.tsx — the profile-photo picker the settings
// profile form and the onboarding wizard both mount. It carries the chosen
// avatar URL in a hidden form field, offers twelve colour presets, a remove
// button, and an upload button that opens a hidden file input whose upload goes
// to the public "avatars" bucket under the signed-in user's own folder.
//
// The real AvatarPicker and the real uploadAvatar, rendered with
// tests/helpers/module-harness.tsx. Only the browser Supabase client (auth and
// Storage, the network boundary) is modelled.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, form, has, nodes, render, settle, submit, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const net = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  uploads: [] as { bucket: string; path: string; contentType?: string }[],
  uploadError: null as { message: string } | null,
  gate: null as Promise<void> | null,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: net.user }, error: null }) },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, _file: unknown, options?: { contentType?: string }) => {
          if (net.gate) await net.gate;
          if (net.uploadError) return { data: null, error: net.uploadError };
          net.uploads.push({ bucket, path, contentType: options?.contentType });
          return { data: { path }, error: null };
        },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://project.supabase.invalid/storage/v1/object/public/${bucket}/${path}` } }),
      }),
    },
  }),
}));

const { AvatarPicker } = await import('@/components/ui/avatar-picker');

type Props = { name?: string; defaultValue?: string; displayName?: string; onChange?: (url: string) => void };
let submitted: (string | null)[] = [];
let fieldName = 'avatarUrl';

/** The picker inside a form, as the settings profile form mounts it. */
function page(props: Props = {}): ReactNode {
  fieldName = props.name ?? 'avatarUrl';
  return render(h.hooks, createElement('form', {
    onSubmit: (event: { preventDefault(): void; currentTarget: HTMLFormElement }) => {
      event.preventDefault();
      submitted.push(new FormData(event.currentTarget).get(fieldName) as string | null);
    },
  }, createElement(AvatarPicker, props)));
}

const hiddenField = (tree: ReactNode) => {
  const hidden = nodes(tree).filter((node) => node.type === 'input' && node.props.type === 'hidden');
  expect(hidden).toHaveLength(1);
  return hidden[0];
};
const fileInput = (tree: ReactNode) => {
  const files = nodes(tree).filter((node) => node.type === 'input' && node.props.type === 'file');
  expect(files).toHaveLength(1);
  return files[0];
};
const preview = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'img' && node.props.alt === 'Your avatar');
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert');

/** Attach a fake DOM node to the file input's ref, as React would on mount. */
function attachFileInput(tree: ReactNode) {
  const element = { click: vi.fn(), value: 'C:\\fakepath\\me.png' };
  (fileInput(tree).props.ref as { current: unknown }).current = element;
  return element;
}

/** Pick a file in the browser's dialog: the input's change event. */
function choose(input: Node, file: File | undefined) {
  const handler = input.props.onChange as (event: unknown) => Promise<void>;
  return handler({ target: { files: file ? [file] : [] } });
}

const png = (bytes = 1024, name = 'Me.PNG', type = 'image/png') => {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: bytes });
  return file;
};

const presetUrl = (tree: ReactNode, color: string) =>
  (nodes(byName(tree, `${color} avatar`, 'button')).find((node) => node.type === 'img') as Node).props.src as string;

beforeEach(() => {
  resetHookSlots(h.hooks);
  submitted = [];
  net.user = { id: 'user-1' };
  net.uploads = [];
  net.uploadError = null;
  net.gate = null;
});

describe('the avatar picker', () => {
  it('CONTROL-1B48E8862CB6 the hidden field submits the avatar the picker shows, under the name the form gave it', async () => {
    const start = 'https://project.supabase.invalid/storage/v1/object/public/avatars/user-1/old.png';
    let tree = page({ name: 'profileAvatar', defaultValue: start, displayName: 'Ada Lovelace' });
    const hidden = hiddenField(tree);
    expect(hidden.props.name).toBe('profileAvatar');
    expect(hidden.props.value).toBe(start);
    expect(preview(tree)?.props.src).toBe(start);

    await submit(form(tree));
    expect(submitted).toEqual([start]);

    // A preset the user picks is what the form submits next — a value no fallback produces.
    await click(byName(tree, 'Indigo avatar', 'button'));
    tree = page({ name: 'profileAvatar', defaultValue: start, displayName: 'Ada Lovelace' });
    const indigo = presetUrl(tree, 'Indigo');
    expect(indigo).toMatch(/^data:image\/svg\+xml,/);
    expect(hiddenField(tree).props.value).toBe(indigo);
    await submit(form(tree));
    expect(submitted).toEqual([start, indigo]);

    // Default name when the form gives none.
    resetHookSlots(h.hooks);
    expect(hiddenField(page()).props.name).toBe('avatarUrl');
  });

  it('CONTROL-D5B0029D7585 Remove avatar clears the photo, falls back to the initials, and submits an empty avatar', async () => {
    const onChange = vi.fn();
    const start = 'https://project.supabase.invalid/storage/v1/object/public/avatars/user-1/old.png';
    const props = { defaultValue: start, displayName: 'Ada Lovelace', onChange };
    let tree = page(props);
    const remove = byName(tree, 'Remove avatar', 'button');
    expect(remove.props.type).toBe('button');
    expect(preview(tree)).toBeDefined();

    await click(remove);
    tree = page(props);
    expect(onChange).toHaveBeenCalledWith('');
    expect(hiddenField(tree).props.value).toBe('');
    expect(preview(tree)).toBeUndefined();
    expect(has(tree, 'AL')).toBe(true);
    // Nothing left to remove: the button goes with the photo.
    expect(allByName(tree, 'Remove avatar', 'button')).toHaveLength(0);
    await submit(form(tree));
    expect(submitted).toEqual(['']);

    // With no name either, the preview shows a question mark.
    resetHookSlots(h.hooks);
    tree = page({ defaultValue: start, onChange });
    await click(byName(tree, 'Remove avatar', 'button'));
    tree = page({ defaultValue: start, onChange });
    expect(has(tree, '?')).toBe(true);
  });

  it('CONTROL-8785511D28E6 a colour preset button selects that colour, marks only it pressed, and shows it as the preview', async () => {
    const onChange = vi.fn();
    const props = { displayName: 'Ada Lovelace', onChange };
    let tree = page(props);
    expect(preview(tree)).toBeUndefined();
    expect(has(tree, 'AL')).toBe(true);

    const presets = allByName(tree, / avatar$/, 'button');
    expect(presets.map((node) => node.props['aria-label'])).toEqual([
      'Violet avatar', 'Indigo avatar', 'Blue avatar', 'Cyan avatar', 'Teal avatar', 'Green avatar',
      'Amber avatar', 'Orange avatar', 'Red avatar', 'Pink avatar', 'Rose avatar', 'Slate avatar',
    ]);
    expect(presets.map((node) => [node.props.type, node.props['aria-pressed']])).toEqual(Array(12).fill(['button', false]));
    expect(new Set(presets.map((node) => presetUrl(tree, (node.props['aria-label'] as string).replace(/ avatar$/, '')))).size).toBe(12);

    await click(byName(tree, 'Teal avatar', 'button'));
    tree = page(props);
    const teal = presetUrl(tree, 'Teal');
    expect(onChange).toHaveBeenLastCalledWith(teal);
    expect(byName(tree, 'Teal avatar', 'button').props['aria-pressed']).toBe(true);
    expect(allByName(tree, / avatar$/, 'button').filter((node) => node.props['aria-pressed'] === true)).toHaveLength(1);
    expect(preview(tree)?.props.src).toBe(teal);
    expect(hiddenField(tree).props.value).toBe(teal);

    // Picking a different colour moves the selection.
    await click(byName(tree, 'Rose avatar', 'button'));
    tree = page(props);
    const rose = presetUrl(tree, 'Rose');
    expect(rose).not.toBe(teal);
    expect(byName(tree, 'Rose avatar', 'button').props['aria-pressed']).toBe(true);
    expect(byName(tree, 'Teal avatar', 'button').props['aria-pressed']).toBe(false);
    expect(hiddenField(tree).props.value).toBe(rose);
    expect(onChange).toHaveBeenLastCalledWith(rose);
  });

  it('CONTROL-B260505D9ADE the upload button opens the file dialog, and is disabled and named Uploading while a photo uploads', async () => {
    let tree = page({ displayName: 'Ada' });
    const upload = byName(tree, 'Upload your own photo', 'button');
    expect(upload.props.type).toBe('button');
    expect(upload.props.disabled).toBe(false);
    const element = attachFileInput(tree);

    await click(upload);
    expect(element.click).toHaveBeenCalledTimes(1);

    let release!: () => void;
    net.gate = new Promise<void>((resolve) => { release = resolve; });
    const running = choose(fileInput(tree), png());
    await settle();
    tree = page({ displayName: 'Ada' });
    const busy = byName(tree, 'Uploading…', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(allByName(tree, 'Upload your own photo', 'button')).toHaveLength(0);

    release();
    await running;
    tree = page({ displayName: 'Ada' });
    expect(byName(tree, 'Upload your own photo', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-E9D69122A434 choosing an image uploads it to the user\'s own avatars folder and makes it the avatar; a refused or invalid upload shows why and keeps the old one', async () => {
    const onChange = vi.fn();
    const props = { displayName: 'Ada', onChange };
    let tree = page(props);
    const input = fileInput(tree);
    expect(input.props.accept).toBe('image/jpeg,image/png,image/webp,image/gif,image/avif');
    const element = attachFileInput(tree);

    await choose(input, png());
    tree = page(props);
    expect(net.uploads).toHaveLength(1);
    const [upload] = net.uploads;
    expect(upload.bucket).toBe('avatars');
    expect(upload.contentType).toBe('image/png');
    expect(upload.path).toMatch(/^user-1\/[0-9a-z-]+\.png$/);
    const url = `https://project.supabase.invalid/storage/v1/object/public/avatars/${upload.path}`;
    expect(hiddenField(tree).props.value).toBe(url);
    expect(preview(tree)?.props.src).toBe(url);
    expect(onChange).toHaveBeenLastCalledWith(url);
    expect(alerts(tree)).toHaveLength(0);
    // The input is cleared so the same file can be chosen again.
    expect(element.value).toBe('');
    await submit(form(tree));
    expect(submitted).toEqual([url]);

    // Too large: refused before any upload, the reason on screen, the avatar kept.
    await choose(fileInput(tree), png(6 * 1024 * 1024));
    tree = page(props);
    expect(net.uploads).toHaveLength(1);
    expect(alerts(tree).map((node) => node.props.children)).toEqual(['Max file size is 5 MB']);
    expect(hiddenField(tree).props.value).toBe(url);

    // Storage refuses the write (RLS): the friendly permission sentence.
    net.uploadError = { message: 'new row violates row-level security policy' };
    await choose(fileInput(tree), png());
    tree = page(props);
    expect(alerts(tree).map((node) => node.props.children)).toEqual([
      "You don't have permission to do that. Ask a family admin if you think this is a mistake.",
    ]);
    expect(hiddenField(tree).props.value).toBe(url);
    expect(byName(tree, 'Upload your own photo', 'button').props.disabled).toBe(false);

    // Signed out: says so.
    net.uploadError = null;
    net.user = null;
    await choose(fileInput(tree), png());
    tree = page(props);
    expect(alerts(tree).map((node) => node.props.children)).toEqual(['Not signed in']);
    expect(net.uploads).toHaveLength(1);

    // A later good upload clears the error.
    net.user = { id: 'user-1' };
    await choose(fileInput(tree), png(2048, 'second.webp', 'image/webp'));
    tree = page(props);
    expect(alerts(tree)).toHaveLength(0);
    expect(net.uploads).toHaveLength(2);
    expect(hiddenField(tree).props.value).toMatch(/\/avatars\/user-1\/[0-9a-z-]+\.webp$/);

    // Cancelling the dialog (no file) changes nothing.
    const before = hiddenField(tree).props.value;
    await choose(fileInput(tree), undefined);
    tree = page(props);
    expect(net.uploads).toHaveLength(2);
    expect(hiddenField(tree).props.value).toBe(before);
  });
});
