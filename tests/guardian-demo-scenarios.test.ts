import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_FAMILY, DEMO_SCENARIOS, runDemoScenarios, type DemoRun } from '@/lib/guardian/demo-scenarios';
import { detectScamFromText } from '@/lib/guardian/scam';
import { getMessages, translate } from '@/lib/i18n/messages';

// The Guardian screening demo runs scripted calls, texts and emails for an
// invented family through the REAL handoff rules and the REAL scam check. Each
// scenario's outcome is pinned here, so a change to lib/guardian/handoff.ts that
// moves one shows up as a named demo story changing, not as a page that quietly
// tells families something the product no longer does.

const runs = runDemoScenarios();
const run = (id: string): DemoRun => {
  const r = runs.find((x) => x.scenario.id === id);
  if (!r) throw new Error(`no demo scenario ${id}`);
  return r;
};

describe('the screening demo', () => {
  it('runs every scenario (non-vacuity) for a family of two parents, a teen and a child', () => {
    expect(runs).toHaveLength(DEMO_SCENARIOS.length);
    expect(runs.length).toBeGreaterThanOrEqual(10);
    expect(DEMO_FAMILY.map((m) => m.role).sort()).toEqual(['child', 'parent', 'parent', 'teen']);
    expect(new Set(runs.map((r) => r.scenario.channel))).toEqual(new Set(['call', 'text', 'email']));
  });

  it('is deterministic', () => {
    expect(JSON.stringify(runDemoScenarios())).toBe(JSON.stringify(runs));
  });

  it('a known caller rings the phone directly when the toggle is on; the bot never hears it', () => {
    const r = run('grandma-calls-maya-toggle-on');
    expect(r.member.knownReachDirectly).toBe(true);
    expect(r.skipsBot).toBe(true);
    expect(r.outcome).toEqual({ kind: 'direct' });
    expect(r.scam).toBeNull();
    expect(r.verdict).toBeNull();
    expect(r.told).toEqual(['maya']);
    expect(r.outcomeLine).toBe('Grandma Rose is a known contact, so Maya’s phone rang directly. The bot never heard the call.');
  });

  it('the same caller goes to the bot when the toggle is off, and is not dialled back into a loop', () => {
    const r = run('grandma-calls-theo-toggle-off');
    expect(r.member.knownReachDirectly).toBe(false);
    expect(r.knownContact).toBe(true);
    expect(r.skipsBot).toBe(false);
    expect(r.outcome).toEqual({ kind: 'take_message', urgent: true, notifyMember: true, notifyParents: [], reason: 'phone_forwards_to_bot' });
    // The real detector notices the word "Grandma" but does not call it a scam.
    expect(r.scam?.isScam).toBe(false);
    expect(r.told).toEqual(['theo']);
  });

  it('a fake tax office calling the child is stopped by the REAL scam check, and both parents are told', () => {
    const r = run('tax-office-scam-calls-lily');
    // The script only says what the caller claims to be; it never says "scam".
    expect(r.scenario.scripted?.intent).toBe('government');
    const direct = detectScamFromText(r.scenario.transcript.join('\n'), r.scenario.from.address);
    expect(direct.isScam).toBe(true);
    expect(r.scam).toEqual(direct);
    expect(r.verdict?.risk).toBe('definite_scam');
    expect(r.outcome).toEqual({ kind: 'end', reason: 'scam', reportTo: ['maya', 'theo'] });
    expect(r.told).not.toContain('lily');
    expect(r.outcomeLine).toBe('Stopped as a scam. It never reached Lily, and Maya and Theo were told.');
  });

  it('the pediatrician calling the child goes to a parent through the Chief of Staff, with the note', () => {
    const r = run('pediatrician-calls-lily');
    expect(r.scam?.isScam).toBe(false);
    expect(r.outcome).toEqual({ kind: 'connect_parent', parentId: 'maya', route: 'phone', reason: 'parent_matter' });
    expect(r.told).toEqual(['maya']);
    expect(r.chiefOfStaffNote).toBe(
      'Maple Street Pediatrics is calling about Lily. They need a parent to confirm Lily’s checkup next Tuesday and update the insurance card.',
    );
  });

  it('the school nurse texting the teen goes to a parent, not the teen', () => {
    const r = run('school-nurse-texts-jordan');
    expect(r.outcome).toEqual({ kind: 'connect_parent', parentId: 'maya', route: 'inbox', reason: 'parent_matter' });
    expect(r.told).toEqual(['maya']);
    expect(r.chiefOfStaffNote).toMatch(/^Northside High nurse’s office texted about Jordan\./);
  });

  it('an unknown adult texting the child: the message is kept, the parents are told, the child is not', () => {
    const r = run('unknown-adult-texts-lily');
    expect(r.outcome).toEqual({
      kind: 'take_message', urgent: false, notifyMember: false, notifyParents: ['maya', 'theo'], reason: 'unknown_caller_for_child',
    });
    expect(r.told).toEqual(['maya', 'theo']);
  });

  it('an unknown caller asking for the teen gets a message, because a parent has not allowed unknown callers through', () => {
    const r = run('unknown-caller-asks-for-jordan');
    expect(r.member.teenUnknownMayConnect).toBe(false);
    expect(r.outcome).toEqual({ kind: 'take_message', urgent: false, notifyMember: true, notifyParents: [], reason: 'teen_unknown_caller' });
    expect(r.outcomeLine).toBe('A parent hasn’t allowed unknown callers through to Jordan, so the bot took a message and told Jordan.');
  });

  it('a delivery driver calling an adult leaves a message', () => {
    const r = run('delivery-driver-calls-maya');
    expect(r.outcome).toEqual({ kind: 'take_message', urgent: false, notifyMember: true, notifyParents: [], reason: 'screened' });
    expect(r.outcomeLine).toBe('The bot took a message and told Maya.');
  });

  it('an unknown caller who needs the adult now, on a call the adult’s phone forwarded, is an urgent message, not a loop', () => {
    const r = run('plumber-needs-maya-now');
    expect(r.scenario.forwardedFromMember).toBe(true);
    expect(r.member.knownReachDirectly).toBe(true);
    expect(r.outcome).toEqual({ kind: 'take_message', urgent: true, notifyMember: true, notifyParents: [], reason: 'phone_forwards_to_bot' });
    expect(r.outcome.kind).not.toBe('connect_member');
  });

  it('an emergency escalates, even for a child and an unknown caller', () => {
    const r = run('school-office-emergency-lily');
    expect(r.knownContact).toBe(false);
    expect(r.outcome).toEqual({ kind: 'emergency' });
    expect(r.told).toEqual(['maya', 'theo']);
  });

  it('an "account suspended, verify" email to a parent is stopped by the REAL scam check', () => {
    const r = run('account-suspended-email-theo');
    expect(r.scenario.scripted?.intent).toBe('billing');
    expect(detectScamFromText(r.scenario.transcript.join('\n')).isScam).toBe(true);
    expect(r.verdict?.risk).toMatch(/scam$/);
    expect(r.outcome).toEqual({ kind: 'end', reason: 'scam', reportTo: [] });
    expect(r.told).toEqual([]);
    expect(r.outcomeLine).toBe('Stopped as a scam. It never reached Theo.');
  });

  it('a known sender’s email is delivered straight through when the toggle is on', () => {
    const r = run('grandma-emails-maya');
    expect(r.outcome).toEqual({ kind: 'direct' });
    expect(r.scam).toBeNull();
    expect(r.outcomeLine).toBe('Grandma Rose is a known contact, so it went straight to Maya. The bot didn’t screen it.');
  });

  it('pins every scenario to its outcome kind (a moved outcome is a named story changing)', () => {
    expect(Object.fromEntries(runs.map((r) => [r.scenario.id, r.outcome.kind]))).toEqual({
      'grandma-calls-maya-toggle-on': 'direct',
      'grandma-calls-theo-toggle-off': 'take_message',
      'tax-office-scam-calls-lily': 'end',
      'pediatrician-calls-lily': 'connect_parent',
      'school-nurse-texts-jordan': 'connect_parent',
      'unknown-adult-texts-lily': 'take_message',
      'unknown-caller-asks-for-jordan': 'take_message',
      'delivery-driver-calls-maya': 'take_message',
      'plumber-needs-maya-now': 'take_message',
      'school-office-emergency-lily': 'emergency',
      'account-suspended-email-theo': 'end',
      'grandma-emails-maya': 'direct',
    });
  });

  it('never puts an unknown caller through to the child, and never rings a phone that forwarded the call', () => {
    for (const r of runs) {
      if (r.stage === 'child' && !r.knownContact) expect(['connect_member'], r.scenario.id).not.toContain(r.outcome.kind);
      if (r.scenario.forwardedFromMember) {
        expect(r.outcome.kind === 'connect_member' && r.outcome.route === 'phone', r.scenario.id).toBe(false);
      }
    }
  });

  it('only scenarios the real detector flags end as scams', () => {
    for (const r of runs) {
      const ended = r.outcome.kind === 'end' && r.outcome.reason === 'scam';
      expect(ended, r.scenario.id).toBe(Boolean(r.scam?.isScam));
    }
    expect(runs.filter((r) => r.scam?.isScam)).toHaveLength(2);
  });
});

