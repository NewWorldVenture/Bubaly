// components/ui/camera-capture.tsx — the full-screen in-browser camera that the
// memory composer and document capture open. It streams the device camera into
// a <video>, the shutter grabs the current frame to a JPEG File and hands it to
// `onCapture`, the flip button swaps front and back cameras, and Close / Done
// stop the stream and call `onClose`. When the camera cannot start it shows
// why and offers the native file picker instead.
//
// The REAL CameraCapture, rendered with tests/helpers/module-harness.tsx. Only
// module and browser boundaries are replaced: the locale provider (the real
// en-US catalogue), `navigator.mediaDevices.getUserMedia`, and the DOM nodes
// the component's refs would hold (the <video>, the offscreen <canvas>, the
// hidden file input), since the harness has no DOM.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { CameraCapture } = await import('@/components/ui/camera-capture');

const t = (key: string) => translate(SOURCE_MESSAGES, key);

type Track = { stop: ReturnType<typeof vi.fn> };
type Stream = { id: string; tracks: Track[]; getTracks: () => Track[] };
const makeStream = (id: string): Stream => {
  const tracks = [{ stop: vi.fn() }];
  return { id, tracks, getTracks: () => tracks };
};

let streams: Stream[];
let getUserMedia: ReturnType<typeof vi.fn>;
let onCapture: ReturnType<typeof vi.fn<(file: File) => void>>;
let onClose: ReturnType<typeof vi.fn<() => void>>;
let video: { srcObject: unknown; play: ReturnType<typeof vi.fn>; videoWidth: number; videoHeight: number };
let drawn: unknown[][];
let canvas: { width: number; height: number; getContext: (kind: string) => unknown; toBlob: (cb: (b: Blob | null) => void, type: string, quality: number) => void };
let blobArgs: { type: string; quality: number }[];
let picker: { click: ReturnType<typeof vi.fn> };

// The expanded tree is a host element: name it so `await` does not widen it to a Promise.
type Tree = Node | null;
const camera = (): Tree => render(h.hooks, createElement(CameraCapture, { onCapture, onClose })) as Tree;

/** Attach the DOM nodes the component's refs would hold after commit. */
function attach(tree: ReactNode) {
  const all = nodes(tree);
  const ref = (node: Node | undefined) => node?.props.ref as { current: unknown } | undefined;
  const v = ref(all.find((n) => n.type === 'video'));
  if (v) v.current = video;
  ref(all.find((n) => n.type === 'canvas'))!.current = canvas;
  ref(all.find((n) => n.type === 'input' && n.props.type === 'file'))!.current = picker;
}

