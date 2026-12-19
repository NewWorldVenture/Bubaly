// app/(app)/kids/submit/[assignmentId]/submit-form.tsx — the form a child sends
// chore proof with. It has a proof picker (photo, video, or before-and-after
// photos, per the chore's proof kind; none at all for a chore that needs no
// proof), a note box and a submit button. The chosen files go straight to the
// child's own folder of the chore-proof bucket, and submitProofAction receives
// only their paths and the note. Every control is driven the way the child
// would: pick files, type a note, press the button; and the outcome is read
// from the screen and from what reached Storage and the action.
//
// The REAL SubmitProofForm, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server action, the router, the
// browser Supabase client (Storage), the reference-checked release helper and
// the locale provider. lib/chores/proof-submit and lib/chores/proof-media are
// real.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
// useTransition with a real pending flag: true from `start` until the work it
// started settles, as React reports it.
const io = vi.hoisted(() => ({
  pending: false,
  submit: null as unknown as Mock<(fd: FormData) => Promise<{ ok: boolean; error?: string }>>,
  upload: null as unknown as Mock<(path: string, file: File, options: unknown) => Promise<{ data: unknown; error: unknown }>>,
  release: null as unknown as Mock<(client: unknown, familyId: string, paths: string[]) => Promise<unknown>>,
  push: null as unknown as Mock<(href: string) => void>,
  buckets: [] as string[],
}));

vi.mock('react', async (original) => {
  const slots = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return {
    ...slots,
    useTransition: () => [io.pending, (run: () => unknown) => {
      io.pending = true;
      void Promise.resolve(run()).finally(() => { io.pending = false; });
    }],
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: (href: string) => io.push(href) }) }));
vi.mock('@/app/(app)/missions/actions', () => ({ submitProofAction: (fd: FormData) => io.submit(fd) }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    storage: {
      from: (bucket: string) => {
        io.buckets.push(bucket);
        return { upload: (path: string, file: File, options: unknown) => io.upload(path, file, options) };
      },
    },
  }),
}));
vi.mock('@/lib/chores/proof-cleanup', () => ({
  releaseUnreferencedProof: (client: unknown, familyId: string, paths: string[]) => io.release(client, familyId, paths),
}));

const { SubmitProofForm } = await import('@/app/(app)/kids/submit/[assignmentId]/submit-form');

const ASSIGNMENT = '5a5a5a5a-1111-4111-8111-000000000001';
const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
const KID = '7e7e7e7e-2222-4222-8222-000000000002';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const pathOf = (name: string) => new RegExp(`^${FAMILY}/${KID}/${UUID}-${name.replace('.', '\\.')}$`);

function photo(name: string, type = 'image/jpeg', size = 2048): File {
  const file = new File([new Uint8Array(Math.min(size, 16))], name, { type });
  if (size > 16) Object.defineProperty(file, 'size', { value: size });
  return file;
}

function screen(proofKind = 'photo'): ReactNode {
  return render(h.hooks, createElement(SubmitProofForm, { assignmentId: ASSIGNMENT, proofKind, familyId: FAMILY, memberId: KID }));
}

const all = (tree: ReactNode, type: string) => nodes(tree).filter((node) => node.type === type);
const theForm = (tree: ReactNode) => { const forms = all(tree, 'form'); expect(forms).toHaveLength(1); return forms[0]; };

/** The label whose own caption is `caption`, and the one field of `type` inside it. */
function labelled(tree: ReactNode, caption: string, type: string): { label: Node; field: Node } {
  const labels = all(tree, 'label').filter((label) => text(all(label, 'span')[0]) === caption);
  expect(labels).toHaveLength(1);
  const fields = all(labels[0], type);
  expect(fields).toHaveLength(1);
  return { label: labels[0], field: fields[0] };
}

