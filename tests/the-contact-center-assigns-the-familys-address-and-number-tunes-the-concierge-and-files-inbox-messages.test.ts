// components/modules/contact-center-module.tsx — the Family Operations Center
// (/dashboard/contact-center). A parent claims the family's @bubaly.com address
// and requests its phone number, switches the AI concierge on or off and sets
// its greeting and urgent fallback number; a parent or adult marks inbox
// messages read or archives them. Every control is driven here the way a user
// would — type, click — and the outcome is read from the server action it
// calls, the router refresh that brings the new server props, and the screen
// (the error banner, the disabled state, the accessible names).
//
// The REAL ContactCenterModule, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the four server actions, the router, the
// locale provider (the real en-US catalogue) and React's hooks (slots).
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { InboxRow } from '@/app/(app)/dashboard/contact-center/page';
import { allByName, byName, change, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const boundary = vi.hoisted(() => ({
  refresh: vi.fn(),
  assignEmailAction: vi.fn(),
  provisionNumberAction: vi.fn(),
  updateConciergeAction: vi.fn(),
  setMessageStatusAction: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: boundary.refresh, push: vi.fn() }) }));
vi.mock('@/app/(app)/dashboard/contact-center/actions', () => ({
  assignEmailAction: boundary.assignEmailAction,
  provisionNumberAction: boundary.provisionNumberAction,
  updateConciergeAction: boundary.updateConciergeAction,
  setMessageStatusAction: boundary.setMessageStatusAction,
}));

const { ContactCenterModule } = await import('@/components/modules/contact-center-module');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
type Props = Parameters<typeof ContactCenterModule>[0];

const CHANNEL = {
  family_id: FAMILY, email_local: 'rivera', phone_number: null, ai_concierge_enabled: true,
  ai_greeting: 'Hello from the Riveras', forward_to_phone: '+15555550123', provisioning_status: 'none',
} as unknown as NonNullable<Props['channel']>;

const NEW_EMAIL: InboxRow = {
  id: 'msg-new', channel: 'email', direction: 'inbound', from_addr: 'school@example.com', to_addr: 'rivera@bubaly.com',
  subject: 'Trip', body: 'The class trip is on Friday', ai_summary: null, ai_intent: 'school', status: 'new',
  occurred_at: '2026-10-10T12:00:00.000Z',
};
const READ_SMS: InboxRow = {
  id: 'msg-read', channel: 'voice', direction: 'inbound', from_addr: '+15555550142', to_addr: '+15555550100',
  subject: null, body: 'Dentist confirming Tuesday', ai_summary: 'Dentist appointment confirmed', ai_intent: 'other', status: 'read',
  occurred_at: '2026-10-09T12:00:00.000Z',
};
const ARCHIVED: InboxRow = {
  id: 'msg-archived', channel: 'email', direction: 'inbound', from_addr: 'club@example.com', to_addr: 'rivera@bubaly.com',
  subject: null, body: 'Old newsletter', ai_summary: null, ai_intent: 'other', status: 'archived',
  occurred_at: '2026-10-01T12:00:00.000Z',
};

let props: Props;
const page = () => render(h.hooks, createElement(ContactCenterModule, props));

/** The control inside the <label> whose caption is `caption` — the label names it. */
function labelled(tree: ReturnType<typeof page>, caption: string, type: string): { label: Node; field: Node } {
  const labels = nodes(tree).filter((node) => node.type === 'label'
    && nodes(node.props.children as never).some((child) => child.type === 'span' && text(child) === caption));
  expect(labels).toHaveLength(1);
  const fields = nodes(labels[0].props.children as never).filter((node) => node.type === type);
  expect(fields).toHaveLength(1);
  return { label: labels[0], field: fields[0] };
}

const alert = (tree: ReturnType<typeof page>) => nodes(tree).find((node) => node.props.role === 'alert');
/** The inbox item for one message. */
const item = (tree: ReturnType<typeof page>, id: string) => {
  const found = nodes(tree).find((node) => node.type === 'li' && node.props.id === `inbox-message-${id}`);
  if (!found) throw new Error(`no inbox item ${id}`);
  return found;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  h.timeZone = 'UTC';
  for (const fn of Object.values(boundary)) fn.mockReset();
  boundary.assignEmailAction.mockResolvedValue({ ok: true, local: 'x' });
  boundary.provisionNumberAction.mockResolvedValue({ ok: true, pending: true });
  boundary.updateConciergeAction.mockResolvedValue({ ok: true });
  boundary.setMessageStatusAction.mockResolvedValue({ ok: true });
  props = {
    channel: CHANNEL, messages: [NEW_EMAIL, READ_SMS, ARCHIVED], smsReplyStatuses: {},
    suggestedLocal: 'rivera', twilioReady: true, canManage: true, canFile: true,
  };
});
afterEach(() => { vi.useRealTimers(); });

