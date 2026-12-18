// components/marketplace/photo-upload.tsx — the listing photo control the
// marketplace's new/edit listing dialog and the quick-post box both mount. An
// empty control offers "Add a photo" (which opens a hidden file input whose
// pick uploads to the public marketplace-photos bucket under the user's own
// folder) and "or paste a link" (which swaps in a URL field). A control with a
// photo shows it with a Remove button.
//
// The REAL PhotoUpload and the real storage helpers, rendered with
// tests/helpers/module-harness.tsx. Only the browser Supabase client (Storage,
// the network boundary), the toast and the locale provider are modelled.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { MARKETPLACE_PHOTOS_BUCKET } from '@/lib/storage/marketplace-photos';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const net = vi.hoisted(() => ({
  gate: null as Promise<void> | null,
  uploadError: null as { message: string } | null,
  uploads: [] as { bucket: string; path: string; options: unknown }[],
  asked: [] as { title: string; body?: string }[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { net.asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/lib/supabase/client', async () => {
  const { clientFor } = await import('./helpers/module-harness');
  return {
    createClient: () => {
      const client = clientFor(h);
      return {
        ...client,
        storage: {
          from: (bucket: string) => {
            const real = client.storage.from(bucket);
            return {
              ...real,
              upload: async (path: string, file: unknown, options: unknown) => {
                if (net.gate) await net.gate;
                if (net.uploadError) return { data: null, error: net.uploadError };
                net.uploads.push({ bucket, path, options });
                return real.upload(path);
              },
            };
          },
        },
      };
    },
  };
});

const { PhotoUpload } = await import('@/components/marketplace/photo-upload');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const USER_ID = '1a1a1a1a-0000-4000-8000-000000000001';
const PUBLIC = `https://project.supabase.invalid/storage/v1/object/public/${MARKETPLACE_PHOTOS_BUCKET}/`;

// The parent's state: the photo URL it holds, and the owned path it was told.
let value = '';
let onChange: ReturnType<typeof vi.fn<(url: string) => void>>;
let onOwnedPathChange: ReturnType<typeof vi.fn<(path: string | null) => void>>;

const screen = (): ReactNode => render(h.hooks, createElement(PhotoUpload, { value, onChange, onOwnedPathChange, userId: USER_ID }));
const stored = () => [...(h.storage.objects.get(MARKETPLACE_PHOTOS_BUCKET) ?? [])];
const preview = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'img' && node.props.alt === t('photoUpload.listingPhoto'));
const addButton = (tree: ReactNode) => byName(tree, new RegExp(t('photoUpload.addAPhoto')), 'button');
const fileInput = (tree: ReactNode) => {
  const found = nodes(tree).filter((node) => node.type === 'input' && node.props.type === 'file');
  expect(found).toHaveLength(1);
  return found[0];
};
const urlInputs = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'input' && node.props.type === 'url');

/** Pick a file in the browser's dialog: the input's change event. */
function choose(input: Node, file: File) {
  const currentTarget = { value: `C:\\fakepath\\${file.name}` };
  (input.props.onChange as (event: unknown) => void)({ target: { files: [file] }, currentTarget });
  return currentTarget;
}

const image = (name = 'Bike.PNG', type = 'image/png', bytes = 2048) => {
  const file = new File([new Uint8Array([137, 80, 78, 71])], name, { type });
  Object.defineProperty(file, 'size', { value: bytes });
  return file;
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.storage = { objects: new Map(), refused: new Set() };
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  net.gate = null;
  net.uploadError = null;
  net.uploads = [];
  net.asked = [];
  value = '';
  onChange = vi.fn((url: string) => { value = url; });
  onOwnedPathChange = vi.fn();
});

