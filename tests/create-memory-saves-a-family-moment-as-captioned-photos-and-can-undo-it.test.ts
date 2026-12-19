// components/memories/create-memory.tsx — the "Create memory" screen
// (/dashboard/memories/create). A parent picks photos (upload or camera), gives
// the moment a title and an optional note, and saves: each photo becomes a
// favorited, captioned family_photos row in the family-media bucket. The
// "Memory created!" screen then offers View memories, Create another, and an
// Undo that removes what was just saved.
//
// The REAL component, driven through tests/helpers/module-harness.tsx against
// an in-memory database and storage bucket. Only module boundaries are mocked:
// Supabase, the router, toasts, the camera (a browser device), telemetry.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, withFaults, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const io = vi.hoisted(() => ({
  push: [] as string[],
  refreshed: 0,
  // While set, every upload waits for it: the save is visibly in flight.
  gate: null as Promise<void> | null,
  // Every question useConfirm() was asked, in order.
  asked: [] as { title: string; body?: string; confirmLabel?: string }[],
  journey: { start: () => {}, step: () => {}, complete: (() => {}) as () => void, abandon: () => {} },
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => {
  const { clientFor } = await import('./helpers/module-harness');
  return {
    createClient: () => {
      const client = clientFor(h);
      return {
        ...client,
        storage: {
          from: (name: string) => {
            const bucket = client.storage.from(name);
            return {
              ...bucket,
              upload: async (path: string) => {
                if (io.gate) await io.gate;
                return bucket.upload(path);
              },
            };
          },
        },
      };
    },
  };
});
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness confirm, recording what it was asked.
vi.mock('@/components/ui/confirm', async () => {
  const { confirmModule } = await import('./helpers/module-harness');
  const ask = confirmModule(h).useConfirm();
  return { useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { io.asked.push(request); return ask(); } };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (href: string) => { io.push.push(href); }, refresh: () => { io.refreshed++; } }),
}));
// The camera needs getUserMedia; stand in a dialog that carries its two callbacks.
vi.mock('@/components/ui/camera-capture', async () => {
  const { createElement: el } = await import('react');
  return {
    CameraCapture: ({ onCapture, onClose }: { onCapture: (file: File) => void; onClose: () => void }) =>
      el('div', { role: 'dialog', 'aria-label': 'Camera', onCapture, onClose }),
  };
});
vi.mock('@/lib/analytics/use-journey', () => ({ useJourney: () => io.journey }));

