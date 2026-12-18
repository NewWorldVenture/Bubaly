// components/capture/document-link-capture.tsx — the /capture/link page's
// import form. A member pastes one public HTTPS document link (or, when the
// page was opened from an inbound email, picks one of the links found in it)
// and presses Import; the server fetches that one document into Paperwork.
//
// The real DocumentLinkCapture and the real importDocumentLink client, rendered
// with tests/helpers/module-harness.tsx. Only the network (`fetch` to
// /api/paperwork/link), the household context and the translations are
// module boundaries here.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { DocumentLinkCapture } = await import('@/components/capture/document-link-capture');

const DOC_ID = '10000000-0000-4000-8000-0000000000ab';
const TYPED = 'https://school.org/forms/field-trip-consent.pdf';
const CANDIDATES = ['https://district.org/calendar.pdf', 'https://school.org/lunch-menu.txt'];

type Reply = Record<string, unknown>;
const send = vi.fn<(url: string, init: RequestInit) => Promise<{ json: () => Promise<Reply> }>>();
const replyWith = (value: Reply) => send.mockResolvedValueOnce({ json: async () => value });
const sentBodies = () => send.mock.calls.map(([, init]) => JSON.parse(String(init.body)) as Record<string, unknown>);

type Props = Parameters<typeof DocumentLinkCapture>[0];
const base = (): Props => ({ expectedFamilyId: h.app.familyId, expectedUserId: h.app.userId });
const view = (props: Props) => render(h.hooks, createElement(DocumentLinkCapture, props));

const labels = (tree: ReturnType<typeof view>) => nodes(tree).filter((node) => node.type === 'label');
const onlyField = (tree: ReturnType<typeof view>, type: 'input' | 'select'): Node => {
  const found = nodes(tree).filter((node) => node.type === type);
  expect(found).toHaveLength(1);
  return found[0];
};
const type = (field: Node, value: string) => (field.props.onChange as (event: unknown) => void)({ target: { value } });