describe('the listing photo picker', () => {
  it('CONTROL-DE7503C7839A Add a photo opens the file picker, and is disabled while an upload runs', async () => {
    let tree = screen();
    const add = addButton(tree);
    expect(add.props.type).toBe('button');
    expect(text(add)).toContain(t('photoUpload.jpegPngWebpUpTo10'));
    expect(add.props.disabled).toBe(false);

    // The click opens the browser's dialog through the hidden input.
    const element = { click: vi.fn(), value: '' };
    (fileInput(tree).props.ref as { current: unknown }).current = element;
    await click(add);
    expect(element.click).toHaveBeenCalledTimes(1);

    // While the picked file uploads, the button is disabled and says so.
    let open!: () => void;
    net.gate = new Promise<void>((resolve) => { open = resolve; });
    choose(fileInput(tree), image());
    tree = screen();
    // The same button, now disabled, says the upload is running.
    const busy = byName(tree, /^Uploading…$/, 'button');
    expect(busy.props.disabled).toBe(true);
    expect(allByName(tree, new RegExp(t('photoUpload.addAPhoto')), 'button')).toHaveLength(0);
    open();
    await settle();
    await settle();
    tree = screen();
    // The upload landed: the photo replaces the button.
    expect(allByName(tree, new RegExp(t('photoUpload.addAPhoto')), 'button')).toHaveLength(0);
    expect(preview(tree)).toBeDefined();
  });

  it('CONTROL-9FCD73291C05 the hidden file input uploads a picked image to the user’s folder and shows it', async () => {
    let tree = screen();
    const input = fileInput(tree);
    expect(String(input.props.accept).split(',')).toEqual(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

    const target = choose(input, image('Bike.PNG'));
    // The input is cleared so the same file can be picked again.
    expect(target.value).toBe('');
    await settle();

    expect(net.uploads).toHaveLength(1);
    const [{ bucket, path, options }] = net.uploads;
    expect(bucket).toBe(MARKETPLACE_PHOTOS_BUCKET);
    expect(path.startsWith(`${USER_ID}/`)).toBe(true);
    expect(path.endsWith('.png')).toBe(true);
    expect(options).toMatchObject({ upsert: false });
    expect(stored()).toEqual([path]);
    expect(onChange).toHaveBeenCalledWith(`${PUBLIC}${path}`);
    expect(onOwnedPathChange).toHaveBeenCalledWith(path);
    expect(h.toasts.error).toEqual([]);

    tree = screen();
    expect(preview(tree)?.props.src).toBe(`${PUBLIC}${path}`);
    expect(byName(tree, new RegExp(t('photoUpload.remove')), 'button')).toBeDefined();
  });

  it('CONTROL-9FCD73291C05 the file input refuses a non-image and an image over 10 MB, and says when the upload fails', async () => {
    let tree = screen();
    choose(fileInput(tree), image('notes.pdf', 'application/pdf'));
    await settle();
    expect(h.toasts.error).toEqual([t('photoUpload.pleaseChooseAJpegPng')]);

    choose(fileInput(tree), image('huge.jpg', 'image/jpeg', 10 * 1024 * 1024 + 1));
    await settle();
    expect(h.toasts.error).toEqual([t('photoUpload.pleaseChooseAJpegPng'), t('photoUpload.thatImageIsOver10')]);
    expect(net.uploads).toEqual([]);

    net.uploadError = { message: 'bucket full' };
    choose(fileInput(tree), image('ok.webp', 'image/webp'));
    await settle();
    expect(h.toasts.error.at(-1)).toBe(t('photoUpload.uploadFailedPleaseTryAgain'));
    expect(onChange).not.toHaveBeenCalled();
    expect(stored()).toEqual([]);
    tree = screen();
    expect(preview(tree)).toBeUndefined();
    expect(addButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-8D4702589428 Remove deletes the photo this picker uploaded and puts Add a photo back', async () => {
    let tree = screen();
    choose(fileInput(tree), image());
    await settle();
    const [path] = stored();
    tree = screen();

    const remove = byName(tree, new RegExp(t('photoUpload.remove')), 'button');
    expect(remove.props.type).toBe('button');
    await click(remove);

    expect(stored()).toEqual([]);
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(onOwnedPathChange).toHaveBeenLastCalledWith(null);
    expect(path).toBeTruthy();
    tree = screen();
    expect(preview(tree)).toBeUndefined();
    expect(addButton(tree)).toBeDefined();
  });

  it('CONTROL-8D4702589428 Remove asks before it deletes an uploaded photo, and a decline keeps it', async () => {
    let tree = screen();
    choose(fileInput(tree), image());
    await settle();
    const [path] = stored();
    tree = screen();

    h.confirmAnswer = false;
    await click(byName(tree, new RegExp(t('photoUpload.remove')), 'button'));
    expect(net.asked).toEqual([{ title: t('confirm.removeNamed', { name: t('photoUpload.listingPhoto') }), body: t('confirm.cannotBeUndone') }]);
    expect(stored()).toEqual([path]);
    expect(onChange).not.toHaveBeenCalledWith('');
    tree = screen();
    expect(preview(tree)?.props.src).toBe(`${PUBLIC}${path}`);

    h.confirmAnswer = true;
    await click(byName(tree, new RegExp(t('photoUpload.remove')), 'button'));
    expect(net.asked).toHaveLength(2);
    expect(stored()).toEqual([]);
    tree = screen();
    expect(preview(tree)).toBeUndefined();
  });

  it('CONTROL-8D4702589428 Remove on a saved listing’s photo clears the field and leaves the stored photo until the listing is saved', async () => {
    // The edit dialog hands the picker the listing's saved photo; this picker
    // did not upload it.
    const saved = `${USER_ID}/saved-bike.png`;
    h.storage.objects.set(MARKETPLACE_PHOTOS_BUCKET, new Set([saved]));
    value = `${PUBLIC}${saved}`;
    let tree = screen();
    expect(preview(tree)?.props.src).toBe(value);

    await click(byName(tree, new RegExp(t('photoUpload.remove')), 'button'));
    expect(onChange).toHaveBeenCalledWith('');
    // A Cancel of the edit must leave the listing's photo intact.
    expect(stored()).toEqual([saved]);
    expect(h.toasts.error).toEqual([]);
    tree = screen();
    expect(preview(tree)).toBeUndefined();
    expect(addButton(tree)).toBeDefined();
  });

  it('CONTROL-8D4702589428 a Remove storage refuses keeps the photo on screen and says it could not be removed', async () => {
    let tree = screen();
    choose(fileInput(tree), image());
    await settle();
    const [path] = stored();
    h.storage.refused.add(path);
    tree = screen();

    await click(byName(tree, new RegExp(t('photoUpload.remove')), 'button'));
    expect(h.toasts.error).toEqual([t('photoUpload.thePhotoCouldNotBe')]);
    expect(stored()).toEqual([path]);
    expect(onChange).not.toHaveBeenCalledWith('');
    tree = screen();
    expect(preview(tree)?.props.src).toBe(`${PUBLIC}${path}`);
  });

  it('CONTROL-8D4702589428 Remove of a pasted link only clears the field', async () => {
    value = 'https://images.example/lamp.jpg';
    let tree = screen();
    expect(preview(tree)?.props.src).toBe(value);
    await click(byName(tree, new RegExp(t('photoUpload.remove')), 'button'));
    expect(onChange).toHaveBeenCalledWith('');
    expect(h.toasts.error).toEqual([]);
    tree = screen();
    expect(preview(tree)).toBeUndefined();
  });

  it('CONTROL-1F72787D2865 or paste a link swaps the button for a URL field', async () => {
    let tree = screen();
    expect(urlInputs(tree)).toHaveLength(0);
    const link = byName(tree, t('photoUpload.orPasteALink'), 'button');
    expect(link.props.type).toBe('button');
    await click(link);
    tree = screen();
    expect(urlInputs(tree)).toHaveLength(1);
    expect(allByName(tree, t('photoUpload.orPasteALink'), 'button')).toHaveLength(0);
  });

  it('CONTROL-9839E0D3BAB7 a link pasted into the URL field becomes the photo', async () => {
    let tree = screen();
    await click(byName(tree, t('photoUpload.orPasteALink'), 'button'));
    tree = screen();
    const [field] = urlInputs(tree);
    expect(field.props.placeholder).toBe(t('photoUpload.orPasteAnImageUrlHttps'));
    expect(field.props.autoFocus).toBe(true);

    (field.props.onChange as (event: unknown) => void)({ target: { value: 'https://images.example/sofa.jpg' } });
    expect(onChange).toHaveBeenCalledWith('https://images.example/sofa.jpg');
    tree = screen();
    expect(preview(tree)?.props.src).toBe('https://images.example/sofa.jpg');
    // Nothing was uploaded for a link.
    expect(net.uploads).toEqual([]);
    expect(onOwnedPathChange).not.toHaveBeenCalled();
  });

  it('CONTROL-9839E0D3BAB7 a link typed one character at a time stays in the URL field until it is whole', async () => {
    let tree = screen();
    await click(byName(tree, t('photoUpload.orPasteALink'), 'button'));
    const typed = 'https://images.example/desk.jpg';
    for (const length of [1, 9, typed.length]) {
      tree = screen();
      const fields = urlInputs(tree);
      expect(fields, `the URL field after ${length - 1} characters`).toHaveLength(1);
      (fields[0].props.onChange as (event: unknown) => void)({ target: { value: typed.slice(0, length) } });
    }
    expect(onChange).toHaveBeenLastCalledWith(typed);
    tree = screen();
    // The field keeps what was typed, and the whole link is the photo.
    expect(urlInputs(tree)).toHaveLength(1);
    expect(urlInputs(tree)[0].props.value).toBe(typed);
    expect(preview(tree)?.props.src).toBe(typed);
  });

  it('CONTROL-9839E0D3BAB7 half a typed link shows no broken photo', async () => {
    let tree = screen();
    await click(byName(tree, t('photoUpload.orPasteALink'), 'button'));
    tree = screen();
    (urlInputs(tree)[0].props.onChange as (event: unknown) => void)({ target: { value: 'h' } });
    tree = screen();
    expect(preview(tree)).toBeUndefined();
    expect(urlInputs(tree)).toHaveLength(1);
  });
});