const { CreateMemory } = await import('@/components/memories/create-memory');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
let db: InMemorySupabase;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.storage = { objects: new Map(), refused: new Set() };
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  io.push = []; io.refreshed = 0; io.gate = null; io.asked = [];
  io.journey.complete = vi.fn();
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => `blob:${(file as File).name}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const screen = () => render(h.hooks, createElement(CreateMemory));
const image = (name: string, size = 2048) => ({ name, type: 'image/jpeg', size }) as File;
const thumbnails = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'img').map((n) => n.props.src);
const filePicker = (tree: ReactNode) => {
  const found = nodes(tree).filter((n) => n.type === 'input' && n.props.type === 'file');
  expect(found).toHaveLength(1);
  return found[0];
};
/** The control a Field labels: the label element whose own text is `label`. */
function fieldFor(tree: ReactNode, label: string, tag: 'input' | 'textarea'): Node {
  const labels = nodes(tree).filter((n) => n.type === 'label' && text(n).trim() === label);
  expect(labels).toHaveLength(1);
  const controls = nodes(labels[0]).filter((n) => n.type === tag);
  expect(controls).toHaveLength(1);
  return controls[0];
}
function pick(...names: string[]) {
  const input = filePicker(screen());
  const target = { files: names.map((n) => image(n)), value: 'C:\\fakepath\\x.jpg' };
  (input.props.onChange as (e: unknown) => void)({ target });
  return target;
}
const saveButton = (tree: ReactNode, n: number) =>
  byName(tree, n > 1 ? t('createMemory.saveMemoryPhotos', { n }) : t('createMemory.saveMemory'), 'button');

async function savedMemory(names: string[], title = 'Beach day'): Promise<ReactNode> {
  pick(...names);
  change(fieldFor(screen(), t('createMemory.title'), 'input'), title);
  await click(saveButton(screen(), names.length));
  await settle();
  return screen();
}

describe('the Create memory screen', () => {
  it('CONTROL-77B5C1EC14E4 the back arrow is a named link back to the Memories timeline', () => {
    const tree = screen();
    const links = nodes(tree).filter((n) => n.type === 'a');
    expect(links).toHaveLength(1);
    const back = byName(tree, t('createMemory.backToMemories'), 'a');
    expect(back).toBe(links[0]);
    expect(back.props.href).toBe('/dashboard/memories');
  });

  it('CONTROL-D9495AA5FE51 the Upload tile opens the hidden image file picker', async () => {
    const tree = screen();
    const upload = byName(tree, t('createMemory.upload'), 'button');
    expect(upload.props.type).toBe('button');
    const input = filePicker(tree);
    const opened = vi.fn();
    (input.props.ref as { current: unknown }).current = { click: opened };
    await click(upload);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-B7C368AE4148 the file picker adds the chosen images as thumbnails, refuses non-images, and clears itself', () => {
    const input = filePicker(screen());
    expect(input.props.accept).toBe('image/*');
    expect(input.props.multiple).toBe(true);
    expect(has(screen(), t('createMemory.addAtLeastOnePhotoTo'))).toBe(true);

    const target = pick('one.jpg', 'two.jpg');
    expect(target.value).toBe('');
    const tree = screen();
    expect(thumbnails(tree)).toEqual(['blob:one.jpg', 'blob:two.jpg']);
    expect(has(tree, t('createMemory.addAtLeastOnePhotoTo'))).toBe(false);
    expect(allByName(tree, t('createMemory.removePhoto'), 'button')).toHaveLength(2);

    // A PDF is not a photo: nothing is added and the person is told why.
    (filePicker(screen()).props.onChange as (e: unknown) => void)({
      target: { files: [{ name: 'scan.pdf', type: 'application/pdf', size: 10 } as File], value: 'x' },
    });
    expect(h.toasts.error).toEqual([t('createMemory.pleaseChooseImageFiles')]);
    expect(thumbnails(screen())).toEqual(['blob:one.jpg', 'blob:two.jpg']);
  });

  it('CONTROL-D36D48428B9E the Remove photo button drops exactly that photo', async () => {
    pick('first.jpg', 'second.jpg');
    const removes = allByName(screen(), t('createMemory.removePhoto'), 'button');
    expect(removes).toHaveLength(2);
    expect(removes[0].props.type).toBe('button');
    await click(removes[0]);
    const tree = screen();
    expect(thumbnails(tree)).toEqual(['blob:second.jpg']);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first.jpg');
    expect(allByName(tree, t('createMemory.removePhoto'), 'button')).toHaveLength(1);
  });

  it('CONTROL-B8446FC74F81 the Take photo tile opens the camera', async () => {
    expect(nodes(screen()).some((n) => n.props.role === 'dialog')).toBe(false);
    const take = byName(screen(), t('createMemory.takePhoto'), 'button');
    expect(take.props.type).toBe('button');
    await click(take);
    expect(nodes(screen()).filter((n) => n.props.role === 'dialog')).toHaveLength(1);
  });

  it('CONTROL-4765A511020A the camera adds each captured shot as a photo and its close button dismisses it', async () => {
    await click(byName(screen(), t('createMemory.takePhoto'), 'button'));
    const camera = byName(screen(), 'Camera');
    (camera.props.onCapture as (f: File) => void)(image('shot-1.jpg'));
    (byName(screen(), 'Camera').props.onCapture as (f: File) => void)(image('shot-2.jpg'));
    expect(thumbnails(screen())).toEqual(['blob:shot-1.jpg', 'blob:shot-2.jpg']);

    (byName(screen(), 'Camera').props.onClose as () => void)();
    const tree = screen();
    expect(nodes(tree).some((n) => n.props.role === 'dialog')).toBe(false);
    expect(thumbnails(tree)).toEqual(['blob:shot-1.jpg', 'blob:shot-2.jpg']);
  });

  it('CONTROL-29CBBD9AA8D9 the Title field is labelled, capped at 120, and becomes the saved caption', async () => {
    const title = fieldFor(screen(), t('createMemory.title'), 'input');
    expect(title.props.id).toBe('field');
    expect(title.props.maxLength).toBe(120);
    expect(title.props.placeholder).toBe(t('createMemory.beachDayFirstStepsGrandma'));
    expect(title.props.value).toBe('');

    pick('lake.jpg');
    change(title, '  Lake trip  ');
    expect(fieldFor(screen(), t('createMemory.title'), 'input').props.value).toBe('  Lake trip  ');
    await click(saveButton(screen(), 1));

    expect(db.table('family_photos').map((r) => r.caption)).toEqual(['Lake trip']);
    expect(has(screen(), '“Lake trip” is saved to your family memories')).toBe(true);
  });

  it('CONTROL-73C7CCCCB8F6 the Note field is labelled, capped at 1000, and is folded into the caption after the title', async () => {
    const note = fieldFor(screen(), t('createMemory.noteOptional'), 'textarea');
    expect(note.props.id).toBe('field');
    expect(note.props.maxLength).toBe(1000);
    expect(note.props.placeholder).toBe(t('createMemory.whatMadeThisMomentSpecial'));

    pick('pool.jpg');
    change(fieldFor(screen(), t('createMemory.title'), 'input'), 'First swim');
    change(note, ' Grandma cheered from the side ');
    expect(fieldFor(screen(), t('createMemory.noteOptional'), 'textarea').props.value).toBe(' Grandma cheered from the side ');
    await click(saveButton(screen(), 1));

    expect(db.table('family_photos').map((r) => r.caption)).toEqual(['First swim — Grandma cheered from the side']);
  });

  it('CONTROL-552FAEB0F96B Save memory waits for a title and a photo, shows its progress while saving, then saves each photo as a favorite and shows the confirmation', async () => {
    expect(saveButton(screen(), 1).props.disabled).toBe(true);
    pick('a.jpg', 'b.jpg');
    // Photos without a title: still disabled. A blank title does not count.
    expect(saveButton(screen(), 2).props.disabled).toBe(true);
    change(fieldFor(screen(), t('createMemory.title'), 'input'), '   ');
    expect(saveButton(screen(), 2).props.disabled).toBe(true);
    change(fieldFor(screen(), t('createMemory.title'), 'input'), 'Picnic');
    const save = saveButton(screen(), 2);
    expect(save.props.disabled).toBe(false);
    expect(save.props.type).toBe('button');

    let open!: () => void;
    io.gate = new Promise<void>((resolve) => { open = resolve; });
    const running = (save.props.onClick as () => Promise<void>)();
    const busy = screen();
    const pending = byName(busy, t('createMemory.uploadingNOfTotal', { n: 1, total: 2 }), 'button');
    expect(pending.props.disabled).toBe(true);
    expect(has(busy, '0 of 2 uploaded')).toBe(true);
    expect(db.table('family_photos')).toHaveLength(0);

    io.gate = null;
    open();
    await running;
    await settle();

    const rows = db.table('family_photos');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({ family_id: h.app.familyId, uploaded_by: h.app.userId, caption: 'Picnic', is_favorite: true, media_type: 'image', size_bytes: 2048 });
    }
    expect([...(h.storage.objects.get('family-media') ?? [])]).toEqual(rows.map((r) => r.storage_path));
    const done = screen();
    expect(has(done, t('createMemory.memoryCreated'))).toBe(true);
    expect(has(done, '“Picnic” is saved to your family memories (2 photos).')).toBe(true);
    expect(thumbnails(done)).toEqual(['blob:a.jpg']);
    expect(io.journey.complete).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-552FAEB0F96B a refused save stays on the form with the error and the picks kept', async () => {
    // The row is refused (`.insert().select().single()` ends in a promise, so
    // the fault goes through withFaults, which consults it on that await).
    h.db = withFaults(db, (table, calls) =>
      (table === 'family_photos' && calls.some((c) => c.method === 'insert') ? { message: 'permission denied', code: '42501' } : null));
    const tree = await savedMemory(['kept.jpg']);
    expect(has(tree, t('createMemory.memoryCreated'))).toBe(false);
    expect(h.toasts.error.length).toBeGreaterThan(0);
    expect(db.table('family_photos')).toHaveLength(0);
    // The upload was rolled back, and the form still holds what was picked.
    expect([...(h.storage.objects.get('family-media') ?? [])]).toEqual([]);
    expect(thumbnails(tree)).toEqual(['blob:kept.jpg']);
    expect(fieldFor(tree, t('createMemory.title'), 'input').props.value).toBe('Beach day');
    expect(saveButton(tree, 1).props.disabled).toBe(false);
  });
});

describe('the Memory created screen', () => {
  it('CONTROL-C9721FB9BB76 View memories goes to the Memories timeline and refreshes it', async () => {
    const done = await savedMemory(['sun.jpg']);
    const view = byName(done, t('createMemory.viewMemories'), 'button');
    await click(view);
    expect(io.push).toEqual(['/dashboard/memories']);
    expect(io.refreshed).toBe(1);
  });

  it('CONTROL-1CC03DF8735E Create another clears the photos, title and note and returns to an empty form, keeping the saved memory', async () => {
    pick('one.jpg');
    change(fieldFor(screen(), t('createMemory.title'), 'input'), 'Zoo');
    change(fieldFor(screen(), t('createMemory.noteOptional'), 'textarea'), 'Penguins!');
    await click(saveButton(screen(), 1));
    await click(byName(screen(), t('createMemory.createAnother'), 'button'));

    const tree = screen();
    expect(has(tree, t('createMemory.memoryCreated'))).toBe(false);
    expect(has(tree, t('createMemory.createMemory'))).toBe(true);
    expect(thumbnails(tree)).toEqual([]);
    expect(fieldFor(tree, t('createMemory.title'), 'input').props.value).toBe('');
    expect(fieldFor(tree, t('createMemory.noteOptional'), 'textarea').props.value).toBe('');
    expect(saveButton(tree, 1).props.disabled).toBe(true);
    expect(db.table('family_photos')).toHaveLength(1);
  });

  it('CONTROL-F99B239F654B Undo removes the saved rows and files and returns to the form with what was picked', async () => {
    const done = await savedMemory(['x.jpg', 'y.jpg'], 'Snow day');
    expect(db.table('family_photos')).toHaveLength(2);
    const undo = byName(done, 'Undo — remove this memory', 'button');
    expect(undo.props.disabled).toBe(false);
    await click(undo);

    // It asked first, naming the memory, in the reader's language.
    expect(io.asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Snow day' }), body: t('confirm.cannotBeUndone'), confirmLabel: t('a11y.delete') }]);
    expect(db.table('family_photos')).toHaveLength(0);
    expect([...(h.storage.objects.get('family-media') ?? [])]).toEqual([]);
    expect(h.toasts.success).toEqual([t('createMemory.memoryUndoneNothingWasSaved')]);
    const tree = screen();
    expect(has(tree, t('createMemory.memoryCreated'))).toBe(false);
    expect(thumbnails(tree)).toEqual(['blob:x.jpg', 'blob:y.jpg']);
    expect(fieldFor(tree, t('createMemory.title'), 'input').props.value).toBe('Snow day');
  });

  it('CONTROL-F99B239F654B a refused Undo says so and keeps the memory and the Created screen', async () => {
    await savedMemory(['keep.jpg']);
    h.fault = (table, calls) => (table === 'family_photos' && calls.includes('delete') ? { message: 'permission denied', code: '42501' } : null);
    await click(byName(screen(), 'Undo — remove this memory', 'button'));

    expect(db.table('family_photos')).toHaveLength(1);
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.success).toEqual([]);
    const tree = screen();
    expect(has(tree, t('createMemory.memoryCreated'))).toBe(true);
    expect(byName(tree, 'Undo — remove this memory', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-F99B239F654B Undo asks first, and saying no keeps the memory, its files and the Created screen', async () => {
    await savedMemory(['stay.jpg'], 'Birthday');
    const objects = [...(h.storage.objects.get('family-media') ?? [])];
    expect(objects).toHaveLength(1);
    h.confirmAnswer = false;
    await click(byName(screen(), 'Undo — remove this memory', 'button'));

    expect(io.asked.map((r) => r.title)).toEqual([t('confirm.deleteNamed', { name: 'Birthday' })]);
    expect(db.table('family_photos')).toHaveLength(1);
    expect([...(h.storage.objects.get('family-media') ?? [])]).toEqual(objects);
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toEqual([]);
    const tree = screen();
    expect(has(tree, t('createMemory.memoryCreated'))).toBe(true);
    expect(byName(tree, 'Undo — remove this memory', 'button').props.disabled).toBe(false);
  });
});