describe('the family address', () => {
  it('CONTROL-35755D1779E0 the email address name field is named, starts at the current address and normalises what is typed', () => {
    let tree = page();
    expect(text(tree)).toContain('rivera@bubaly.com');
    const field = byName(tree, t('contactCenter.emailAddressName'), 'input');
    expect(t('contactCenter.emailAddressName')).toBe('Email address name');
    expect(field.props.value).toBe('rivera');
    expect(field.props.placeholder).toBe('smith-family');

    change(field, 'Garcia Lopez!');
    tree = page();
    expect(byName(tree, 'Email address name', 'input').props.value).toBe('garcialopez');
  });

  it('CONTROL-35755D1779E0 an address with a dash or dot can be typed key by key, and is claimed as typed', async () => {
    // The field's own example, typed one key at a time as a parent would.
    for (const typed of ['smith-family', 'the.riveras']) {
      resetHookSlots(h.hooks);
      let tree = page();
      change(byName(tree, 'Email address name', 'input'), '');
      for (const key of typed) {
        tree = page();
        const field = byName(tree, 'Email address name', 'input');
        change(field, `${String(field.props.value)}${key}`);
      }
      tree = page();
      expect(byName(tree, 'Email address name', 'input').props.value).toBe(typed);
      await click(byName(tree, 'Update', 'button'));
      expect(boundary.assignEmailAction).toHaveBeenLastCalledWith(typed);
    }

    // Half-typed — ending on the separator — it is shown, but not yet claimable;
    // what cannot be in an address is still dropped as it is typed.
    resetHookSlots(h.hooks);
    change(byName(page(), 'Email address name', 'input'), 'Smith--');
    const tree = page();
    expect(byName(tree, 'Email address name', 'input').props.value).toBe('smith-');
    expect(byName(tree, 'Update', 'button').props.disabled).toBe(true);
    change(byName(tree, 'Email address name', 'input'), '-Smith Family!');
    expect(byName(page(), 'Email address name', 'input').props.value).toBe('smithfamily');
  });

  it('CONTROL-8A433A5EB547 the Update button claims the typed address, refreshes, and is held back while the name is unchanged or invalid', async () => {
    let tree = page();
    const update = byName(tree, 'Update', 'button');
    expect(update.props.type).toBe('button');
    // Unchanged from the stored address: nothing to save.
    expect(update.props.disabled).toBe(true);

    change(byName(tree, 'Email address name', 'input'), 'ab');
    tree = page();
    expect(byName(tree, 'Update', 'button').props.disabled).toBe(true);

    change(byName(tree, 'Email address name', 'input'), 'garcia');
    tree = page();
    const ready = byName(tree, 'Update', 'button');
    expect(ready.props.disabled).toBe(false);
    await click(ready);
    expect(boundary.assignEmailAction).toHaveBeenCalledWith('garcia');
    expect(boundary.refresh).toHaveBeenCalledTimes(1);
    expect(alert(page())).toBeUndefined();
  });

  it('CONTROL-8A433A5EB547 with no address yet the button reads Assign, and a refusal is shown in the alert without a refresh', async () => {
    props = { ...props, channel: { ...CHANNEL, email_local: null } as never, suggestedLocal: 'okafor' };
    let tree = page();
    expect(text(tree)).toContain(t('contactCenter.notAssignedYet'));
    expect(byName(tree, 'Email address name', 'input').props.value).toBe('okafor');
    boundary.assignEmailAction.mockResolvedValue({ ok: false, error: 'That address is already taken.' });
    const assign = byName(tree, 'Assign', 'button');
    expect(assign.props.disabled).toBe(false);
    await click(assign);
    expect(boundary.assignEmailAction).toHaveBeenCalledWith('okafor');
    expect(boundary.refresh).not.toHaveBeenCalled();
    tree = page();
    expect(text(alert(tree))).toBe('That address is already taken.');
  });

  it('a member who is not a parent sees the address but no field to change it', () => {
    props = { ...props, canManage: false };
    const tree = page();
    expect(text(tree)).toContain('rivera@bubaly.com');
    expect(allByName(tree, 'Email address name')).toHaveLength(0);
    expect(allByName(tree, 'Update')).toHaveLength(0);
    expect(allByName(tree, t('contactCenter.getANumber'))).toHaveLength(0);
    expect(allByName(tree, t('contactCenter.saveConciergeSettings').trim())).toHaveLength(0);
  });
});

