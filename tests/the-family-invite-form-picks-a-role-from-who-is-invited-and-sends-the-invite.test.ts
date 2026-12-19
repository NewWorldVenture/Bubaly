// components/family/invite-form.tsx — the family invite form inside Settings →
// Family members → Invite. The household picks WHO they are inviting (a preset
// tile that names a role), or the role itself, types an email address, and
// sends: the form writes the `invites` row and asks /api/email/invite to mail
// it, then tells its host whether the email went. Every control on it is driven
// here the way a user would — click, type, pick, submit — and the outcome is
// read from the database, the screen, the toasts and the host callbacks.
//
// The REAL InviteForm and the REAL Field wrapper (so a field is found through
// its <label htmlFor>, as assistive technology finds it), rendered with
// tests/helpers/module-harness.tsx against an InMemorySupabase. Only module
// boundaries are replaced: the Supabase client, app context, toast, the locale
// provider, next/link, the network (`fetch`) and the host-element stand-ins for
// Button, Input and Select.
import { existsSync, readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { INVITABLE_ROLES } from '@/lib/constants/roles';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { byName, change, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
// The real Field (label, hint, aria wiring); Input and Select as the host
// elements they render, which Field wires its a11y props onto like the real ones.
vi.mock('@/components/ui/input', async (original) => ({ ...(await original<object>()), Input: 'input', Select: 'select' }));

const { InviteForm, INVITE_PRESETS } = await import('@/components/family/invite-form');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => { code: string; message: string } | null) | null;
let sent: boolean[];
let cancelled: number;
let fetchMock: ReturnType<typeof vi.fn>;

const screen = () => render(h.hooks, createElement(InviteForm, {
  familyId: FAMILY,
  userId: 'user-1',
  onSent: (emailed: boolean) => { sent.push(emailed); },
  onCancel: () => { cancelled += 1; },
}));

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.calls = [];
  h.fault = null;
  h.toasts = { success: [], error: [] };
  sent = [];
  cancelled = 0;
  Object.assign(h.app, { familyId: FAMILY, userId: 'user-1', role: 'parent' });
  fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/**
 * The control a Field labels: the one its <label htmlFor> names, inside the
 * same Field. (The harness's useId is per component, so every Field's id reads
 * the same; the wrapper keeps the pairing unambiguous.)
 */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'div' && nodes(node.props.children as ReactNode)
    .some((child) => child.type === 'label' && text(child).replace('*', '').trim() === label));
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const inside = nodes(wrapper.props.children as ReactNode);
  const labelNode = inside.find((node) => node.type === 'label')!;
  expect(text(labelNode).replace('*', '').trim()).toBe(label);
  const control = inside.find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`label ${label} labels no control`);
  expect(typeof labelNode.props.htmlFor).toBe('string');
  expect(control.props.id).toBe(labelNode.props.htmlFor);
  return control;
}

/** The text a field's aria-describedby points at (its hint), within its Field. */
function description(tree: ReactNode, control: Node): string {
  const ids = String(control.props['aria-describedby'] ?? '').split(' ').filter(Boolean);
  expect(ids.length).toBeGreaterThan(0);
  const wrapper = nodes(tree).find((node) => node.type === 'div' && nodes(node.props.children as ReactNode).includes(control))!;
  return ids.map((id) => text(nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'p' && node.props.id === id))).join(' ');
}

// What each catalogue said before the correction: "the same authority as you".
const ADULT_NOTE_BEFORE = {
  'de-DE': 'Die Person kommt als Erwachsene dazu — mit denselben Befugnissen wie Sie.',
  'es-ES': 'Entra como adulto, con la misma autoridad que tú.',
  'fr-FR': 'Cette personne rejoint la famille comme adulte, avec la même autorité que vous.',
  'it-IT': 'Entra come adulto, con la tua stessa autorità.',
  'nl-NL': 'Deze persoon komt binnen als volwassene, met dezelfde bevoegdheden als jij.',
  'pt-PT': 'Entra como adulto, com a mesma autoridade que você.',
} as const;

const tile = (tree: ReactNode, labelKey: string) => byName(tree, new RegExp(`^${t(labelKey)}`), 'button');
const invites = () => db.table('invites');
const inviteWrites = () => h.calls.filter((call) => call.table === 'invites' && call.calls.includes('insert'));

