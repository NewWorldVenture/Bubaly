import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Phone-ready pass (M-043 to M-047, docs/MOBILE_RULES.md). Locks in the fixes
// from walking sign-up through the first chat at 360, 390 and 430 px.

const read = (p: string) => fs.readFileSync(p, 'utf8');
const globals = read('app/globals.css');

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : sources(p);
    return /\.(tsx?|jsx?)$/.test(e.name) ? [p] : [];
  });
}

describe('coarse: touch helpers (M-045)', () => {
  it('every coarse: class used in the app is defined in globals.css', () => {
    // coarse: is hand-written CSS, not a Tailwind variant, so an undefined one
    // (coarse:h-8, coarse:min-h-9) silently leaves a small tap target.
    const used = new Set<string>();
    for (const file of [...sources('app'), ...sources('components')]) {
      for (const m of read(file).matchAll(/\bcoarse:([a-z0-9-]+)/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(0);
    for (const name of used) expect(globals, `coarse:${name} is not defined`).toContain(`.coarse\\:${name}`);
  });

  it('touch-hit-44 grows the hit area to 44px without changing the look', () => {
    expect(globals).toMatch(/\.touch-hit-44::after\s*\{[^}]*width:\s*max\(100%,\s*2\.75rem\)/);
  });
});

describe('chat with Bubaly on a phone (M-043)', () => {
  const assistant = read('components/modules/assistant-module.tsx');
  const capture = read('components/app/quick-capture.tsx');

  it('keeps the docked composer above the tab bar', () => {
    expect(assistant).toContain('sticky bottom-[calc(4rem+var(--safe-bottom))]');
    expect(assistant).toMatch(/sticky bottom-\[calc\(4rem\+var\(--safe-bottom\)\)\][^"]*lg:bottom-0/);
  });

  it('gives Send a 44px target on touch', () => {
    const send = assistant.match(/aria-label=\{t\('assistant\.send'\)\} className="ai-send grid h-10 w-10[^"]*"/);
    expect(send?.[0]).toContain('coarse:min-h-11');
    expect(send?.[0]).toContain('coarse:min-w-11');
  });

  // The redesign (#1325) goes further: the floating button is hidden on every
  // phone screen, chat included, because the raised Bubaly tab replaces it.
  it('hides the quick-capture button on phones, the chat screen included', () => {
    expect(capture).toMatch(/className="app-fab [^"]*\bhidden\b[^"]*\blg:grid\b/);
  });
});

describe('Bot Studio on a phone (M-044)', () => {
  it('draws the heading, intro and kicker in theme colours', () => {
    expect(globals).toContain('.bp h1{color:rgb(var(--fg))}');
    expect(globals).toContain('.bp-intro{color:rgb(var(--muted))}');
  });

  it('pins Save and Skip to the bottom of the form on phones', () => {
    expect(globals).toMatch(/@media\(max-width:690px\)\{[^@]*\.bp-actions\{position:sticky;bottom:0/);
  });

  it('pads the page for the notch and home indicator', () => {
    const page = read('app/bot-studio/page.tsx');
    expect(page).toContain('var(--safe-top)');
    expect(page).toContain('var(--safe-bottom)');
  });
});

describe('family setup on a phone (M-047)', () => {
  const wizard = read('components/onboarding/onboarding-wizard.tsx');

  it('names autofill and keyboards on the setup fields', () => {
    expect(wizard).toContain('autoComplete="given-name"');
    expect(wizard).toContain('autoComplete="family-name"');
    expect(wizard).toMatch(/type="email"[^>]*autoCapitalize="none"/);
    expect(wizard.match(/inputMode="numeric" pattern="\[0-9\]\*" autoComplete="off"/g)).toHaveLength(2);
  });

  it('has no sub-44px tap targets left on touch', () => {
    for (const small of wizard.matchAll(/(['"])([^'"\n]*\b(?:h-8 w-8|h-9 w-9)\b[^'"\n]*)\1/g)) {
      const classes = small[2];
      if (!/rounded-(?:full|lg)\b.*transition|transition.*rounded/.test(classes)) continue; // icons, not buttons
      expect(classes, classes).toContain('coarse:min-h-11');
    }
  });
});

describe('public pages on a phone (M-046)', () => {
  it('footer links are readable and 44px tall on touch', () => {
    const footer = read('components/marketing/site-footer.tsx');
    expect(footer).not.toMatch(/className="text-\[10px\]/);
    expect(footer).toContain('inline-flex items-center text-sm text-muted transition hover:text-fg coarse:min-h-11 lg:text-[10px]');
  });

  it('cookie banner sits above the home indicator with 44px buttons', () => {
    const consent = read('components/marketing/consent-manager.tsx');
    expect(consent).toContain('bottom-[calc(0.75rem+var(--safe-bottom))]');
    expect((consent.match(/coarse:min-h-11/g) ?? []).length).toBeGreaterThanOrEqual(6);
  });

  it('the header logo asks for a file its drawn size', () => {
    expect(read('components/brand/logo.tsx')).toContain('sizes="128px"');
  });
});

describe('every button and link is 44px on touch (M-048)', () => {
  it('no button or link sized h-5 to h-10 lacks a touch-size escape', () => {
    // Same scan that found 262 of them: a fixed small height on a <button>, <a>,
    // <Link> or <IntentLink> needs coarse:min-h-11 (or touch-hit-44) beside it.
    const tag = /<(?:button|Link|a|IntentLink)\b(?:[^>]|=>)*?className=(?:"([^"]*)"|\{cn\(\s*'([^']*)')/g;
    const bare: string[] = [];
    for (const file of [...sources('app'), ...sources('components')]) {
      if (!file.endsWith('.tsx')) continue;
      for (const m of read(file).matchAll(tag)) {
        const c = m[1] ?? m[2] ?? '';
        if (!/\b(?:min-)?h-(?:[5-9]|10)\b/.test(c)) continue;
        if (/coarse:min-h-11|min-h-11|\bh-1[12]\b|touch-hit-44|sr-only/.test(c)) continue;
        bare.push(`${file}: ${c.slice(0, 80)}`);
      }
    }
    expect(bare).toEqual([]);
  });
});
