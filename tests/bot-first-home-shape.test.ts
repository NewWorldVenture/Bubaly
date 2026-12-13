import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { at } from './helpers/source-order';
const read = (path: string) => readFileSync(path, 'utf8');
describe('signed-in route wiring', () => {
  it('uses the same auth context before rendering chat on normal /home', () => {
    const source = read('app/(app)/home/page.tsx');

    expect(at(source, 'await requireUserContext()')).toBeLessThan(at(source, 'return <BotFirstHome'));
    expect(source).toContain('<BotFirstHome legacyBase="/home" />');
  });
  it('preserves explicit and saved legacy dashboard routing before the new branch', () => {
    const source = read('app/(app)/dashboard/page.tsx');
    for (const fallback of ['if (isDashboardView(viewParam))', 'if (viewParam === BOT_FIRST_LEGACY_VIEW)', "if (savedView === 'family')"]) {

      expect(at(source, fallback)).toBeLessThan(at(source, 'return <BotFirstHome'));
    }
  });
  it('puts the persistent assistant before links and retains existing family destinations', () => {
    const source = read('components/dashboard/bot-first-home.tsx');

    expect(at(source, '<AssistantModule embeddedHome />')).toBeLessThan(at(source, '<nav'));
    for (const href of ['/services', '/dashboard/settings', '/dashboard/agents', '/dashboard/activity']) expect(source).toContain(href);
  });
});
