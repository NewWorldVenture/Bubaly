// components/capture/document-capture.tsx — the "Capture a document" card on
// the Paperwork page and in Quick capture. A member picks a file (or takes a
// photo with the in-browser camera), optionally names who it is from, and
// saves it; the card reads it into Paperwork and links to the new item.
//
// The real DocumentCapture and the real CameraCapture it opens, rendered with
// tests/helpers/module-harness.tsx. The real lib/capture/document-upload runs
// too: only the network (`fetch` to /api/paperwork/capture) is stubbed, so the
// assertions are on what the browser would actually send.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { DocumentCapture } = await import('@/components/capture/document-capture');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const PAPER_ID = '20000000-0000-4000-8000-0000000000a1';

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let answer: (call: Call, index: number) => Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** The server: no receipt yet for this capture (each even call is the probe), then the upload's reply. */
const uploadAnswers = (reply: unknown, status = 200) => (_call: Call, index: number) => Promise.resolve(index % 2 === 0
  ? json({ ok: false, reason: 'needs_file', retryable: true }, 404)
  : json(reply, status));

function screen(props: { photo?: boolean; onSaved?: () => void } = {}) {
  return render(h.hooks, createElement(DocumentCapture, props));
}
const fileInput = (tree: ReturnType<typeof screen>) => {
  const inputs = nodes(tree).filter((node) => node.type === 'input' && node.props.type === 'file');
  expect(inputs).toHaveLength(1);
  return inputs[0];
};
/** The sender field, found through the label that names it. */
function senderField(tree: ReturnType<typeof screen>): Node {
  const label = nodes(tree).find((node) => node.type === 'label' && text(node).includes(t('paperwork.fromSchoolCoachClinicOptional')));
  if (!label) throw new Error('no sender label');
  const inputs = nodes(label.props.children as never).filter((node) => node.type === 'input');
  expect(inputs).toHaveLength(1);
  return inputs[0];
}
function pick(file: File) {
  const event = { target: { files: [file], value: 'C:\\fakepath\\chosen' } };
  (fileInput(screen()).props.onChange as (e: unknown) => void)(event);
  return event;
}
const pdf = (name = 'permission-slip.pdf', bytes = 64) => new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.app.familyId = 'family-1';
  h.app.userId = 'parent-1';
  calls = [];
  answer = uploadAnswers({ ok: true, data: { id: PAPER_ID, partial: false } });
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    return answer(call, calls.length - 1);
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('document capture', () => {
  it('CONTROL-77364917B44E the hidden file input is named, accepts documents and photos, and selecting a file shows it ready to capture', () => {
    const tree = screen({ photo: true });
    const input = fileInput(tree);
    expect(input.props['aria-label']).toBe('Choose a file');
    expect(input.props.accept).toBe('application/pdf,image/jpeg,image/png,image/gif,image/webp,text/plain');
    expect(input.props.capture).toBe('environment');
    expect(fileInput(screen({ photo: false })).props.capture).toBeUndefined();
    // Nothing is selected yet: no file name, no Capture button.
    expect(() => byName(tree, 'Capture paperwork', 'button')).toThrow();

    const event = pick(pdf('field-trip-form.pdf'));
    // The input is cleared so the same file can be picked again.
    expect(event.target.value).toBe('');
    const after = screen();
    expect(text(after)).toContain('field-trip-form.pdf');
    const save = byName(after, 'Capture paperwork', 'button');
    expect(save.props.disabled).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('CONTROL-77364917B44E a file over 4 MB is refused on selection, with the reason and Capture disabled', () => {
    pick(pdf('scan.pdf', 4 * 1024 * 1024 + 1));
    const tree = screen();
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(alert && text(alert)).toBe('Choose a file smaller than 4 MB.');
    expect(byName(tree, 'Try again', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-9D2B4CE0DFC4 the Choose a file button opens the hidden file picker', async () => {
    const tree = screen();
    const choose = byName(tree, 'Choose a file', 'button');
    expect(choose.props.type).toBe('button');
    expect(choose.props.disabled).toBe(false);
    // The input's ref is the one the button clicks: attach a stand-in element.
    const ref = fileInput(tree).props.ref as { current: unknown };
    const open = vi.fn();
    ref.current = { click: open };
    await click(choose);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-4189C021AE83 CONTROL-70BD50A1D148 Take a photo opens the camera, closing it removes the dialog, and a captured photo becomes the selection', async () => {
    const take = byName(screen(), 'Take a photo', 'button');
    expect(take.props.type).toBe('button');
    expect(() => byName(screen(), 'Take a photo', 'div')).toThrow();
    await click(take);
    const dialog = byName(screen(), 'Take a photo', 'div');
    expect(dialog.props.role).toBe('dialog');

    // Close: the real CameraCapture's close button calls our onClose.
    await click(byName(screen(), 'Close camera', 'button'));
    expect(nodes(screen()).some((node) => node.props.role === 'dialog')).toBe(false);

    // Reopen. This runtime has no getUserMedia, so the real camera offers its
    // file fallback; a photo from it is handed to onCapture.
    await click(byName(screen(), 'Take a photo', 'button'));
    const opened = screen();
    expect(text(opened)).toContain(t('cameraCapture.thisBrowserDoesnTSupport'));
    const fallback = nodes(opened).find((node) => node.type === 'input' && node.props.accept === 'image/*');
    if (!fallback) throw new Error('no camera fallback input');
    change(fallback, [new File(['jpeg'], 'kitchen-note.jpg', { type: 'image/jpeg' })]);
    const after = screen();
    expect(nodes(after).some((node) => node.props.role === 'dialog')).toBe(false);
    expect(text(after)).toContain('kitchen-note.jpg');
    expect(byName(after, 'Capture paperwork', 'button').props.disabled).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('CONTROL-7A272B66456B CONTROL-5669AB2E9AEE the From field, named by its label, sends what the member typed with the upload', async () => {
    pick(pdf());
    const field = senderField(screen());
    expect(field.props.maxLength).toBe(200);
    expect(field.props.value).toBe('');
    change(field, 'Lincoln Elementary');
    expect(senderField(screen()).props.value).toBe('Lincoln Elementary');

    await click(byName(screen(), 'Capture paperwork', 'button'));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    const body = calls[1].init.body as FormData;
    expect(body.get('sender')).toBe('Lincoln Elementary');
    expect((body.get('file') as File).name).toBe('permission-slip.pdf');
  });

  it('CONTROL-8509C87D6BAA Capture paperwork uploads the selected file for this household, shows it is reading, then reports it saved', async () => {
    const onSaved = vi.fn();
    const file = pdf('dentist-bill.pdf');
    pick(file);
    let release: () => void = () => {};
    answer = (call, index) => (index === 0
      ? Promise.resolve(json({ ok: false, reason: 'needs_file', retryable: true }, 404))
      : new Promise((done) => { release = () => done(json({ ok: true, data: { id: PAPER_ID, partial: true } })); }));

    const save = byName(screen({ onSaved }), 'Capture paperwork', 'button');
    expect(save.props.type).toBe('button');
    await click(save);
    await vi.waitFor(() => expect(calls).toHaveLength(2));

    // Pending: the button says it is reading and nothing else can start.
    const pending = screen({ onSaved });
    const reading = byName(pending, 'Reading document…', 'button');
    expect(reading.props.disabled).toBe(true);
    expect(byName(pending, 'Choose a file', 'button').props.disabled).toBe(true);
    expect(byName(pending, 'Take a photo', 'button').props.disabled).toBe(true);
    expect(senderField(pending).props.disabled).toBe(true);

    const probe = JSON.parse(String(calls[0].init.body));
    expect(calls[0].url).toBe('/api/paperwork/capture');
    expect(probe).toMatchObject({ expectedFamilyId: 'family-1', expectedUserId: 'parent-1' });
    const body = calls[1].init.body as FormData;
    expect(body.get('file')).toBe(file);
    expect(body.get('captureId')).toBe(probe.captureId);
    expect(body.get('expectedFamilyId')).toBe('family-1');

    release();
    await settle(); await settle();
    const done = screen({ onSaved });
    const status = nodes(done).find((node) => node.props.role === 'status');
    expect(status && text(status)).toContain('Saved to Paperwork for review.');
    expect(text(done)).toContain(t('paperwork.partialExtractionWarning'));
    expect(() => byName(done, 'Capture paperwork', 'button')).toThrow();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-8509C87D6BAA a failed capture shows why, keeps the file, and Try again retries the same capture', async () => {
    pick(pdf('report-card.pdf'));
    answer = uploadAnswers({ ok: false, reason: 'provider_unavailable', retryable: true }, 503);
    await click(byName(screen(), 'Capture paperwork', 'button'));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    await settle();
    const failed = screen();
    const alert = nodes(failed).find((node) => node.props.role === 'alert');
    expect(alert && text(alert)).toBe(t('documentCapture.provider_unavailable'));
    expect(text(failed)).toContain('report-card.pdf');
    const retry = byName(failed, 'Try again', 'button');
    expect(retry.props.disabled).toBe(false);

    const firstId = (calls[1].init.body as FormData).get('captureId');
    answer = uploadAnswers({ ok: true, data: { id: PAPER_ID, partial: false } });
    await click(retry);
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    await settle();
    expect((calls[3].init.body as FormData).get('captureId')).toBe(firstId);
    expect(text(screen())).toContain('Saved to Paperwork for review.');
  });

  it('CONTROL-8DF45487A644 a capture that needs a fresh sign-in links to the step-up page the server named', async () => {
    pick(pdf());
    answer = () => Promise.resolve(json({ ok: false, reason: 'step_up', retryable: false, stepUp: '/auth/step-up?next=%2Fdashboard%2Fpaperwork' }, 403));
    await click(byName(screen(), 'Capture paperwork', 'button'));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await settle();
    const tree = screen();
    expect(text(nodes(tree).find((node) => node.props.role === 'alert'))).toBe(t('documentCapture.step_up'));
    const link = byName(tree, "Confirm it's you", 'a');
    expect(link.props.href).toBe('/auth/step-up?next=%2Fdashboard%2Fpaperwork');
    expect(byName(tree, 'Try again', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-72F3597C83AE Review paperwork links to the item that was just saved', async () => {
    pick(pdf());
    await click(byName(screen(), 'Capture paperwork', 'button'));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    await settle();
    const tree = screen();
    const review = byName(tree, 'Review paperwork', 'a');
    expect(review.props.href).toBe(`/dashboard/paperwork#paperwork-${PAPER_ID}`);
    const status = nodes(tree).find((node) => node.props.role === 'status');
    expect(status && nodes(status).includes(review)).toBe(true);
  });
});
