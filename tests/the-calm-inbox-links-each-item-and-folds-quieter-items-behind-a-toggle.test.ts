// components/modules/calm-module.tsx — the Calm inbox (/dashboard/calm). It
// writes nothing: every control is navigation or a disclosure. An inbox item
// with an in-app href is one link to that href; the "quieter items" button
// reveals (and hides again) a sentence with links to the Operating Index and
// the Family Assistant.
//
// The real CalmModule (and the real PageHeader), rendered with
// tests/helpers/module-harness.tsx.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { CalmInbox } from '@/lib/calm/inbox';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { CalmModule } = await import('@/components/modules/calm-module');

const inbox = (over: Partial<CalmInbox> = {}): CalmInbox => ({
  digest: 'Two things need you today.',
  needsYou: [
    { id: 'approval:1', source: 'approval', title: 'Approve the school trip', detail: 'Due Friday', href: '/dashboard/approvals', severity: 'action' },
    { id: 'agent:2', source: 'agent', title: 'Assistant left a note', detail: null, href: null, severity: 'action' },
  ],
  today: [
    { id: 'reminder:3', source: 'reminder', title: 'Pick up dry cleaning', detail: 'Coming up soon.', href: '/dashboard/reminders', severity: 'attention' },
  ],
  quieted: 3,
  total: 6,
  ...over,
});

const page = (data: CalmInbox) => render(h.hooks, createElement(CalmModule, { inbox: data }));
const links = (tree: ReturnType<typeof page>) => nodes(tree).filter((node) => node.type === 'a');
const buttons = (tree: ReturnType<typeof page>) => nodes(tree).filter((node) => node.type === 'button');

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the Calm inbox', () => {
  it('CONTROL-7D5305685812 an item with an href is one link to that href carrying its title, and an item without one is not a link', () => {
    const tree = page(inbox());
    expect(text(tree)).toContain('Two things need you today.');
    expect(text(tree)).toContain('Needs you');
    expect(text(tree)).toContain('For today');

    const approve = byName(tree, /^Approve the school trip/, 'a');
    expect(approve.props.href).toBe('/dashboard/approvals');
    expect(text(approve)).toContain('Due Friday');
    expect(text(approve)).toContain('Approval');

    const reminder = byName(tree, /^Pick up dry cleaning/, 'a');
    expect(reminder.props.href).toBe('/dashboard/reminders');
    expect(text(reminder)).toContain('Reminder');

    // The href-less item is shown, but no link wraps it.
    expect(text(tree)).toContain('Assistant left a note');
    expect(links(tree).some((link) => text(link).includes('Assistant left a note'))).toBe(false);
    // Quiet section closed: only the two item links are on screen.
    expect(links(tree)).toHaveLength(2);
  });

  it('CONTROL-0D7B0F500ED2 the quieter-items button shows the count and toggles the explanation open and closed', async () => {
    let tree = page(inbox());
    const toggles = buttons(tree);
    expect(toggles).toHaveLength(1);
    const toggle = byName(tree, /^3 .*handled in the background$/, 'button');
    expect(toggle).toBe(toggles[0]);
    expect(text(tree)).not.toContain('Bubaly is tracking these across your hubs');

    await click(toggle);
    tree = page(inbox());
    expect(text(tree)).toContain('Bubaly is tracking these across your hubs');
    expect(links(tree)).toHaveLength(4);

    await click(byName(tree, /handled in the background$/, 'button'));
    tree = page(inbox());
    expect(text(tree)).not.toContain('Bubaly is tracking these across your hubs');
    expect(links(tree)).toHaveLength(2);
  });

  it('the quieter-items button counts one item in the singular and is absent when nothing was quieted', () => {
    const one = page(inbox({ quieted: 1 }));
    expect(text(byName(one, /handled in the background$/, 'button'))).toMatch(/^1 .*handled in the background$/);
    resetHookSlots(h.hooks);
    const none = page(inbox({ quieted: 0, needsYou: [], today: [] }));
    expect(buttons(none)).toHaveLength(0);
    expect(text(none)).toContain('You’re all caught up.');
  });

  it('CONTROL-FB4D0AC3315F the revealed Operating Index link goes to the family operating index page', async () => {
    let tree = page(inbox());
    await click(byName(tree, /handled in the background$/, 'button'));
    tree = page(inbox());
    const index = byName(tree, 'Operating Index', 'a');
    expect(index.props.href).toBe('/dashboard/family-operating-index');
    expect(existsSync('app/(app)/dashboard/family-operating-index/page.tsx')).toBe(true);
  });

  it('CONTROL-ECF4AFEB5D64 the revealed Family Assistant link goes to the agents page', async () => {
    let tree = page(inbox());
    await click(byName(tree, /handled in the background$/, 'button'));
    tree = page(inbox());
    const assistant = byName(tree, 'Family Assistant', 'a');
    expect(assistant.props.href).toBe('/dashboard/agents');
    expect(existsSync('app/(app)/dashboard/agents/page.tsx')).toBe(true);
  });
});
