// components/modules/scan-module.tsx — "Scan Flyer → Calendar" at
// /dashboard/scan. A family member picks (or drops) a photo or PDF of a flyer;
// the module posts it to /api/ai/flyer, lists the events the model read off it
// as toggles, and posts the chosen ones back to the same route to create them.
//
// The REAL component, rendered with tests/helpers/module-harness.tsx. Only the
// boundaries are stubbed: fetch (the route), FileReader and object URLs (the
// browser), the toast and the translation provider.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { ScanModule } = await import('@/components/modules/scan-module');
const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const PICNIC = {
  title: 'School picnic', starts_at: '2027-05-14T16:00:00.000Z', ends_at: null, all_day: false,
  location: 'Oak Park', description: 'Bring a blanket', category: 'school', summary: 'School picnic — Fri, May 14, 4:00 PM @ Oak Park',
};
const GAME = {
  title: 'Soccer final', starts_at: '2027-05-16T09:00:00.000Z', ends_at: null, all_day: true,
  location: null, description: null, category: 'sports', summary: 'Soccer final — Sun, May 16 (all day)',
};

class FlyerReader {
  result = 'data:image/png;base64,RkxZRVI=';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL() { this.onload?.(); }
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('FileReader', FlyerReader);
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => `blob:${(file as File).name}`);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const page = (): ReactNode => render(h.hooks, createElement(ScanModule));
const flyer = (name = 'picnic.png', type = 'image/png', bytes = 6) => new File(['x'.repeat(bytes)], name, { type });
const fileInput = (tree: ReactNode): Node => {
  const inputs = nodes(tree).filter((n) => n.type === 'input' && n.props.type === 'file');
  expect(inputs).toHaveLength(1);
  return inputs[0];
};
const dropZone = (tree: ReactNode): Node => {
  const zones = nodes(tree).filter((n) => n.type === 'div' && n.props.role === 'button');
  expect(zones).toHaveLength(1);
  return zones[0];
};
const eventToggles = (tree: ReactNode): Node[] => nodes(tree).filter((n) => n.type === 'button' && 'aria-pressed' in n.props);
const sentBody = (call: number) => JSON.parse(String((fetchMock.mock.calls[call][1] as RequestInit).body)) as Record<string, unknown>;

async function flush() { for (let pass = 0; pass < 3; pass++) await settle(); }

/** Pick a flyer through the file input and let the route answer `events`. */
async function scanned(events: unknown[] = [PICNIC, GAME]): Promise<ReactNode> {
  fetchMock.mockResolvedValueOnce(Response.json({ events }));
  const input = fileInput(page());
  (input.props.onChange as (event: unknown) => void)({ target: { files: [flyer()], value: 'C:\\fakepath\\picnic.png' } });
  await flush();
  return page();
}