describe('the family invite form', () => {
  it('CONTROL-7CA37318B0DE submitting the form writes one invite for this family from this sender, normalises the address, and mails it', async () => {
    const tree = screen();
    const theForm = form(tree);
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(1);
    // The form holds every control: tiles, both fields and both buttons.
    expect(nodes(theForm).filter((node) => node.type === 'button')).toHaveLength(INVITE_PRESETS.length + 2);
    expect(text(theForm)).toContain(t('inviteForm.whoAreYouInviting'));

    const email = field(tree, t('settings.emailAddress'));
    expect(email.props.name).toBe('email');
    await submit(theForm, { email: '  Grandma.Rose@Example.TEST ' });

    expect(invites()).toEqual([expect.objectContaining({
      family_id: FAMILY, email: 'grandma.rose@example.test', role: 'adult', invited_by: 'user-1',
    })]);
    const id = invites()[0].id;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/email/invite');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ inviteId: id });
    expect(sent).toEqual([true]);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-AFAE79933BC3 a who-are-you-inviting tile picks its role: it is pressed, the role box and the note follow, and the invite carries that role', async () => {
    let tree = screen();
    // Each tile is a plain button named by the person it describes.
    expect(INVITE_PRESETS.map((p) => tile(tree, p.labelKey).props.type)).toEqual(['button', 'button', 'button', 'button']);
    // Adult is the starting role, so only its tile is pressed.
    expect(INVITE_PRESETS.map((p) => tile(tree, p.labelKey).props['aria-pressed'])).toEqual([false, false, true, false]);
    expect(text(tile(tree, 'inviteForm.presetGrandparent'))).toBe(`${t('inviteForm.presetGrandparent')}${t('inviteForm.presetGrandparentWhat')}`);

    await click(tile(tree, 'inviteForm.presetGrandparent'));
    tree = screen();
    expect(INVITE_PRESETS.map((p) => tile(tree, p.labelKey).props['aria-pressed'])).toEqual([true, false, false, false]);
    const role = field(tree, t('settings.role'));
    expect(role.props.value).toBe('guest');
    expect(description(tree, role)).toBe(t('inviteForm.presetGrandparentNote'));

    await click(tile(tree, 'inviteForm.presetCaregiver'));
    tree = screen();
    expect(INVITE_PRESETS.map((p) => tile(tree, p.labelKey).props['aria-pressed'])).toEqual([false, true, false, false]);
    expect(field(tree, t('settings.role')).props.value).toBe('caregiver');
    expect(description(tree, field(tree, t('settings.role')))).toBe(t('inviteForm.presetCaregiverNote'));

    // Clicking a tile writes nothing on its own.
    expect(inviteWrites()).toEqual([]);
    await submit(form(tree), { email: 'sitter@example.test' });
    expect(invites()).toEqual([expect.objectContaining({ email: 'sitter@example.test', role: 'caregiver' })]);
    expect(sent).toEqual([true]);
  });

  it('CONTROL-AFAE79933BC3 the Another parent or adult tile does not promise the invitee the parent sender\'s authority', async () => {
    // Only a parent opens this form (Settings shows Invite to an admin alone),
    // and an adult is a manager, not an admin: billing, closing the family and
    // granting `parent` stay with parents. So "the same authority as you" was
    // never true for the person reading it.
    let tree = screen();
    await click(tile(tree, 'inviteForm.presetGrandparent'));
    tree = screen();
    await click(tile(tree, 'inviteForm.presetAdult'));
    tree = screen();
    expect(INVITE_PRESETS.map((p) => tile(tree, p.labelKey).props['aria-pressed'])).toEqual([false, false, true, false]);
    const role = field(tree, t('settings.role'));
    expect(role.props.value).toBe('adult');
    const note = description(tree, role);
    expect(note).toBe(t('inviteForm.presetAdultNote'));
    expect(note).not.toMatch(/same authority/i);
    expect(note).toMatch(/billing/i);
    expect(note).toMatch(/parents/i);
    // Every shipped catalogue carries the same correction.
    for (const locale of ['de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'] as const) {
      const catalogue = JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
      expect(catalogue['inviteForm.presetAdultNote'], locale).not.toBe(ADULT_NOTE_BEFORE[locale]);
    }
  });

  it('CONTROL-ED4ABBAC90ED the email address field is a labelled, required email input; a blank address is refused and an entered one is what is invited', async () => {
    const tree = screen();
    const email = field(tree, t('settings.emailAddress'));
    expect(email.type).toBe('input');
    expect(email.props.name).toBe('email');
    expect(email.props.type).toBe('email');
    expect(email.props['aria-required']).toBe(true);
    expect(email.props.autoFocus).toBe(true);

    // A blank address (only spaces) writes nothing and says why.
    await submit(form(tree), { email: '   ' });
    expect(h.toasts.error).toEqual([t('settingsModule.emailIsRequired')]);
    expect(inviteWrites()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sent).toEqual([]);

    await submit(form(screen()), { email: 'Uncle.Bo@Example.TEST' });
    expect(invites().map((row) => row.email)).toEqual(['uncle.bo@example.test']);
    expect(sent).toEqual([true]);
  });

  it('CONTROL-6727E60D0675 the role box offers the invitable roles by name, a pick by hand is what is invited, and the matching tile and note follow it', async () => {
    let tree = screen();
    const role = field(tree, t('settings.role'));
    expect(role.type).toBe('select');
    expect(role.props.name).toBe('role');
    expect(role.props.value).toBe('adult');
    const options = nodes(role.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((o) => o.props.value)).toEqual(INVITABLE_ROLES);
    expect(options.map((o) => text(o))).toEqual(INVITABLE_ROLES.map((r) => t(`trustRole.${r}`)));
    expect(description(tree, role)).toBe(t('inviteForm.presetAdultNote'));

    change(role, 'teen');
    tree = screen();
    const picked = field(tree, t('settings.role'));
    expect(picked.props.value).toBe('teen');
    expect(description(tree, picked)).toBe(t('inviteForm.presetTeenNote'));
    expect(INVITE_PRESETS.map((p) => tile(tree, p.labelKey).props['aria-pressed'])).toEqual([false, false, false, true]);

    // The role written is the one in the box, not a default.
    await submit(form(tree), { email: 'cousin@example.test' });
    expect(invites()).toEqual([expect.objectContaining({ email: 'cousin@example.test', role: 'teen' })]);
  });

  it('CONTROL-DE9196CF89F1 the Access & Sharing link points at the trust page where time-limited access is granted', () => {
    const tree = screen();
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const link = byName(tree, t('inviteForm.accessSharing'), 'a');
    expect(link).toBe(links[0]);
    expect(link.props.href).toBe('/dashboard/trust');
    expect(existsSync('app/(app)/dashboard/trust/page.tsx')).toBe(true);
    // The sentence it finishes sits right before it.
    expect(text(tree)).toContain(`${t('inviteForm.timeLimitedAccessIsGranted')}${t('inviteForm.accessSharing')}`);
  });

  it('CONTROL-17DC02BF9B18 the Cancel button is a plain button that hands back to the host without writing an invite', async () => {
    const tree = screen();
    const cancel = byName(tree, t('settings.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    expect(cancel.props.disabled).toBe(false);
    await click(cancel);
    expect(cancelled).toBe(1);
    expect(inviteWrites()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  describe('the Send invite button', () => {
    it('CONTROL-76C06B9C5B6F Send invite is the form submit; it shows pending and ignores a second press while the invite is sent, then reports a failed email as not emailed', async () => {
      const tree = screen();
      const send = byName(tree, t('settings.sendInvite'), 'button');
      expect(send.props.type).toBe('submit');
      expect(nodes(form(tree)).includes(send)).toBe(true);
      expect(send.props.disabled).toBe(false);

      let answer: (value: Response) => void = () => {};
      fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
      const first = submit(form(tree), { email: 'aunt@example.test' });
      await settle();

      // Mid-send: the row exists, the email is in flight, and the button is busy.
      const busy = screen();
      const pending = byName(busy, t('settings.sendInvite'), 'button');
      expect(pending.props.disabled).toBe(true);
      expect(pending.props['data-loading']).toBe(true);
      await submit(form(busy), { email: 'aunt@example.test' });
      expect(invites()).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // The provider refused the send: the invite stands, but it is not "sent".
      answer(new Response('{}', { status: 502 }));
      await first;
      expect(sent).toEqual([false]);
      expect(byName(screen(), t('settings.sendInvite'), 'button').props.disabled).toBe(false);
    });

    it('CONTROL-76C06B9C5B6F a network failure on the email is reported as not emailed, not as a failed invite', async () => {
      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await submit(form(screen()), { email: 'friend@example.test' });
      expect(invites()).toHaveLength(1);
      expect(sent).toEqual([false]);
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-76C06B9C5B6F a refused invite write shows the reason, sends no email, and leaves the button usable', async () => {
      const refusal = { message: 'duplicate key value violates unique constraint "invites_family_email_key"', code: '23505' };
      faultOn = (table, calls) => (table === 'invites' && calls.some((c) => c.method === 'insert') ? refusal : null);
      await submit(form(screen()), { email: 'twice@example.test' });
      expect(h.toasts.error).toEqual([describeDbError(refusal, t('settingsModule.failed'))]);
      expect(invites()).toEqual([]);
      expect(h.toasts.error[0]).not.toBe('');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(sent).toEqual([]);
      expect(byName(screen(), t('settings.sendInvite'), 'button').props.disabled).toBe(false);
    });

    it('CONTROL-76C06B9C5B6F a non-manager cannot send an invite from the form', async () => {
      Object.assign(h.app, { role: 'teen' });
      await submit(form(screen()), { email: 'someone@example.test' });
      expect(h.toasts.error).toEqual([t('settingsModule.failed')]);
      expect(inviteWrites()).toEqual([]);
      expect(sent).toEqual([]);
    });
  });
});