describe('the family number', () => {
  it('CONTROL-9DDE4642F54C the preferred area code field is named, numeric, and keeps at most three digits', () => {
    let tree = page();
    const field = byName(tree, t('contactCenter.preferredAreaCode'), 'input');
    expect(t('contactCenter.preferredAreaCode')).toBe('Preferred area code');
    expect(field.props.inputMode).toBe('numeric');
    expect(field.props.value).toBe('');
    change(field, '(41) 5-99');
    tree = page();
    expect(byName(tree, 'Preferred area code', 'input').props.value).toBe('415');
  });

  it('CONTROL-F21B24576A3B the Get a number button requests a number in the typed area code and refreshes', async () => {
    let tree = page();
    change(byName(tree, 'Preferred area code', 'input'), '212');
    tree = page();
    const get = byName(tree, 'Get a number', 'button');
    expect(get.props.type).toBe('button');
    expect(get.props.disabled).toBe(false);
    await click(get);
    expect(boundary.provisionNumberAction).toHaveBeenCalledWith('212');
    expect(boundary.refresh).toHaveBeenCalledTimes(1);

    // The refreshed server props: the request is pending.
    props = { ...props, channel: { ...CHANNEL, provisioning_status: 'pending' } as never };
    tree = page();
    expect(text(tree)).toContain(t('contactCenter.requestedActivatingShortly'));
  });

  it('CONTROL-F21B24576A3B a refused number request is shown in the alert', async () => {
    boundary.provisionNumberAction.mockResolvedValue({ ok: false, error: 'Could not provision a number.' });
    const tree = page();
    await click(byName(tree, 'Get a number', 'button'));
    expect(boundary.provisionNumberAction).toHaveBeenCalledWith('');
    expect(boundary.refresh).not.toHaveBeenCalled();
    expect(text(alert(page()))).toBe('Could not provision a number.');
  });

  it('once the family has a number it is shown and the request controls are gone', () => {
    props = { ...props, channel: { ...CHANNEL, phone_number: '+14155550100', provisioning_status: 'active' } as never };
    const tree = page();
    expect(allByName(tree, 'Get a number')).toHaveLength(0);
    expect(allByName(tree, 'Preferred area code')).toHaveLength(0);
    expect(text(tree)).toMatch(/415/);
  });
});