/** Mount, attach refs before the stream request resolves, let it land. */
async function open(): Promise<Tree> {
  attach(camera());
  await settle();
  return camera();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  streams = [];
  getUserMedia = vi.fn(async () => { const s = makeStream(`stream-${streams.length + 1}`); streams.push(s); return s; });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  onCapture = vi.fn<(file: File) => void>();
  onClose = vi.fn<() => void>();
  video = { srcObject: null, play: vi.fn(async () => {}), videoWidth: 1280, videoHeight: 720 };
  drawn = [];
  blobArgs = [];
  canvas = {
    width: 0, height: 0,
    getContext: (kind: string) => (kind === '2d' ? { drawImage: (...args: unknown[]) => { drawn.push(args); } } : null),
    toBlob: (cb, type, quality) => { blobArgs.push({ type, quality }); cb(new Blob(['jpeg-bytes'], { type })); },
  };
  picker = { click: vi.fn() };
  vi.spyOn(Date, 'now').mockReturnValue(1_765_000_000_000);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the in-browser camera', () => {
  it('is a named dialog that asks for the back camera and shows "Starting camera…" with the shutter disabled until the stream plays', async () => {
    const first = camera();
    const dialog = nodes(first).find((n) => n.props.role === 'dialog')!;
    expect(dialog.props['aria-modal']).toBe('true');
    expect(dialog.props['aria-label']).toBe(t('cameraCapture.takeAPhoto'));
    expect(has(first, t('cameraCapture.startingCamera'))).toBe(true);
    expect(byName(first, t('cameraCapture.takePhoto'), 'button').props.disabled).toBe(true);
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' }, audio: false });

    attach(first);
    await settle();
    const live = camera();
    expect(video.srcObject).toBe(streams[0]);
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(has(live, t('cameraCapture.startingCamera'))).toBe(false);
    expect(byName(live, t('cameraCapture.takePhoto'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-E0E35B220486 the Take photo shutter hands a JPEG of the current frame to onCapture, flashes, and counts the photos on screen', async () => {
    let tree = await open();
    const shutter = byName(tree, t('cameraCapture.takePhoto'), 'button');
    expect(shutter.props.type).toBe('button');
    expect(text(tree)).toContain('Take a photo');
    // No Done before any photo is taken.
    expect(allByName(tree, t('cameraCapture.done'), 'button')).toHaveLength(0);

    await click(shutter);
    expect(onCapture).toHaveBeenCalledTimes(1);
    const file = onCapture.mock.calls[0][0];
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe('photo-1765000000000.jpg');
    expect(file.type).toBe('image/jpeg');
    expect(await file.text()).toBe('jpeg-bytes');
    expect(canvas.width).toBe(1280);
    expect(canvas.height).toBe(720);
    expect(drawn).toEqual([[video, 0, 0, 1280, 720]]);
    expect(blobArgs).toEqual([{ type: 'image/jpeg', quality: 0.92 }]);

    tree = camera();
    expect(text(tree)).toContain('1 photo added');
    expect(nodes(tree).some((n) => n.type === 'div' && String(n.props.className).includes('bg-white/80'))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    tree = camera();
    expect(nodes(tree).some((n) => n.type === 'div' && String(n.props.className).includes('bg-white/80'))).toBe(false);

    await click(byName(tree, t('cameraCapture.takePhoto'), 'button'));
    tree = camera();
    expect(onCapture).toHaveBeenCalledTimes(2);
    expect(text(tree)).toContain('2 photos added');
    // The camera stays open between shots.
    expect(onClose).not.toHaveBeenCalled();
  });

  it('CONTROL-35868773AD09 Switch camera flips to the front camera and back, stopping the stream it replaces', async () => {
    let tree = await open();
    const flip = byName(tree, t('cameraCapture.switchCamera'), 'button');
    expect(flip.props.type).toBe('button');
    expect(flip.props.disabled).toBe(false);

    await click(flip);
    attach(camera());
    await settle();
    tree = camera();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[1][0]).toEqual({ video: { facingMode: 'user' }, audio: false });
    expect(streams[0].tracks[0].stop).toHaveBeenCalled();
    expect(video.srcObject).toBe(streams[1]);
    expect(byName(tree, t('cameraCapture.takePhoto'), 'button').props.disabled).toBe(false);

    await click(byName(tree, t('cameraCapture.switchCamera'), 'button'));
    attach(camera());
    await settle();
    expect(getUserMedia.mock.calls[2][0]).toEqual({ video: { facingMode: 'environment' }, audio: false });
    expect(streams[1].tracks[0].stop).toHaveBeenCalled();
    expect(video.srcObject).toBe(streams[2]);
  });

  it('CONTROL-7F213EC34377 the Close camera button stops the stream and closes the camera', async () => {
    const tree = await open();
    const close = byName(tree, t('cameraCapture.closeCamera'), 'button');
    expect(close.props.type).toBe('button');
    expect(streams[0].tracks[0].stop).not.toHaveBeenCalled();
    await click(close);
    expect(streams[0].tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('CONTROL-5C5ECDEA1A4C the Done button appears after a photo and stops the stream and closes the camera, keeping the photo', async () => {
    let tree = await open();
    await click(byName(tree, t('cameraCapture.takePhoto'), 'button'));
    tree = camera();
    const done = byName(tree, t('cameraCapture.done'), 'button');
    expect(done.props.type).toBe('button');
    await click(done);
    expect(streams[0].tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCapture).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-75F1488993FA when camera access is blocked it says so and Upload a photo opens the native picker', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const tree = await open();
    expect(text(tree)).toContain('Camera access was blocked. Allow camera permission in your browser, or upload a photo instead.');
    // The shutter and the flip are not offered against a camera that is not there.
    expect(allByName(tree, t('cameraCapture.takePhoto'), 'button')).toHaveLength(0);
    expect(byName(tree, t('cameraCapture.switchCamera'), 'button').props.disabled).toBe(true);

    const upload = byName(tree, t('cameraCapture.uploadAPhoto'), 'button');
    expect(upload.props.type).toBe('button');
    expect(picker.click).not.toHaveBeenCalled();
    await click(upload);
    expect(picker.click).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('tells a browser without camera support to upload a photo instead', async () => {
    vi.stubGlobal('navigator', {});
    const tree = await open();
    expect(text(tree)).toContain(t('cameraCapture.thisBrowserDoesnTSupport'));
    expect(text(tree)).not.toContain('cameraCapture.');
    expect(byName(tree, t('cameraCapture.uploadAPhoto'), 'button')).toBeTruthy();
  });

  it('CONTROL-F2B23C6667F5 the native file picker hands the chosen photo to onCapture, clears itself and closes the camera', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('busy'), { name: 'NotReadableError' }));
    const tree = await open();
    const input = nodes(tree).find((n) => n.type === 'input' && n.props.type === 'file')!;
    expect(input.props.accept).toBe('image/*');
    expect(input.props.capture).toBe('environment');
    const chosen = new File(['picked'], 'from-roll.jpg', { type: 'image/jpeg' });
    const target = { files: [chosen], value: 'C:\\fakepath\\from-roll.jpg' };
    (input.props.onChange as (e: unknown) => void)({ target });
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture.mock.calls[0][0]).toBe(chosen);
    expect(target.value).toBe('');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