describe('the demo touches nothing outside itself', () => {
  afterEach(() => vi.restoreAllMocks());

  it('makes no network call while it runs', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => { throw new Error('the demo reached the network'); });
    runDemoScenarios();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('imports no database, telephony or mail client', () => {
    const src = readFileSync('lib/guardian/demo-scenarios.ts', 'utf8');
    const imports = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const spec of imports) {
      expect(spec, spec).toMatch(/^(@\/lib\/i18n\/(messages|translate)|@\/lib\/constants\/roles|\.\/(trust|scam|handoff))$/);
    }
    const page = readFileSync('app/(app)/guardian/demo/page.tsx', 'utf8');
    expect(page).not.toMatch(/createServer|supabase\.from|twilio|sendEmail|fetch\(/i);
  });
});

describe('the demo speaks the reader’s language', () => {
  it('words every outcome line from the catalogue, in German too', () => {
    const de = getMessages('de-DE');
    const deRuns = runDemoScenarios({ t: (k, p) => translate(de, k, p), locale: 'de-DE' });
    for (const r of deRuns) {
      expect(r.outcomeLine, r.scenario.id).not.toMatch(/guardianDemo\./);
      expect(r.outcomeLine, r.scenario.id).not.toBe(runs.find((x) => x.scenario.id === r.scenario.id)!.outcomeLine);
    }
    expect(deRuns.find((r) => r.scenario.id === 'tax-office-scam-calls-lily')!.outcomeLine).toContain('Maya und Theo');
  });

  it('has every title key it names in the English catalogue', () => {
    const en = getMessages('en-US');
    for (const s of DEMO_SCENARIOS) expect(en[s.titleKey], s.titleKey).toBeTruthy();
  });
});

describe('the demo page draws every scenario under a "simulated" banner', () => {
  it('renders each title, outcome and the banner', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { ScreeningDemo } = await import('@/components/guardian/screening-demo');
    const en = getMessages('en-US');
    const t = (k: string, p?: Record<string, string | number>) => translate(en, k, p);
    const html = renderToStaticMarkup(createElement(ScreeningDemo, { runs, family: DEMO_FAMILY, t }));
    expect(html).toContain(translate(en, 'guardianDemo.simulatedBody').replace(/,/g, ','));
    for (const r of runs) {
      expect(html).toContain(renderToStaticMarkup(createElement('b', null, translate(en, r.scenario.titleKey))).replace(/^<b>|<\/b>$/g, ''));
      expect(html).toContain(renderToStaticMarkup(createElement('b', null, r.outcomeLine)).replace(/^<b>|<\/b>$/g, ''));
    }
    expect(html).not.toMatch(/guardianDemo\.[a-zA-Z]+/);
  });
});