function submitButton(tree: ReactNode): Node {
  const buttons = all(tree, 'button');
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

/** Pick files in a file input, as the browser's change event delivers them. */
function pick(input: Node, files: File[]): void {
  (input.props.onChange as (event: unknown) => void)({ target: { files } });
}

let prevented = 0;
/**
 * Submit the way the browser does: `new FormData(form)` holds what each named
 * field holds now. `fields` is keyed by the name of an element the test
 * located; a FormData built with no form (the attempt's own) is the real one.
 */
async function press(formNode: Node, fields: Record<string, string | File[]>): Promise<void> {
  const fake = {
    get: (key: string) => { const v = fields[key]; return v === undefined ? null : Array.isArray(v) ? (v[0] ?? null) : v; },
    getAll: (key: string) => { const v = fields[key]; return v === undefined ? [] : Array.isArray(v) ? v : [v]; },
  };
  const Real = globalThis.FormData;
  globalThis.FormData = function FormData(this: unknown, formElement?: unknown) {
    return formElement === undefined ? new Real() : fake;
  } as unknown as typeof globalThis.FormData;
  try {
    (formNode.props.onSubmit as (event: unknown) => void)({ preventDefault() { prevented += 1; }, currentTarget: {} });
  } finally {
    globalThis.FormData = Real;
  }
}

const flush = async () => { await vi.advanceTimersByTimeAsync(0); };
const sentForm = (): FormData => io.submit.mock.calls.at(-1)![0] as FormData;

beforeEach(() => {
  vi.useFakeTimers();
  resetHookSlots(h.hooks);
  io.pending = false;
  io.buckets = [];
  io.submit = vi.fn(async () => ({ ok: true }));
  io.upload = vi.fn(async () => ({ data: {}, error: null }));
  io.release = vi.fn(async () => undefined);
  io.push = vi.fn();
  prevented = 0;
});
afterEach(() => { vi.useRealTimers(); });

describe('a child sends chore proof', () => {
  it('CONTROL-8B4789817BE5 submitting the form uploads each photo to the child’s own proof folder, sends only the paths, shows Sent and returns to /kids', async () => {
    let tree = screen('photo');
    const form = theForm(tree);
    const { field: media } = labelled(tree, 'Your proof', 'input');
    const { field: note } = labelled(tree, 'Add a note (optional)', 'textarea');
    pick(media, [photo('bed.jpg')]);
    await press(form, { [media.props.name as string]: [photo('bed.jpg')], [note.props.name as string]: 'Made it with the blue blanket' });
    await flush();

    expect(prevented).toBe(1);
    expect(io.buckets).toEqual(['chore-proof']);
    expect(io.upload).toHaveBeenCalledTimes(1);
    const [path, file, options] = io.upload.mock.calls[0];
    expect(path).toMatch(pathOf('bed.jpg'));
    expect((file as File).name).toBe('bed.jpg');
    expect(options).toEqual({ contentType: 'image/jpeg', upsert: false });

    expect(io.submit).toHaveBeenCalledTimes(1);
    const sent = sentForm();
    expect(sent.get('assignment_id')).toBe(ASSIGNMENT);
    expect(sent.getAll('media_path')).toEqual([path]);
    expect(sent.get('note')).toBe('Made it with the blue blanket');
    expect(sent.getAll('media')).toEqual([]);
    expect(io.release).not.toHaveBeenCalled();

    tree = screen('photo');
    expect(all(tree, 'form')).toHaveLength(0);
    expect(text(tree)).toContain('Sent! 🎉');
    expect(text(tree)).toContain('Great work! We\'re checking it now.');
    expect(io.push).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2199);
    expect(io.push).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(io.push).toHaveBeenCalledWith('/kids');
  });

  it('CONTROL-8B4789817BE5 the form refuses more than four files, a file that is not proof media and one over 50 MB before anything is uploaded', async () => {
    let tree = screen('before_after');
    const { field: media } = labelled(tree, 'Your proof', 'input');
    const name = media.props.name as string;

    await press(theForm(tree), { [name]: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg'].map((n) => photo(n)) });
    await flush();
    tree = screen('before_after');
    expect(text(tree)).toContain('You can send up to 4 photos or videos.');

    await press(theForm(tree), { [name]: [photo('page.svg', 'image/svg+xml')] });
    await flush();
    tree = screen('before_after');
    expect(text(tree)).toContain('That file isn\'t a photo or video we can use. Try another one.');
    expect(text(tree)).not.toContain('You can send up to 4');

    await press(theForm(tree), { [name]: [photo('huge.mp4', 'video/mp4', 50 * 1024 * 1024 + 1)] });
    await flush();
    tree = screen('before_after');
    expect(text(tree)).toContain('That file is too big. Each photo or video must be under 50 MB.');

    expect(io.upload).not.toHaveBeenCalled();
    expect(io.submit).not.toHaveBeenCalled();
  });

  it('CONTROL-CBA000DA4861 the proof picker is labelled Your proof, says photo or video by the chore’s proof kind, and is absent when no proof is needed', () => {
    const forPhoto = labelled(screen('photo'), 'Your proof', 'input');
    expect(text(forPhoto.label)).toContain('Tap to take a photo');
    expect(text(forPhoto.label)).not.toContain('or video');
    expect(forPhoto.field.props.type).toBe('file');

    resetHookSlots(h.hooks);
    const forVideo = labelled(screen('video'), 'Your proof', 'input');
    expect(text(forVideo.label)).toContain('Tap to take a photo or video');

    resetHookSlots(h.hooks);
    const forBeforeAfter = labelled(screen('before_after'), 'Your proof', 'input');
    expect(text(forBeforeAfter.label)).toContain('Tap to take a photo or video');

    resetHookSlots(h.hooks);
    const none = screen('none');
    expect(all(none, 'input')).toHaveLength(0);
    expect(text(none)).not.toContain('Your proof');
  });

  it('CONTROL-E23644B1ABA5 the file input takes the camera, accepts the right media, previews each chosen photo and its files are what get uploaded', async () => {
    let tree = screen('before_after');
    const { field: media } = labelled(tree, 'Your proof', 'input');
    expect(media.props.name).toBe('media');
    expect(media.props.capture).toBe('environment');
    expect(media.props.accept).toBe('image/*,video/*');
    expect(media.props.multiple).toBe(true);

    const before = photo('before.png', 'image/png');
    const after = photo('after.webp', 'image/webp');
    const clip = photo('clip.mp4', 'video/mp4');
    pick(media, [before, after, clip]);
    tree = screen('before_after');
    const previews = all(tree, 'img');
    expect(previews).toHaveLength(2);
    for (const img of previews) {
      expect(img.props.alt).toBe('Preview');
      expect(String(img.props.src)).toMatch(/^blob:/);
    }
    expect(previews[0].props.src).not.toBe(previews[1].props.src);

    await press(theForm(tree), { [media.props.name as string]: [before, after, clip] });
    await flush();
    expect(io.upload.mock.calls.map(([, file]) => (file as File).name)).toEqual(['before.png', 'after.webp', 'clip.mp4']);
    expect(io.upload.mock.calls.map(([path]) => path as string).every((p, i) => pathOf(['before.png', 'after.webp', 'clip.mp4'][i]).test(p))).toBe(true);
    expect(sentForm().getAll('media_path')).toEqual(io.upload.mock.calls.map(([path]) => path));

    resetHookSlots(h.hooks);
    const videoOnly = labelled(screen('video'), 'Your proof', 'input').field;
    expect(videoOnly.props.accept).toBe('video/*');
    expect(videoOnly.props.multiple).toBe(false);
    resetHookSlots(h.hooks);
    expect(labelled(screen('photo'), 'Your proof', 'input').field.props.multiple).toBe(false);
  });

  it('CONTROL-E23644B1ABA5 the proof picker can be reached from the keyboard and shows where focus is', () => {
    const { label, field } = labelled(screen('photo'), 'Your proof', 'input');
    const classes = String(field.props.className ?? '').split(/\s+/);
    // display:none takes a control out of the tab order; visually hidden keeps it focusable.
    expect(classes).not.toContain('hidden');
    expect(classes).toContain('sr-only');
    expect(field.props.tabIndex === undefined || Number(field.props.tabIndex) >= 0).toBe(true);
    // The drop zone the child sees is what lights up when the hidden input has focus.
    const zone = all(label, 'div')[0];
    expect(String(zone.props.className)).toMatch(/(^|\s)focus-within:ring-2(\s|$)/);
  });

  it('CONTROL-C2012DD9DB88 the note box is labelled Add a note (optional) and asks what to tell the grown-up', () => {
    const { label, field } = labelled(screen('none'), 'Add a note (optional)', 'textarea');
    expect(text(label)).toBe('Add a note (optional)');
    expect(field.props.placeholder).toBe('Anything you want to tell your grown-up?');
    expect(field.props.name).toBe('note');
  });

  it('CONTROL-CE58825CFED7 what the child types in the note box reaches the action as the note, and a chore with no proof sends no paths', async () => {
    const tree = screen('none');
    const { field } = labelled(tree, 'Add a note (optional)', 'textarea');
    expect(field.props.name).toBe('note');
    await press(theForm(tree), { [field.props.name as string]: 'I also did the stairs' });
    await flush();
    expect(io.upload).not.toHaveBeenCalled();
    expect(io.submit).toHaveBeenCalledTimes(1);
    expect(sentForm().get('note')).toBe('I also did the stairs');
    expect(sentForm().get('assignment_id')).toBe(ASSIGNMENT);
    expect(sentForm().getAll('media_path')).toEqual([]);
  });

  it('CONTROL-95EDDB568DF9 the Submit my work button is the form’s submit, is disabled and says Sending… while the proof goes, and the screen shows why when it fails', async () => {
    let tree = screen('photo');
    let button = submitButton(tree);
    // No explicit type: a button inside a form is its submit by default.
    expect(button.props.type ?? 'submit').toBe('submit');
    expect(nodes(theForm(tree)).includes(button)).toBe(true);
    expect(text(button).trim()).toBe('Submit my work');
    expect(button.props.disabled).toBe(false);

    let answer!: (value: { ok: boolean; error?: string }) => void;
    io.submit = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    const media = labelled(tree, 'Your proof', 'input').field;
    await press(theForm(tree), { [media.props.name as string]: [photo('room.jpg')] });
    await flush();
    tree = screen('photo');
    button = submitButton(tree);
    expect(button.props.disabled).toBe(true);
    expect(text(button).trim()).toBe('Sending…');

    // The action refuses: its own reason is shown, the form stays, the button comes back.
    answer({ ok: false, error: 'This chore needs a photo.' });
    await flush();
    tree = screen('photo');
    expect(text(tree)).toContain('This chore needs a photo.');
    expect(io.release).toHaveBeenCalledTimes(1);
    expect(io.release.mock.calls[0][1]).toBe(FAMILY);
    expect(io.release.mock.calls[0][2]).toEqual([io.upload.mock.calls[0][0]]);
    button = submitButton(tree);
    expect(button.props.disabled).toBe(false);
    expect(text(button).trim()).toBe('Submit my work');

    // An upload Storage refused.
    io.upload = vi.fn(async () => ({ data: null, error: { message: 'denied' } }));
    await press(theForm(tree), { [media.props.name as string]: [photo('room.jpg')] });
    await flush();
    tree = screen('photo');
    expect(text(tree)).toContain('Could not upload proof media.');
    expect(text(tree)).not.toContain('This chore needs a photo.');

    // The action's answer never arrived.
    io.upload = vi.fn(async () => ({ data: {}, error: null }));
    io.submit = vi.fn(async () => { throw new Error('network'); });
    await press(theForm(tree), { [media.props.name as string]: [photo('room.jpg')] });
    await flush();
    tree = screen('photo');
    expect(text(tree)).toContain('Something went wrong. Try again.');
    expect(all(tree, 'form')).toHaveLength(1);
    expect(io.push).not.toHaveBeenCalled();
  });
});