describe('Scan Flyer reads the events off a flyer and adds the chosen ones to the calendar', () => {
  it('CONTROL-6D545D09DF15 the hidden file input takes a photo or PDF and posts it to the flyer route, then lists what it found', async () => {
    const first = page();
    expect(text(first)).toContain(t('scan.scanFlyerCalendar'));
    const input = fileInput(first);
    expect(input.props.accept).toBe('image/*,application/pdf');
    expect(input.props.capture).toBe('environment');
    expect(String(input.props.className)).toContain('hidden');

    const tree = await scanned();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/flyer');
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST');
    expect(sentBody(0)).toEqual({ data: 'RkxZRVI=', mediaType: 'image/png' });

    expect(text(tree)).toContain(`${t('scan.found')} 2 events`);
    expect(text(tree)).toContain(PICNIC.summary);
    expect(text(tree)).toContain(GAME.summary);
    expect(text(tree)).toContain('Bring a blanket');
    // The picked photo is previewed in the drop zone under its own name.
    const preview = nodes(dropZone(tree)).find((n) => n.type === 'img') as Node;
    expect(preview.props.src).toBe('blob:picnic.png');
    expect(preview.props.alt).toBe('picnic.png');
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-6D545D09DF15 a file over 5 MB is refused on the spot and never sent', async () => {
    const input = fileInput(page());
    (input.props.onChange as (event: unknown) => void)({ target: { files: [flyer('huge.png', 'image/png', 5 * 1024 * 1024 + 1)] } });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('scanModule.fileIsTooLarge5')]);
  });

  it('CONTROL-6D545D09DF15 the route refusing a flyer shows its own reason, and a flyer with no events says so', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'Too many flyer scans.' }, { status: 429 }));
    (fileInput(page()).props.onChange as (event: unknown) => void)({ target: { files: [flyer()] } });
    await flush();
    expect(h.toasts.error).toEqual(['Too many flyer scans.']);
    expect(eventToggles(page())).toHaveLength(0);

    await scanned([]);
    expect(h.toasts.error).toEqual(['Too many flyer scans.', t('scanModule.noEventsFoundOnThat')]);
    expect(eventToggles(page())).toHaveLength(0);
  });

  it('CONTROL-D8AD2E635A54 the drop zone opens the picker on click or Enter, scans a dropped flyer, and is shut while it reads', async () => {
    const first = page();
    const zone = dropZone(first);
    const picker = vi.fn();
    (fileInput(first).props.ref as { current: unknown }).current = { click: picker };
    expect(zone.props.tabIndex).toBe(0);
    expect(zone.props['aria-disabled']).toBe(false);
    expect(text(zone)).toContain('Take a photo or upload a flyer');

    await click(zone);
    expect(picker).toHaveBeenCalledTimes(1);
    const keyed = { key: 'Enter', preventDefault: vi.fn() };
    (zone.props.onKeyDown as (event: unknown) => void)(keyed);
    expect(picker).toHaveBeenCalledTimes(2);
    expect(keyed.preventDefault).toHaveBeenCalled();

    const over = { preventDefault: vi.fn() };
    (zone.props.onDragOver as (event: unknown) => void)(over);
    expect(over.preventDefault).toHaveBeenCalled();

    let answer: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    (zone.props.onDrop as (event: unknown) => void)({ preventDefault() {}, dataTransfer: { files: [flyer('rota.pdf', 'application/pdf')] } });
    await flush();
    expect(sentBody(0)).toEqual({ data: 'RkxZRVI=', mediaType: 'application/pdf' });

    // While the flyer is read, the zone says so and takes no second file.
    const reading = page();
    const busy = dropZone(reading);
    expect(text(busy)).toContain(t('scan.readingFlyer'));
    expect(busy.props.tabIndex).toBe(-1);
    expect(busy.props['aria-disabled']).toBe(true);
    expect(String(busy.props.className)).toContain('pointer-events-none');
    (fileInput(reading).props.ref as { current: unknown }).current = { click: picker };
    await click(busy);
    (busy.props.onKeyDown as (event: unknown) => void)({ key: ' ', preventDefault() {} });
    (busy.props.onDrop as (event: unknown) => void)({ preventDefault() {}, dataTransfer: { files: [flyer('second.png')] } });
    await flush();
    expect(picker).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    answer(Response.json({ events: [GAME] }));
    await flush();
    const done = page();
    expect(text(done)).toContain(`${t('scan.found')} 1 event`);
    expect(text(dropZone(done))).toContain('rota.pdf');
    // A PDF has no image preview.
    expect(nodes(dropZone(done)).some((n) => n.type === 'img')).toBe(false);
  });

  it('CONTROL-7FF55E50EF0F each found event is a pressed toggle that the person can switch off and back on', async () => {
    const tree = await scanned();
    const [picnic, game] = eventToggles(tree);
    expect(text(picnic)).toContain(PICNIC.summary);
    expect(text(game)).toContain(GAME.summary);
    expect(picnic.props['aria-pressed']).toBe(true);
    expect(game.props['aria-pressed']).toBe(true);
    expect(text(tree)).toContain('2 selected');

    await click(picnic);
    const off = page();
    expect(eventToggles(off)[0].props['aria-pressed']).toBe(false);
    expect(eventToggles(off)[1].props['aria-pressed']).toBe(true);
    expect(text(off)).toContain('1 selected');
    expect(text(byName(off, /^Add 1 /))).toContain(t('scan.toCalendar'));

    await click(eventToggles(off)[0]);
    const on = page();
    expect(eventToggles(on)[0].props['aria-pressed']).toBe(true);
    expect(text(on)).toContain('2 selected');
  });

  it('CONTROL-199C34291B11 Discard throws the found events away without saving anything', async () => {
    const tree = await scanned();
    const discard = byName(tree, t('scan.discard'), 'button');
    expect(discard.props.type).toBe('button');
    await click(discard);
    const after = page();
    expect(eventToggles(after)).toHaveLength(0);
    expect(text(after)).not.toContain(PICNIC.summary);
    // The hint panel is back, and nothing went to the route after the scan.
    expect(text(after)).toContain(t('scan.magicImportInbox'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(h.toasts.success).toEqual([]);
    // The zone is back to its empty prompt, not still showing the flyer just thrown away.
    expect(text(dropZone(after))).toContain('Take a photo or upload a flyer');
    expect(text(dropZone(after))).not.toContain('picnic.png');
    expect(nodes(dropZone(after)).some((n) => n.type === 'img')).toBe(false);
  });

  it('CONTROL-199C34291B11 after Discard the same flyer can be picked again and is scanned again', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ events: [PICNIC] }));
    const target = { files: [flyer()], value: 'C:\\fakepath\\picnic.png' };
    (fileInput(page()).props.onChange as (event: unknown) => void)({ target });
    await flush();
    // The picker is emptied once its file is taken: a browser fires no change
    // event for the file the input already holds, so the same flyer chosen
    // again after Discard would otherwise do nothing.
    expect(target.value).toBe('');
    await click(byName(page(), t('scan.discard'), 'button'));

    fetchMock.mockResolvedValueOnce(Response.json({ events: [PICNIC] }));
    (fileInput(page()).props.onChange as (event: unknown) => void)({ target: { files: [flyer()], value: '' } });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(eventToggles(page())).toHaveLength(1);
  });

  it('CONTROL-ECB93A7591BC Add to calendar posts only the chosen events, says how many were added, and clears the list', async () => {
    const tree = await scanned();
    await click(eventToggles(tree)[0]);
    const chosen = page();
    const add = byName(chosen, /^Add 1 /, 'button');
    expect(add.props.disabled).toBe(false);

    let answer: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    void (add.props.onClick as () => Promise<void>)();
    await settle();
    // Pending: the button shows its spinner state and cannot be pressed twice.
    const pending = byName(page(), /^Add 1 /, 'button');
    expect(pending.props['data-loading']).toBe(true);
    expect(pending.props.disabled).toBe(true);
    expect(sentBody(1)).toEqual({ confirm: [GAME] });

    answer(Response.json({ created: 1 }));
    await flush();
    expect(h.toasts.success).toEqual([t('scan.addedEventToCalendarOne', { count: 1 })]);
    const after = page();
    expect(eventToggles(after)).toHaveLength(0);
    expect(text(dropZone(after))).toContain('Take a photo or upload a flyer');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('CONTROL-ECB93A7591BC Add is disabled with nothing chosen, and a refused save keeps the list and shows the reason', async () => {
    const tree = await scanned();
    await click(eventToggles(tree)[0]);
    await click(eventToggles(page())[1]);
    const none = byName(page(), /^Add 0 /, 'button');
    expect(none.props.disabled).toBe(true);
    await click(none);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await click(eventToggles(page())[0]);
    await click(eventToggles(page())[1]);
    fetchMock.mockResolvedValueOnce(Response.json({ error: t('flyer.couldNotSaveTheCalendar') }, { status: 500 }));
    await click(byName(page(), /^Add 2 /, 'button'));
    expect(sentBody(1)).toEqual({ confirm: [PICNIC, GAME] });
    expect(h.toasts.error).toEqual([t('flyer.couldNotSaveTheCalendar')]);
    expect(h.toasts.success).toEqual([]);
    const after = page();
    expect(eventToggles(after)).toHaveLength(2);
    expect(byName(after, /^Add 2 /, 'button').props.disabled).toBe(false);

    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await click(byName(after, /^Add 2 /, 'button'));
    expect(h.toasts.error.at(-1)).toBe(t('scanModule.networkErrorPleaseTryAgain'));
    expect(eventToggles(page())).toHaveLength(2);
  });

  it('CONTROL-46DDE429CAE6 the Magic Import Inbox link goes to the inbox, and steps aside while events are listed', async () => {
    const first = page();
    const link = byName(first, t('scan.magicImportInbox'), 'a');
    expect(link.props.href).toBe('/dashboard/inbox');
    expect(existsSync('app/(app)/dashboard/inbox/page.tsx')).toBe(true);
    expect(text(first)).toContain(t('scan.worksGreatWithSchoolNewslettersPicture'));

    const listed = await scanned();
    expect(nodes(listed).some((n) => n.type === 'a')).toBe(false);
  });
});