describe('the AI concierge', () => {
  it('CONTROL-F8F8C24D54E9 the On/Off switch turns the concierge off when on, and on when off', async () => {
    let tree = page();
    const on = byName(tree, 'On', 'button');
    expect(on.props.type).toBe('button');
    await click(on);
    expect(boundary.updateConciergeAction).toHaveBeenLastCalledWith({ enabled: false });
    expect(boundary.refresh).toHaveBeenCalledTimes(1);

    props = { ...props, channel: { ...CHANNEL, ai_concierge_enabled: false } as never };
    tree = page();
    expect(allByName(tree, 'On')).toHaveLength(0);
    await click(byName(tree, 'Off', 'button'));
    expect(boundary.updateConciergeAction).toHaveBeenLastCalledWith({ enabled: true });
  });

  it('CONTROL-6FA749283ECE CONTROL-509413DAD018 the Greeting label names its textarea, which starts at the saved greeting and takes a new one', () => {
    let tree = page();
    const { label, field } = labelled(tree, t('contactCenter.greeting'), 'textarea');
    expect(t('contactCenter.greeting')).toBe('Greeting');
    expect(label.type).toBe('label');
    expect(field.props.value).toBe('Hello from the Riveras');
    expect(field.props.placeholder).toBe(t('contactCenter.hiYouveReachedTheSmithsI'));
    change(field, 'You have reached the Rivera house');
    tree = page();
    expect(labelled(tree, 'Greeting', 'textarea').field.props.value).toBe('You have reached the Rivera house');
  });

  it('CONTROL-65722FE51488 CONTROL-E9ACBDDCA8D1 the Urgent fallback number label names its input, which starts at the saved number and takes a new one', () => {
    let tree = page();
    const { field } = labelled(tree, t('contactCenter.urgentFallbackNumber'), 'input');
    expect(t('contactCenter.urgentFallbackNumber')).toBe('Urgent fallback number');
    expect(field.props.value).toBe('+15555550123');
    change(field, '+44 20 7946 0958');
    tree = page();
    expect(labelled(tree, 'Urgent fallback number', 'input').field.props.value).toBe('+44 20 7946 0958');
  });

  it('CONTROL-1C2298E2BF9B Save concierge settings sends the typed greeting and trimmed fallback, and a blank fallback as null', async () => {
    let tree = page();
    change(labelled(tree, 'Greeting', 'textarea').field, 'You have reached the Rivera house');
    change(labelled(tree, 'Urgent fallback number', 'input').field, '  +442079460958  ');
    tree = page();
    const save = byName(tree, t('contactCenter.saveConciergeSettings'), 'button');
    expect(save.props.type).toBe('button');
    await click(save);
    expect(boundary.updateConciergeAction).toHaveBeenLastCalledWith({ greeting: 'You have reached the Rivera house', forwardTo: '+442079460958' });
    expect(boundary.refresh).toHaveBeenCalledTimes(1);

    change(labelled(page(), 'Urgent fallback number', 'input').field, '   ');
    await click(byName(page(), 'Save concierge settings', 'button'));
    expect(boundary.updateConciergeAction).toHaveBeenLastCalledWith({ greeting: 'You have reached the Rivera house', forwardTo: null });
  });

  it('CONTROL-1C2298E2BF9B a refused fallback number is shown in the alert, and the next attempt clears it', async () => {
    boundary.updateConciergeAction.mockResolvedValueOnce({ ok: false, error: 'Enter the fallback number in international form, for example +15551234567.' });
    let tree = page();
    change(labelled(tree, 'Urgent fallback number', 'input').field, '555 1234');
    await click(byName(page(), 'Save concierge settings', 'button'));
    expect(boundary.refresh).not.toHaveBeenCalled();
    tree = page();
    expect(text(alert(tree))).toBe('Enter the fallback number in international form, for example +15551234567.');
    expect(alert(tree)?.type).toBe('p');

    change(labelled(tree, 'Urgent fallback number', 'input').field, '+15551234567');
    await click(byName(page(), 'Save concierge settings', 'button'));
    expect(alert(page())).toBeUndefined();
    expect(boundary.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('the inbox', () => {
  it('CONTROL-41208E513D9A Mark read files that one message as read, and is not offered on a message already read', async () => {
    const tree = page();
    expect(allByName(item(tree, 'msg-read'), 'Mark read')).toHaveLength(0);
    expect(allByName(item(tree, 'msg-archived'), 'Mark read')).toHaveLength(1);
    const mark = byName(item(tree, 'msg-new'), t('contactCenter.markRead'), 'button');
    expect(t('contactCenter.markRead')).toBe('Mark read');
    expect(mark.props.type).toBe('button');
    await click(mark);
    expect(boundary.setMessageStatusAction).toHaveBeenCalledTimes(1);
    expect(boundary.setMessageStatusAction).toHaveBeenCalledWith('msg-new', 'read');
    expect(boundary.refresh).toHaveBeenCalledTimes(1);

    // The refreshed server props: the message is read, and the control is gone.
    props = { ...props, messages: [{ ...NEW_EMAIL, status: 'read' }, READ_SMS, ARCHIVED] };
    expect(allByName(item(page(), 'msg-new'), 'Mark read')).toHaveLength(0);
  });

  it('CONTROL-387EE936D56F Archive files that one message away, and a refusal is shown in the alert', async () => {
    let tree = page();
    expect(allByName(item(tree, 'msg-archived'), 'Archive')).toHaveLength(0);
    const archive = byName(item(tree, 'msg-read'), t('contactCenter.archive'), 'button');
    expect(t('contactCenter.archive')).toBe('Archive');
    await click(archive);
    expect(boundary.setMessageStatusAction).toHaveBeenCalledWith('msg-read', 'archived');
    expect(boundary.refresh).toHaveBeenCalledTimes(1);

    boundary.setMessageStatusAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent or adult can file a message.' });
    await click(byName(item(page(), 'msg-new'), 'Archive', 'button'));
    expect(boundary.setMessageStatusAction).toHaveBeenLastCalledWith('msg-new', 'archived');
    expect(boundary.refresh).toHaveBeenCalledTimes(1);
    tree = page();
    expect(text(alert(tree))).toBe('Only a parent or adult can file a message.');
  });

  it('a member who may not file sees the messages without Mark read or Archive', () => {
    props = { ...props, canFile: false };
    const tree = page();
    expect(text(tree)).toContain('The class trip is on Friday');
    expect(allByName(tree, 'Mark read')).toHaveLength(0);
    expect(allByName(tree, 'Archive')).toHaveLength(0);
  });
});
