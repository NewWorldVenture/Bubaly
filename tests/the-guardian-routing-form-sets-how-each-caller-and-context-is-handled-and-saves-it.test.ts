// components/guardian/routing-settings.tsx — the call-routing form at the foot
// of /guardian/settings (app/(app)/guardian/settings/page.tsx). Three tabs:
// "Routing Rules" picks a routing mode per caller trust tier, "AI Persona"
// edits the assistant's name and the two greetings, and "Context Modes" picks a
// mode per context (driving, meeting, …). "Save Settings" sends the whole form
// through upsertMemberProfileAction and answers with a toast.
//
// The REAL RoutingSettings, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server action, the toast, the locale
// provider (the real en-US catalogue) and the ErrorState primitive.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { ROUTING_MODE_DESCRIPTION_KEYS, ROUTING_MODE_LABEL_KEYS, type RoutingMode } from '@/lib/guardian/pipeline';
import { TRUST_LABEL_KEYS, type TrustLevel } from '@/lib/guardian/trust';
import { routingDefaults, type GuardianProfileWrite, type RoutingProfile, type RoutingProfileSource } from '@/lib/guardian/routing-form';
import { byName, change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({ upsert: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/app/(app)/guardian/actions', () => ({ upsertMemberProfileAction: server.upsert }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);

const { RoutingSettings } = await import('@/components/guardian/routing-settings');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const MEMBER = { id: 'mem-1', display_name: 'Rosa' };
const stored = (over: Partial<RoutingProfile> = {}): RoutingProfileSource => ({
  status: 'ok',
  profile: { ...routingDefaults(MEMBER.id), id: 'prof-1', ...over },
});

let source: RoutingProfileSource;
const screen = () => render(h.hooks, createElement(RoutingSettings, { profile: source, member: MEMBER }));

const lastSave = () => server.upsert.mock.calls.at(-1)![0] as GuardianProfileWrite;
const tab = (tree: ReactNode, name: string) => byName(tree, name, 'button');
const saveButton = (tree: ReactNode) => byName(tree, /^(Save Settings|Saving…)$/, 'button');

/** One keyed row (a trust tier or a context) and the mode button inside it. */
function row(tree: ReactNode, key: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div' && node.key === key);
  if (!found) throw new Error(`no row ${key}`);
  return found;
}
const modeButton = (tree: ReactNode, rowKey: string, mode: RoutingMode) =>
  byName(row(tree, rowKey).props.children as ReactNode, t(ROUTING_MODE_LABEL_KEYS[mode]), 'button');

/** The field a visible caption points at, through htmlFor/id. */
function labelled(tree: ReactNode, caption: string): Node {
  const label = nodes(tree).find((node) => node.type === 'label' && text(node) === caption);
  if (!label) throw new Error(`no label ${caption}`);
  const target = label.props.htmlFor;
  expect(typeof target).toBe('string');
  const field = nodes(tree).filter((node) => (node.type === 'input' || node.type === 'textarea') && node.props.id === target);
  expect(field).toHaveLength(1);
  return field[0];
}

async function openTab(name: string): Promise<ReactNode> {
  await click(tab(screen(), name));
  return screen();
}

async function save(): Promise<ReactNode> {
  await click(saveButton(screen()));
  return screen();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  server.upsert.mockReset();
  server.upsert.mockResolvedValue({ ok: true });
  source = stored();
});

describe('the Guardian routing form', () => {
  it('refuses to show a form at all when the stored profile could not be read', () => {
    source = { status: 'error' };
    const tree = screen();
    expect(nodes(tree).find((node) => node.props.role === 'alert')).toBeDefined();
    expect(text(tree)).toContain(t('guardianSettings.couldnTLoadYourGuardianSettings'));
    expect(nodes(tree).some((node) => node.type === 'button')).toBe(false);
  });

  it('CONTROL-E6CDF60C67CB the three tab buttons switch between Routing Rules, AI Persona and Context Modes', async () => {
    const first = screen();
    expect(text(first)).toContain(t('routingSettings.chooseHowBubalyHandlesCallsFrom'));
    expect(text(first)).toContain(t(TRUST_LABEL_KEYS.immediate_family));
    expect(nodes(first).some((node) => node.type === 'textarea')).toBe(false);

    const persona = await openTab('AI Persona');
    expect(text(persona)).toContain(t('routingSettings.aiAssistantName'));
    expect(text(persona)).not.toContain(t('routingSettings.chooseHowBubalyHandlesCallsFrom'));
    expect(text(persona)).not.toContain(t('routingSettings.overrideRoutingWhenYouAposRe'));

    const context = await openTab('Context Modes');
    expect(text(context)).toContain(t('routingSettings.overrideRoutingWhenYouAposRe'));
    expect(text(context)).toContain('In a Meeting');
    expect(text(context)).not.toContain(t('routingSettings.aiAssistantName'));

    const back = await openTab('Routing Rules');
    expect(text(back)).toContain(t('routingSettings.chooseHowBubalyHandlesCallsFrom'));
    expect(text(back)).not.toContain('In a Meeting');
    expect(server.upsert).not.toHaveBeenCalled();
  });

  it('CONTROL-B00978CF8C1A a mode button in a trust tier row selects that mode for the tier, shows its description, and Save sends it', async () => {
    const trust: TrustLevel = 'immediate_family';
    const before = screen();
    expect(text(row(before, trust))).toContain(t(ROUTING_MODE_DESCRIPTION_KEYS.immediate_ring));
    const silent = modeButton(before, trust, 'silent_handling');
    expect(text(silent)).toBe(t(ROUTING_MODE_LABEL_KEYS.silent_handling));
    expect(String(silent.props.className)).not.toContain('purple');

    await click(silent);
    const after = screen();
    expect(text(row(after, trust))).toContain(t(ROUTING_MODE_DESCRIPTION_KEYS.silent_handling));
    expect(String(modeButton(after, trust, 'silent_handling').props.className)).toContain('purple');
    expect(String(modeButton(after, trust, 'immediate_ring').props.className)).not.toContain('emerald');
    // Only that tier moved: close family keeps its own mode.
    expect(text(row(after, 'close_family'))).toContain(t(ROUTING_MODE_DESCRIPTION_KEYS.immediate_ring));

    await save();
    expect(lastSave()).toMatchObject({
      member_id: 'mem-1',
      default_mode_immediate: 'silent_handling',
      default_mode_close: 'immediate_ring',
      default_mode_known: 'ai_handle_first',
    });
  });

  it('CONTROL-0BE3BD685A2A CONTROL-8288234E361B the AI Assistant Name caption names its input, and a typed name is shown, used in the greeting hint and saved', async () => {
    const tree = await openTab('AI Persona');
    const input = labelled(tree, t('routingSettings.aiAssistantName'));
    expect(input.type).toBe('input');
    expect(input.props.value).toBe('Bubaly');
    expect(input.props.placeholder).toBe(t('routingSettings.bubaly'));

    change(input, 'Juniper');
    const typed = screen();
    expect(labelled(typed, t('routingSettings.aiAssistantName')).props.value).toBe('Juniper');
    expect(labelled(typed, t('routingSettings.customGreeting')).props.placeholder)
      .toBe(t('routingSettings.greetingPlaceholder', { assistant: 'Juniper', name: 'Rosa' }));

    await save();
    expect(lastSave().ai_persona_name).toBe('Juniper');
  });

  it('CONTROL-04E5115F7CC2 CONTROL-CA06C68FC4FB the Custom Greeting caption names its textarea, and the typed greeting is saved', async () => {
    const tree = await openTab('AI Persona');
    const area = labelled(tree, t('routingSettings.customGreeting'));
    expect(area.type).toBe('textarea');
    expect(area.props.value).toBe('');

    const greeting = "Hi, this is Juniper for the Okafor household — who's calling?";
    change(area, greeting);
    expect(labelled(screen(), t('routingSettings.customGreeting')).props.value).toBe(greeting);

    await save();
    expect(lastSave().ai_greeting_template).toBe(greeting);
  });

  it('CONTROL-E19DEEAAD3EF CONTROL-EB37B43E64B3 the Voicemail Greeting caption names its textarea; a typed greeting is saved and a cleared one is saved as null', async () => {
    source = stored({ voicemail_greeting: 'Old voicemail text' });
    const tree = await openTab('AI Persona');
    const area = labelled(tree, t('routingSettings.voicemailGreeting'));
    expect(area.type).toBe('textarea');
    expect(area.props.value).toBe('Old voicemail text');
    expect(area.props.placeholder).toBe(t('routingSettings.voicemailPlaceholder', { name: 'Rosa' }));

    const voicemail = 'Rosa is out on the water. Leave a message after the tone.';
    change(area, voicemail);
    expect(labelled(screen(), t('routingSettings.voicemailGreeting')).props.value).toBe(voicemail);
    await save();
    expect(lastSave().voicemail_greeting).toBe(voicemail);

    change(labelled(screen(), t('routingSettings.voicemailGreeting')), '');
    await save();
    expect(lastSave().voicemail_greeting).toBeNull();
  });

  it('CONTROL-F59001FE4A0F a mode button in a context row overrides routing for that context only, and Save sends the override', async () => {
    const tree = await openTab('Context Modes');
    const driving = row(tree, 'driving');
    expect(text(driving)).toContain('Driving');
    expect(String(modeButton(tree, 'driving', 'voicemail_first').props.className)).toContain('amber');

    await click(modeButton(tree, 'driving', 'blocked'));
    const after = screen();
    expect(String(modeButton(after, 'driving', 'blocked').props.className)).toContain('red');
    expect(String(modeButton(after, 'driving', 'voicemail_first').props.className)).not.toContain('amber');
    expect(String(modeButton(after, 'meeting', 'ai_handle_first').props.className)).toContain('blue');
    expect(String(modeButton(after, 'meeting', 'blocked').props.className)).not.toContain('red');

    await save();
    expect(lastSave().context_overrides).toEqual({
      driving: 'blocked',
      meeting: 'ai_handle_first',
      sleeping: 'silent_handling',
      vacation: 'ai_handle_first',
      do_not_disturb: 'silent_handling',
    });
  });

  it('CONTROL-8EF9E13CD282 Save Settings is disabled and reads Saving… while the save runs, then confirms with a toast', async () => {
    let finish: (value: { ok: true }) => void = () => {};
    server.upsert.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));

    const button = saveButton(screen());
    expect(text(button)).toBe('Save Settings');
    expect(button.props.disabled).toBe(false);

    const running = button.props.onClick as () => Promise<void>;
    const pending = running();
    const during = saveButton(screen());
    expect(text(during)).toBe('Saving…');
    expect(during.props.disabled).toBe(true);
    expect(server.upsert).toHaveBeenCalledTimes(1);
    expect(lastSave().member_id).toBe('mem-1');

    finish({ ok: true });
    await pending;
    await settle();
    const done = saveButton(screen());
    expect(text(done)).toBe('Save Settings');
    expect(done.props.disabled).toBe(false);
    expect(h.toasts.success).toEqual([t('routingSettings.settingsSaved')]);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-8EF9E13CD282 Save Settings shows the server error and is usable again when the save is refused', async () => {
    server.upsert.mockResolvedValueOnce({ ok: false, error: 'Could not save the Guardian member profile.' });
    const after = await save();
    expect(h.toasts.error).toEqual(['Could not save the Guardian member profile.']);
    expect(h.toasts.success).toEqual([]);
    expect(saveButton(after).props.disabled).toBe(false);
    expect(text(saveButton(after))).toBe('Save Settings');
  });

  it('CONTROL-8EF9E13CD282 Save Settings says the save failed and is usable again when the server cannot be reached', async () => {
    server.upsert.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(saveButton(screen())).catch(() => {});
    await settle();
    const after = screen();
    expect(h.toasts.error).toEqual([t('guardian.couldNotSaveTheGuardianMember')]);
    expect(h.toasts.success).toEqual([]);
    expect(saveButton(after).props.disabled).toBe(false);
    expect(text(saveButton(after))).toBe('Save Settings');
  });
});
