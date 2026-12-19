// app/(app)/admin/settings/social-links/social-links-form.tsx — the site
// admin's form for Bubaly's own social profile URLs. Six labelled URL fields
// (one per platform), a footer preview that dims the icons still on the brand
// default, and one Save button that posts every field plus the revision the
// form was built from to saveSocialLinksAction (a compare-and-set replace).
//
// The REAL SocialLinksForm, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: React's hooks (slots), the locale
// provider (the real en-US catalogue), the toast, and the server action.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { SaveSocialLinksResult } from '@/app/(app)/admin/settings/social-links/actions';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const save = vi.hoisted(() => vi.fn<(formData: FormData) => Promise<unknown>>());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/app/(app)/admin/settings/social-links/actions', () => ({ saveSocialLinksAction: save }));

const { SocialLinksForm } = await import('@/app/(app)/admin/settings/social-links/social-links-form');

// English typed out, never looked up, so a missing catalogue key fails.
const UPDATED = 'Social links updated';
const MUST_BE_HTTPS = 'Must be a full https:// URL to be published.';
const CONFLICT = 'The saved social links changed since this page loaded, so nothing was saved. Reload to see what is stored now, then save again.';

const STORED = { facebook: 'https://www.facebook.com/bubaly-stored', youtube: 'https://www.youtube.com/@stored' };
const REVISION = 'rev-from-page-load';

let props: { links: Record<string, string>; revision: string };
const view = () => render(h.hooks, createElement(SocialLinksForm, props));

function theForm(tree: ReactNode): Node {
  const forms = nodes(tree).filter((n) => n.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
}

/** The input a sighted user finds under the visible platform label. */
function field(tree: ReactNode, label: string): Node {
  const labels = nodes(tree).filter((n) => n.type === 'label' && nodes(n.props.children as ReactNode).some((c) => c.type === 'span' && text(c) === label));
  expect(labels).toHaveLength(1);
  const inputs = nodes(labels[0].props.children as ReactNode).filter((n) => n.type === 'input');
  expect(inputs).toHaveLength(1);
  return inputs[0];
}

function type(input: Node, value: string) {
  (input.props.onChange as (e: unknown) => void)({ target: { value } });
}

function saveButton(tree: ReactNode): Node {
  const buttons = nodes(tree).filter((n) => n.type === 'button');
  expect(buttons).toHaveLength(1);
  expect(text(buttons[0]).trim()).toBe('Save social links');
  return buttons[0];
}

/** What the browser posts for a form action: every named, enabled field's current value. */
function formDataOf(formNode: Node): FormData {
  const fd = new FormData();
  for (const n of nodes(formNode.props.children as ReactNode)) {
    if (typeof n.props.name !== 'string' || n.props.disabled) continue;
    fd.append(n.props.name, String(n.props.value ?? n.props.defaultValue ?? ''));
  }
  return fd;
}

/** Click Save: the submit button submits the form, which runs its action. */
async function clickSave(tree: ReactNode) {
  const button = saveButton(tree);
  expect(button.props.type).toBe('submit');
  expect(button.props.disabled).toBe(false);
  const formNode = theForm(tree);
  await (formNode.props.action as (fd: FormData) => Promise<void>)(formDataOf(formNode));
  await settle();
}

const posted = (call = 0) => Object.fromEntries([...(save.mock.calls[call][0] as FormData).entries()]);

/** The preview icons, by platform label, and whether each is dimmed (on the default). */
function preview(tree: ReactNode) {
  return nodes(tree)
    .filter((n) => n.type === 'span' && typeof n.props.title === 'string')
    .map((n) => ({ title: n.props.title as string, dimmed: String(n.props.className).includes('text-muted/45') }));
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  save.mockReset();
  props = { links: { ...STORED }, revision: REVISION };
});

