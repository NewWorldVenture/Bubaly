// components/outcomes/do-one-thing-card.tsx — the "Do one thing now" card Home
// shows a member who has not reached a first outcome, and the last screen of
// the onboarding wizard. It is a door: one link, whose words and destination
// come from `pickFirstThing` reading the family's own snapshot. It writes
// nothing, so there is no role to refuse and no pending state.
//
// The real DoOneThingCard and the real pickFirstThing, rendered with
// tests/helpers/module-harness.tsx.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { ArrowRight, Target } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { pickFirstThing, type OutcomeContext } from '@/lib/outcomes/launcher';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { DoOneThingCard } = await import('@/components/outcomes/do-one-thing-card');

const NOTHING: OutcomeContext = { eventsToday: 0, overdueTasks: 0, openGrocery: 0, birthdaysSoon: 0 };

function card(ctx: OutcomeContext, className?: string) {
  return render(h.hooks, createElement(DoOneThingCard, { thing: pickFirstThing(ctx), className }));
}

/** The card's only link, asserted to be the only one. */
function onlyLink(tree: ReturnType<typeof card>) {
  const links = nodes(tree).filter((node) => node.type === 'a');
  expect(links).toHaveLength(1);
  return links[0];
}

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the "Do one thing now" card', () => {
  it('CONTROL-2CF02BCCC7D2 the card is one link, named by its heading and the picked step, that opens that step', () => {
    // A family with an overdue task is sent to its ranked next actions.
    const overdue = card({ ...NOTHING, overdueTasks: 2, eventsToday: 3 });
    const link = onlyLink(overdue);
    expect(link.props.href).toBe('/dashboard/next-best-actions');
    expect(existsSync('app/(app)/dashboard/next-best-actions/page.tsx')).toBe(true);
    // The link's name is its three lines of text, in reading order, and nothing
    // overrides it with an aria-label.
    expect(link.props['aria-label']).toBeUndefined();
    const lines = nodes(link).filter((node) => node.type === 'span' && String(node.props.className).includes('block'));
    expect(lines.map((line) => text(line))).toEqual([
      'Do one thing now',
      'Clear what is overdue',
      'Your ranked next actions — start with the first one.',
    ]);
    expect(allByName(overdue, /^Do one thing now/, 'a')).toEqual([link]);
    // One tab stop: nothing clickable nested inside the link.
    expect(nodes(link).filter((node) => node.type === 'button' || (node.type === 'a' && node !== link))).toHaveLength(0);
    // The two icons are decoration inside the link, not controls of their own.
    const icons = nodes(link).filter((node) => node.type === Target || node.type === ArrowRight);
    expect(icons.map((icon) => icon.type)).toEqual([Target, ArrowRight]);
    expect(icons.map((icon) => icon.props.onClick)).toEqual([undefined, undefined]);
  });

  it('CONTROL-2CF02BCCC7D2 the link goes somewhere different, with different words, for each thing the family data can pick', () => {
    const cases: Array<{ ctx: OutcomeContext; href: string; page: string; label: string; detail: string }> = [
      { ctx: { ...NOTHING, overdueTasks: 1 }, href: '/dashboard/next-best-actions', page: 'app/(app)/dashboard/next-best-actions/page.tsx',
        label: 'Clear what is overdue', detail: 'Your ranked next actions — start with the first one.' },
      { ctx: { ...NOTHING, eventsToday: 1 }, href: '/dashboard/calendar', page: 'app/(app)/dashboard/calendar/page.tsx',
        label: 'See today, in order', detail: 'Everything happening today, and what to get ready.' },
      { ctx: { ...NOTHING, openGrocery: 4 }, href: '/dashboard/grocery', page: 'app/(app)/dashboard/grocery/page.tsx',
        label: 'Finish the shopping list', detail: 'Everything left to buy, in one list.' },
      { ctx: { ...NOTHING, birthdaysSoon: 1 }, href: '/dashboard/celebrations', page: 'app/(app)/dashboard/celebrations/page.tsx',
        label: 'Get ready for the birthday', detail: 'Plan the day while there is still time.' },
      { ctx: NOTHING, href: '/dashboard/calendar', page: 'app/(app)/dashboard/calendar/page.tsx',
        label: 'Start with today', detail: 'Open your day and put the first thing in it.' },
    ];
    expect(cases).toHaveLength(5);
    const seen = cases.map(({ ctx, href, page, label, detail }) => {
      resetHookSlots(h.hooks);
      const tree = card(ctx);
      const link = onlyLink(tree);
      expect(link.props.href).toBe(href);
      expect(existsSync(page)).toBe(true);
      expect(text(link)).toBe(`Do one thing now${label}${detail}`);
      return `${String(link.props.href)}|${text(link)}`;
    });
    // Five reasons, five distinct cards: none falls back to another's copy.
    expect(new Set(seen).size).toBe(5);
  });

  it('CONTROL-2CF02BCCC7D2 the link keeps its destination and words when the caller restyles it', () => {
    const plain = onlyLink(card({ ...NOTHING, openGrocery: 2 }));
    expect(String(plain.props.className)).toContain('rounded-2xl');
    resetHookSlots(h.hooks);
    const restyled = onlyLink(card({ ...NOTHING, openGrocery: 2 }, 'wizard-door'));
    expect(restyled.props.className).toBe('wizard-door');
    expect(restyled.props.href).toBe('/dashboard/grocery');
    expect(text(restyled)).toBe(text(plain));
  });
});