beforeEach(() => {
  resetHookSlots(h.hooks);
  send.mockReset();
  vi.stubGlobal('fetch', send);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the linked-document import', () => {
  it('CONTROL-493E07CCDED4 labels the pasted-link field "Document link" around the one URL input', () => {
    const tree = view(base());
    expect(has(tree, 'Import linked document')).toBe(true);
    const found = labels(tree);
    expect(found).toHaveLength(1);
    const label = found[0];
    const inside = nodes(label).filter((node) => node.type === 'input');
    expect(inside).toHaveLength(1);
    expect(inside[0]).toBe(onlyField(tree, 'input'));
    expect(text(label).trim()).toBe('Document link');
    expect(inside[0].props.type).toBe('url');
    expect(inside[0].props.maxLength).toBe(2_000);
    // No email: no link picker.
    expect(nodes(tree).filter((node) => node.type === 'select')).toHaveLength(0);
  });

  it('CONTROL-9E6CDDB07E19 sends the link the member typed into the URL input, not the one the page opened with', async () => {
    let tree = view({ ...base(), initialUrl: 'https://school.org/old.pdf' });
    const input = onlyField(tree, 'input');
    expect(input.props.value).toBe('https://school.org/old.pdf');
    type(input, TYPED);
    tree = view({ ...base(), initialUrl: 'https://school.org/old.pdf' });
    expect(onlyField(tree, 'input').props.value).toBe(TYPED);

    replyWith({ ok: true, data: { id: DOC_ID, partial: false } });
    await click(byName(tree, 'Import', 'button'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe('/api/paperwork/link');
    expect(send.mock.calls[0][1].method).toBe('POST');
    const body = sentBodies()[0];
    expect(body).toMatchObject({ url: TYPED, familyId: h.app.familyId, userId: h.app.userId, expectedFamilyId: h.app.familyId, expectedUserId: h.app.userId });
    expect(body.messageId).toBeUndefined();
    expect(String(body.captureId)).toMatch(/^[0-9a-f-]{36}$/);
    tree = view({ ...base(), initialUrl: 'https://school.org/old.pdf' });
    expect(has(tree, 'Saved in Paperwork for review.')).toBe(true);
    // A saved import locks the field so the receipt cannot be re-pointed.
    expect(onlyField(tree, 'input').props.disabled).toBe(true);
  });

  it('CONTROL-9E6CDDB07E19 a typed link that is not a public HTTPS address says why Import is off, and the hint goes once the link is fixed', () => {
    let tree = view(base());
    expect(has(tree, 'Enter a public HTTPS document link using the standard secure port.')).toBe(false);
    type(onlyField(tree, 'input'), 'http://school.org/forms/consent.pdf');
    tree = view(base());
    const input = onlyField(tree, 'input');
    expect(byName(tree, 'Import', 'button').props.disabled).toBe(true);
    expect(input.props['aria-invalid']).toBe(true);
    const hint = nodes(tree).find((node) => node.props.id === input.props['aria-describedby']);
    expect(hint && text(hint)).toBe('Enter a public HTTPS document link using the standard secure port.');

    type(input, TYPED);
    tree = view(base());
    expect(has(tree, 'Enter a public HTTPS document link using the standard secure port.')).toBe(false);
    expect(onlyField(tree, 'input').props['aria-invalid']).toBeFalsy();
    expect(byName(tree, 'Import', 'button').props.disabled).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('CONTROL-D0C1CF212159 labels the email link picker with its instruction and says when the email had no usable links', () => {
    const tree = view({ ...base(), messageId: 'mail-7', candidates: CANDIDATES });
    const found = labels(tree);
    expect(found).toHaveLength(1);
    const select = onlyField(tree, 'select');
    expect(nodes(found[0])).toContain(select);
    expect(text(found[0])).toMatch(/^Choose one of up to 10 links found in this email/);
    expect(nodes(tree).filter((node) => node.type === 'input')).toHaveLength(0);
    expect(has(tree, 'No supported HTTPS links were found in this message.')).toBe(false);

    resetHookSlots(h.hooks);
    const empty = view({ ...base(), messageId: 'mail-8', candidates: [] });
    expect(text(labels(empty)[0])).toContain('No supported HTTPS links were found in this message.');
    expect(byName(empty, 'Import', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-457447AA85EC imports the second email link when the member picks it, sending the email id with it', async () => {
    const props = { ...base(), messageId: 'mail-7', candidates: CANDIDATES };
    let tree = view(props);
    const select = onlyField(tree, 'select');
    const options = nodes(select).filter((node) => node.type === 'option');
    expect(options.map((option) => option.props.value)).toEqual(['', ...CANDIDATES]);
    expect(select.props.value).toBe('');
    expect(byName(tree, 'Import', 'button').props.disabled).toBe(true);

    type(select, CANDIDATES[1]);
    tree = view(props);
    expect(onlyField(tree, 'select').props.value).toBe(CANDIDATES[1]);
    const importButton = byName(tree, 'Import', 'button');
    expect(importButton.props.disabled).toBe(false);
    replyWith({ ok: true, data: { id: DOC_ID, partial: false } });
    await click(importButton);
    expect(sentBodies()).toEqual([expect.objectContaining({ url: CANDIDATES[1], messageId: 'mail-7' })]);
    tree = view(props);
    expect(has(tree, 'Saved in Paperwork for review.')).toBe(true);
    expect(onlyField(tree, 'select').props.disabled).toBe(true);
  });

  it('CONTROL-2AD21AEBDC8A the Import button is a plain button that shows Importing while busy, then Retry after a lost response, re-sending the same receipt', async () => {
    const props = { ...base(), initialUrl: TYPED };
    let tree = view(props);
    const importButton = byName(tree, 'Import', 'button');
    expect(importButton.props.type).toBe('button');
    expect(importButton.props.disabled).toBe(false);

    let finish: (value: { json: () => Promise<Reply> }) => void = () => {};
    send.mockImplementationOnce(() => new Promise((done) => { finish = done; }));
    const running = click(importButton);
    tree = view(props);
    const busy = byName(tree, 'Importing…', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(onlyField(tree, 'input').props.disabled).toBe(true);
    // A second press while busy sends nothing.
    await (busy.props.onClick as () => void)();
    expect(send).toHaveBeenCalledTimes(1);

    finish({ json: async () => { throw new Error('connection lost'); } });
    await running; await settle();
    tree = view(props);
    const alerts = nodes(tree).filter((node) => node.props.role === 'alert');
    expect(alerts.map((node) => text(node))).toEqual(['The import could not be completed right now. Please retry.']);
    const retry = byName(tree, 'Retry', 'button');
    expect(retry.props.disabled).toBe(false);

    replyWith({ ok: true, data: { id: DOC_ID, partial: false } });
    await click(retry);
    const [first, second] = sentBodies();
    expect(second.captureId).toBe(first.captureId);
    expect(second.url).toBe(TYPED);
    tree = view(props);
    expect(has(tree, 'Saved in Paperwork for review.')).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'button' && text(node) === 'Import')).toHaveLength(0);
  });

  it('CONTROL-D2D195DC2186 after a partial import the Review paperwork link goes to that document on the Paperwork page', async () => {
    const props = { ...base(), initialUrl: TYPED };
    replyWith({ ok: true, data: { id: DOC_ID, partial: true } });
    await click(byName(view(props), 'Import', 'button'));
    const tree = view(props);
    const status = nodes(tree).find((node) => node.props.role === 'status')!;
    expect(text(status)).toContain('Saved in Paperwork for review.');
    expect(text(status)).toContain('Only part of this document was extracted.');
    const review = byName(tree, 'Review paperwork', 'a');
    expect(review.props.href).toBe(`/dashboard/paperwork#paperwork-${DOC_ID}`);
  });

  it('CONTROL-1A128B6B1B86 when the server asks for a fresh sign-in the Verify sign-in link goes to the step-up page and Import stays off', async () => {
    const props = { ...base(), initialUrl: TYPED };
    replyWith({ ok: false, reason: 'step_up', retryable: false, stepUp: '/auth/step-up?next=%2Fcapture%2Flink' });
    await click(byName(view(props), 'Import', 'button'));
    const tree = view(props);
    const alert = nodes(tree).find((node) => node.props.role === 'alert')!;
    expect(text(alert)).toContain('Verify your sign-in before importing a document.');
    const verify = byName(tree, 'Verify sign-in', 'a');
    expect(nodes(alert)).toContain(verify);
    expect(verify.props.href).toBe('/auth/step-up?next=%2Fcapture%2Flink');
    expect(byName(tree, 'Import', 'button').props.disabled).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-E41BAE03A270 Choose another link clears a refused link and its error so a different one can be imported', async () => {
    const props = { ...base(), initialUrl: TYPED };
    expect(nodes(view(props)).filter((node) => node.type === 'button' && text(node) === 'Choose another link')).toHaveLength(0);
    replyWith({ ok: false, reason: 'blocked', retryable: false });
    await click(byName(view(props), 'Import', 'button'));
    let tree = view(props);
    expect(has(tree, 'This address or redirect cannot be accessed safely.')).toBe(true);
    expect(byName(tree, 'Import', 'button').props.disabled).toBe(true);
    const reset = byName(tree, 'Choose another link', 'button');
    expect(reset.props.type).toBe('button');

    await click(reset);
    tree = view(props);
    expect(onlyField(tree, 'input').props.value).toBe('');
    expect(onlyField(tree, 'input').props.disabled).toBe(false);
    expect(has(tree, 'This address or redirect cannot be accessed safely.')).toBe(false);
    expect(nodes(tree).filter((node) => node.props.role === 'alert')).toHaveLength(0);
    expect(nodes(tree).filter((node) => node.type === 'button' && text(node) === 'Choose another link')).toHaveLength(0);

    type(onlyField(tree, 'input'), 'https://school.org/other.pdf');
    tree = view(props);
    replyWith({ ok: true, data: { id: DOC_ID, partial: false } });
    await click(byName(tree, 'Import', 'button'));
    expect(sentBodies()[1].url).toBe('https://school.org/other.pdf');
    expect(sentBodies()[1].captureId).not.toBe(sentBodies()[0].captureId);
    expect(has(view(props), 'Saved in Paperwork for review.')).toBe(true);
  });
});