describe('the social links form', () => {
  it('CONTROL-EBA530C47BC0 each platform field is labelled by its platform name and shows what is stored', () => {
    const tree = view();
    const expected: [string, string, string][] = [
      ['Facebook', 'facebook', STORED.facebook],
      ['YouTube', 'youtube', STORED.youtube],
      ['X', 'x', ''],
      ['Instagram', 'instagram', ''],
      ['LinkedIn', 'linkedin', ''],
      ['TikTok', 'tiktok', ''],
    ];
    const inputs = nodes(tree).filter((n) => n.type === 'input' && n.props.type === 'url');
    expect(inputs).toHaveLength(expected.length);
    for (const [label, name, value] of expected) {
      const input = field(tree, label);
      expect(input.props.name).toBe(name);
      expect(input.props.value).toBe(value);
      expect(input.props.type).toBe('url');
      expect(input.props.inputMode).toBe('url');
      expect(input.props['aria-invalid']).toBe(false);
    }
    expect(field(tree, 'X').props.placeholder).toBe('https://x.com/bubaly');
  });

  it('CONTROL-A21B70959F9F typing a URL into a field updates it, flags a non-https URL inline, and lights its preview icon once valid', async () => {
    let tree = view();
    const x = () => field(tree, 'X');
    expect(x().props.name).toBe('x');
    expect(preview(tree).find((p) => p.title.startsWith('X —'))).toEqual({ title: 'X — https://x.com/bubaly', dimmed: true });

    type(x(), 'http://x.com/not-secure');
    tree = view();
    expect(x().props.value).toBe('http://x.com/not-secure');
    expect(x().props['aria-invalid']).toBe(true);
    expect(String(x().props.className)).toContain('border-danger');
    expect(text(tree)).toContain(MUST_BE_HTTPS);
    expect(preview(tree).find((p) => p.title.startsWith('X —'))!.dimmed).toBe(true);

    type(x(), 'https://x.com/bubaly-team');
    tree = view();
    expect(x().props.value).toBe('https://x.com/bubaly-team');
    expect(x().props['aria-invalid']).toBe(false);
    expect(text(tree)).not.toContain(MUST_BE_HTTPS);
    expect(preview(tree).find((p) => p.title.startsWith('X —'))).toEqual({ title: 'X — https://x.com/bubaly-team', dimmed: false });

    // Clearing a stored field is a deliberate "no account", not an error.
    type(field(tree, 'Facebook'), '');
    tree = view();
    expect(field(tree, 'Facebook').props['aria-invalid']).toBe(false);
    expect(text(tree)).not.toContain(MUST_BE_HTTPS);
    expect(preview(tree).find((p) => p.title.startsWith('Facebook —'))).toEqual({ title: 'Facebook — https://www.facebook.com/bubaly', dimmed: true });

    // What was typed is what Save posts.
    save.mockResolvedValueOnce({ ok: true, saved: { youtube: STORED.youtube, x: 'https://x.com/bubaly-team' }, rejected: [], revision: 'rev-2' } satisfies SaveSocialLinksResult);
    await clickSave(tree);
    expect(posted()).toMatchObject({ x: 'https://x.com/bubaly-team', facebook: '', youtube: STORED.youtube, revision: REVISION });
  });

  it('CONTROL-2EE7D91111F5 submitting the form posts every field and its revision, shows what was saved, and checks the next save against the new revision', async () => {
    let tree = view();
    const hidden = nodes(theForm(tree).props.children as ReactNode).filter((n) => n.props.name === 'revision');
    expect(hidden).toHaveLength(1);
    expect(hidden[0].props.type).toBe('hidden');

    type(field(tree, 'Instagram'), '  https://www.instagram.com/bubaly.home  ');
    tree = view();
    save.mockResolvedValueOnce({
      ok: true,
      saved: { ...STORED, instagram: 'https://www.instagram.com/bubaly.home' },
      rejected: [],
      revision: 'rev-after-first-save',
    } satisfies SaveSocialLinksResult);
    await clickSave(tree);
    expect(save).toHaveBeenCalledTimes(1);
    expect(posted()).toEqual({
      revision: REVISION,
      facebook: STORED.facebook,
      youtube: STORED.youtube,
      x: '',
      instagram: '  https://www.instagram.com/bubaly.home  ',
      linkedin: '',
      tiktok: '',
    });
    tree = view();
    expect(h.toasts.success).toEqual([UPDATED]);
    expect(h.toasts.error).toEqual([]);
    // The screen shows the saved (trimmed) value, and the preview lights it.
    expect(field(tree, 'Instagram').props.value).toBe('https://www.instagram.com/bubaly.home');
    expect(preview(tree).find((p) => p.title.startsWith('Instagram —'))!.dimmed).toBe(false);

    // A second save in the same session is checked against what the first wrote.
    type(field(tree, 'TikTok'), 'https://www.tiktok.com/@bubaly.fam');
    tree = view();
    save.mockResolvedValueOnce({ ok: true, saved: { tiktok: 'https://www.tiktok.com/@bubaly.fam' }, rejected: [], revision: 'rev-3' } satisfies SaveSocialLinksResult);
    await clickSave(tree);
    expect(posted(1)).toMatchObject({ revision: 'rev-after-first-save', tiktok: 'https://www.tiktok.com/@bubaly.fam' });
  });

  it('CONTROL-2EE7D91111F5 a save the server refuses as stale keeps the alert and a reload link on screen and stops further saves', async () => {
    let tree = view();
    type(field(tree, 'LinkedIn'), 'https://www.linkedin.com/company/bubaly-home');
    tree = view();
    save.mockResolvedValueOnce({ ok: false, error: CONFLICT, mustReload: true } satisfies SaveSocialLinksResult);
    await clickSave(tree);
    tree = view();
    expect(h.toasts.error).toEqual([CONFLICT]);
    expect(h.toasts.success).toEqual([]);
    const alerts = nodes(tree).filter((n) => n.props.role === 'alert');
    expect(alerts).toHaveLength(1);
    expect(text(alerts[0])).toContain(CONFLICT);
    const reload = nodes(alerts[0]).filter((n) => n.type === 'a');
    expect(reload).toHaveLength(1);
    expect(text(reload[0])).toBe('Reload this page');
    expect(reload[0].props.href).toBe('/admin/settings/social-links');
    // What was typed is still there, and Save can no longer be clicked.
    expect(field(tree, 'LinkedIn').props.value).toBe('https://www.linkedin.com/company/bubaly-home');
    expect(saveButton(tree).props.disabled).toBe(true);
  });

  it('CONTROL-2EE7D91111F5 a transient failure toasts the error and leaves Save usable', async () => {
    let tree = view();
    save.mockResolvedValueOnce({ ok: false, error: 'Could not save social links.' } satisfies SaveSocialLinksResult);
    await clickSave(tree);
    tree = view();
    expect(h.toasts.error).toEqual(['Could not save social links.']);
    expect(nodes(tree).filter((n) => n.props.role === 'alert')).toHaveLength(0);
    expect(saveButton(tree).props.disabled).toBe(false);
    expect(field(tree, 'Facebook').props.value).toBe(STORED.facebook);
  });

  it('CONTROL-2EE7D91111F5 a field the server rejects is marked on screen and named by its platform label in the toast', async () => {
    let tree = view();
    type(field(tree, 'Facebook'), 'http://facebook.com/bubaly-plain');
    tree = view();
    save.mockResolvedValueOnce({ ok: true, saved: { youtube: STORED.youtube }, rejected: ['facebook'], revision: 'rev-2' } satisfies SaveSocialLinksResult);
    await clickSave(tree);
    expect(posted()).toMatchObject({ facebook: 'http://facebook.com/bubaly-plain' });
    tree = view();
    expect(h.toasts.success).toEqual([]);
    // Named as the admin sees the field (Facebook), not by its internal key.
    expect(h.toasts.error).toEqual(['Saved, but Facebook was not a valid https URL and is not published.']);
    expect(field(tree, 'Facebook').props['aria-invalid']).toBe(true);
    // Editing the rejected field clears the server's mark.
    type(field(tree, 'Facebook'), 'https://www.facebook.com/bubaly-secure');
    tree = view();
    expect(field(tree, 'Facebook').props['aria-invalid']).toBe(false);
  });

  it('CONTROL-2EE7D91111F5 two rejected fields are both named by their platform labels, X included', async () => {
    let tree = view();
    type(field(tree, 'X'), 'x.com/bubaly-no-scheme');
    type(field(tree, 'TikTok'), 'http://tiktok.com/@bubaly-plain');
    tree = view();
    save.mockResolvedValueOnce({ ok: true, saved: { ...STORED }, rejected: ['x', 'tiktok'], revision: 'rev-2' } satisfies SaveSocialLinksResult);
    await clickSave(tree);
    expect(posted()).toMatchObject({ x: 'x.com/bubaly-no-scheme', tiktok: 'http://tiktok.com/@bubaly-plain' });
    tree = view();
    expect(h.toasts.error).toEqual(['Saved, but X, TikTok was not a valid https URL and is not published.']);
    expect(field(tree, 'X').props['aria-invalid']).toBe(true);
    expect(field(tree, 'TikTok').props['aria-invalid']).toBe(true);
  });

  it('CONTROL-B0CC5401C933 the Save social links button is the form submit, and is disabled with a spinner while saving', async () => {
    let tree = view();
    const button = saveButton(tree);
    expect(button.props.type).toBe('submit');
    expect(nodes(theForm(tree))).toContain(button);
    expect(button.props.disabled).toBe(false);

    let answer!: (r: SaveSocialLinksResult) => void;
    save.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    type(field(tree, 'YouTube'), 'https://www.youtube.com/@bubaly-live');
    tree = view();
    const formNode = theForm(tree);
    const running = (formNode.props.action as (fd: FormData) => Promise<void>)(formDataOf(formNode));
    tree = view();
    expect(saveButton(tree).props.disabled).toBe(true);
    const spinning = nodes(saveButton(tree)).filter((n) => String(n.props.className).includes('animate-spin'));
    expect(spinning).toHaveLength(1);
    expect(posted()).toMatchObject({ youtube: 'https://www.youtube.com/@bubaly-live' });

    answer({ ok: true, saved: { youtube: 'https://www.youtube.com/@bubaly-live' }, rejected: [], revision: 'rev-2' });
    await running;
    tree = view();
    expect(saveButton(tree).props.disabled).toBe(false);
    expect(nodes(saveButton(tree)).filter((n) => String(n.props.className).includes('animate-spin'))).toHaveLength(0);
    expect(h.toasts.success).toEqual([UPDATED]);
  });
});
