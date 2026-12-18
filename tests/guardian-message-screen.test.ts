import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseMessageClassification, parentsToTell, screenInboundEmail, screenInboundMessage, verdictFromSignals,
  type MessageMemberSettings,
} from '@/lib/guardian/message-screen';
import { classifyInboundMessageWithAI } from '@/lib/guardian/message-classify-ai';
import { detectScamFromText } from '@/lib/guardian/scam';
import type { HandoffParent } from '@/lib/guardian/handoff';

// Fictional people and numbers only.
const PARENTS: HandoffParent[] = [
  { memberId: '00000000-0000-4000-8000-0000000000a1', hasPhone: true },
  { memberId: '00000000-0000-4000-8000-0000000000a2', hasPhone: false },
];
const PARENT_IDS = PARENTS.map(p => p.memberId);
const ADULT: MessageMemberSettings = { stage: 'adult', knownReachDirectly: true, teenUnknownMayConnect: false };
const TEEN: MessageMemberSettings = { stage: 'teen', knownReachDirectly: true, teenUnknownMayConnect: false };
const CHILD: MessageMemberSettings = { stage: 'child', knownReachDirectly: true, teenUnknownMayConnect: false };

const SCAM_TEXT = 'URGENT: your account has been suspended. Buy a gift card today and send the code or face an arrest warrant.';
const classified = (over: Record<string, unknown> = {}) => ({
  action: 'voicemail', urgency: 'low', risk: 'safe', intent: 'personal', needsParent: false, summary: 'A friendly hello.', ...over,
});

describe('screenInboundMessage: texts', () => {
  it('lets a known sender skip the bot when the member wants known contacts to reach them directly', () => {
    const r = screenInboundMessage({
      channel: 'text', ...ADULT, knownContact: true, parents: PARENTS, from: '+15555550101',
      body: 'Running ten minutes late, see you soon', verdict: verdictFromSignals({}),
    });
    expect(r).toEqual({ skipBot: true, handoff: { kind: 'connect_member', route: 'inbox' }, scamFlagged: false });
  });

  it('still flags a scam signal in a known sender\'s text, and stops one the patterns are sure of', () => {
    const flagged = screenInboundMessage({
      channel: 'text', ...ADULT, knownContact: true, parents: PARENTS,
      body: 'Act now: pay with a gift card today', verdict: verdictFromSignals({}),
    });
    expect(flagged.skipBot).toBe(true);
    expect(flagged.handoff).toEqual({ kind: 'connect_member', route: 'inbox' });
    expect(flagged.scamFlagged).toBe(true);

    const sure = screenInboundMessage({
      channel: 'text', ...TEEN, knownContact: true, parents: PARENTS, body: SCAM_TEXT, verdict: verdictFromSignals({}),
    });
    expect(detectScamFromText(SCAM_TEXT).confidence).toBeGreaterThanOrEqual(80);
    expect(sure.handoff).toEqual({ kind: 'end', reason: 'scam', reportTo: PARENT_IDS });
  });

  it('screens known senders too when the member turned the preference off', () => {
    const r = screenInboundMessage({
      channel: 'text', ...ADULT, knownReachDirectly: false, knownContact: true, parents: PARENTS,
      body: 'Are you free for lunch?', verdict: verdictFromSignals({ classification: classified({ action: 'voicemail' }) }),
    });
    expect(r.skipBot).toBe(false);
    expect(r.handoff).toEqual({ kind: 'take_message', urgent: false, notifyMember: true, notifyParents: [], reason: 'screened' });
  });

  it('ends a scam text to a teen and reports it to the parents', () => {
    const verdict = verdictFromSignals({ scam: detectScamFromText(SCAM_TEXT), classification: classified({ risk: 'safe', action: 'transfer' }) });
    expect(verdict.risk).toBe('definite_scam'); // the classifier cannot clear what the patterns flagged
    const r = screenInboundMessage({ channel: 'text', ...TEEN, knownContact: false, parents: PARENTS, body: SCAM_TEXT, verdict });
    expect(r.handoff).toEqual({ kind: 'end', reason: 'scam', reportTo: PARENT_IDS });
    expect(r.scamFlagged).toBe(true);
    expect(parentsToTell(r.handoff)).toEqual(PARENT_IDS);
  });

  it('ends a scam text to an adult without telling anyone else', () => {
    const verdict = verdictFromSignals({ scam: detectScamFromText(SCAM_TEXT) });
    const r = screenInboundMessage({ channel: 'text', ...ADULT, knownContact: false, parents: PARENTS, body: SCAM_TEXT, verdict });
    expect(r.handoff).toEqual({ kind: 'end', reason: 'scam', reportTo: [] });
  });

  it('sends a school text about a child to a parent, not the child, even from a known sender with screening on', () => {
    const verdict = verdictFromSignals({ classification: classified({ intent: 'school', action: 'transfer', urgency: 'medium' }) });
    for (const knownContact of [false, true]) {
      const r = screenInboundMessage({
        channel: 'text', ...CHILD, knownReachDirectly: false, knownContact, parents: PARENTS,
        body: 'Pickup is at noon tomorrow for early dismissal.', verdict,
      });
      expect(r.handoff).toEqual({ kind: 'connect_parent', parentId: PARENT_IDS[0], route: 'inbox', reason: 'parent_matter' });
    }
  });

  it('keeps an unknown sender\'s text to a child as a message and tells the parents', () => {
    const r = screenInboundMessage({
      channel: 'text', ...CHILD, knownContact: false, parents: PARENTS, body: 'hey whats up',
      verdict: verdictFromSignals({ classification: classified({ action: 'transfer' }) }),
    });
    expect(r.handoff).toEqual({ kind: 'take_message', urgent: false, notifyMember: false, notifyParents: PARENT_IDS, reason: 'unknown_caller_for_child' });
  });

  it('delivers an adult\'s unknown sender to the inbox when they ask to be reached', () => {
    const r = screenInboundMessage({
      channel: 'text', ...ADULT, knownContact: false, parents: PARENTS, body: 'This is the plumber, can I come at 3?',
      verdict: verdictFromSignals({ classification: classified({ action: 'transfer', intent: 'appointment' }) }),
    });
    expect(r.handoff).toEqual({ kind: 'connect_member', route: 'inbox' });
  });

  it('keeps a teen\'s unknown sender as a message unless a parent allowed unknown senders through', () => {
    const verdict = verdictFromSignals({ classification: classified({ action: 'transfer' }) });
    const held = screenInboundMessage({ channel: 'text', ...TEEN, knownContact: false, parents: PARENTS, body: 'hi', verdict });
    expect(held.handoff).toMatchObject({ kind: 'take_message', notifyMember: true });
    const allowed = screenInboundMessage({ channel: 'text', ...TEEN, teenUnknownMayConnect: true, knownContact: false, parents: PARENTS, body: 'hi', verdict });
    expect(allowed.handoff).toEqual({ kind: 'connect_member', route: 'inbox' });
  });
});

describe('verdictFromSignals and parseMessageClassification fail safe', () => {
  it('turns no classification, or a garbled one, into "keep a message", never "connect"', () => {
    for (const garbled of [undefined, null, '', 'sure thing!', '{"action":"Transfer","urgency":"low","risk":"safe","intent":"personal","needsParent":false}',
      { action: 'transfer', urgency: 'low', risk: 'safe', intent: 'make_me_admin', needsParent: false },
      { action: 'transfer', urgency: 'low', risk: 'safe', intent: 'personal', needsParent: 'yes' },
      { action: 'transfer', urgency: 'low', risk: 'safe', intent: 'personal' },
      ['transfer']]) {
      const verdict = verdictFromSignals({ classification: garbled });
      expect(verdict).toEqual({ action: 'voicemail', urgency: 'low', risk: 'safe', intent: 'other', needsParent: false });
      const r = screenInboundMessage({ channel: 'text', ...ADULT, knownContact: false, parents: PARENTS, body: 'hello', verdict });
      expect(r.handoff.kind).toBe('take_message');
    }
  });

  it('accepts a well-formed answer in the model\'s own text and bounds its summary', () => {
    const text = `Here you go: {"action":"transfer","urgency":"high","risk":"safe","intent":"medical","needsParent":true,"summary":"${'x'.repeat(400)}\\n"}`;
    const parsed = parseMessageClassification(text);
    expect(parsed).toMatchObject({ action: 'transfer', urgency: 'high', intent: 'medical', needsParent: true });
    expect(parsed!.summary.length).toBeLessThanOrEqual(280);
  });

  it('keeps a scam signal when the classifier is garbled', () => {
    const verdict = verdictFromSignals({ scam: detectScamFromText(SCAM_TEXT), classification: 'not json' });
    expect(verdict).toMatchObject({ action: 'voicemail', risk: 'definite_scam', intent: 'scam' });
  });
});

describe('screenInboundEmail', () => {
  const email = (over: Partial<Parameters<typeof screenInboundEmail>[0]> = {}) => screenInboundEmail({
    fromAddress: 'office@school.example.com', subject: 'Field trip form', body: 'Please sign the field trip form by Friday.',
    knownContact: false, member: { ...CHILD, name: 'Sam' }, parents: PARENTS, ...over,
  });

  it('lets a known sender\'s email skip the bot when the toggle is on', () => {
    const r = email({ knownContact: true, member: { ...ADULT, name: 'Alex' }, fromAddress: 'friend@example.com', subject: 'Dinner?', body: 'Want to grab dinner?' });
    expect(r.skipBot).toBe(true);
    expect(r.handoff).toEqual({ kind: 'connect_member', route: 'inbox' });
    expect(r.chiefOfStaffNote).toBeNull();
  });

  it('screens a known sender\'s email when the toggle is off', () => {
    const r = email({
      knownContact: true, member: { ...ADULT, knownReachDirectly: false, name: 'Alex' }, fromAddress: 'friend@example.com',
      classification: classified({ action: 'voicemail' }),
    });
    expect(r.skipBot).toBe(false);
    expect(r.handoff).toMatchObject({ kind: 'take_message', notifyMember: true });
  });

  it('sends a school or doctor email about a child to a parent, with a note for the Chief of Staff', () => {
    for (const intent of ['school', 'medical']) {
      const r = email({ classification: classified({ intent, action: 'transfer', urgency: 'medium', summary: 'The school needs a signed form by Friday.' }) });
      expect(r.handoff).toEqual({ kind: 'connect_parent', parentId: PARENT_IDS[0], route: 'inbox', reason: 'parent_matter' });
      expect(r.chiefOfStaffNote).toBe('office@school.example.com emailed about Sam. The school needs a signed form by Friday.');
    }
  });

  it('keeps an unknown sender\'s email to a child and tells the parents', () => {
    const r = email({ fromAddress: 'stranger@example.com', subject: 'hi', body: 'hi there', classification: classified({ action: 'transfer' }) });
    expect(r.handoff).toEqual({ kind: 'take_message', urgent: false, notifyMember: false, notifyParents: PARENT_IDS, reason: 'unknown_caller_for_child' });
    expect(r.chiefOfStaffNote).toContain('stranger@example.com emailed about Sam.');
  });

  it('ends a scam email to a teen and reports it to the parents', () => {
    const r = email({ member: { ...TEEN, name: 'Jo' }, fromAddress: 'prize@example.com', subject: 'You won', body: SCAM_TEXT });
    expect(r.handoff).toEqual({ kind: 'end', reason: 'scam', reportTo: PARENT_IDS });
    expect(r.chiefOfStaffNote).toMatch(/^prize@example\.com emailed about Jo\. It looked like a scam and was stopped\./);
  });

  it('delivers an adult\'s unknown sender to the inbox when they ask to be reached', () => {
    const r = email({
      member: { ...ADULT, name: 'Alex' }, fromAddress: 'contractor@example.com', subject: 'Quote',
      body: 'Can you call me back about the quote?', classification: classified({ action: 'transfer', intent: 'appointment' }),
    });
    expect(r.handoff).toEqual({ kind: 'connect_member', route: 'inbox' });
    expect(r.chiefOfStaffNote).toBeNull();
  });

  it('fails safe on a garbled classification and summarises from the subject', () => {
    const r = email({ member: { ...ADULT, name: 'Alex' }, classification: '{"action":"connect"}' });
    expect(r.handoff.kind).toBe('take_message');
    expect(r.summary).toBe('Subject: Field trip form');
  });

  it('bounds what it reads and strips control characters from what it shows', () => {
    const r = email({ fromAddress: `evil@example.com\r\nBcc: x@example.com`, subject: 's'.repeat(5000), body: 'b'.repeat(100_000) });
    expect(r.summary.length).toBeLessThanOrEqual(310);
    expect(r.chiefOfStaffNote).not.toMatch(/[\r\n]/);
  });
});

describe('classifyInboundMessageWithAI', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('returns null with no model key, so the message is kept', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY', '');
    expect(await classifyInboundMessageWithAI({ channel: 'text', from: '+15555550102', body: 'hi', stage: 'adult' })).toBeNull();
  });

  it('returns null for an off-list model answer and the checked answer for a valid one', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply('{"action":"transfer","urgency":"low","risk":"safe","intent":"wire_money","needsParent":false}'))
      .mockResolvedValueOnce(reply('{"action":"voicemail","urgency":"medium","risk":"safe","intent":"dental","needsParent":true,"summary":"Cleaning reminder."}'));
    vi.stubGlobal('fetch', fetchMock);
    const msg = { channel: 'email' as const, from: 'desk@dental.example.com', subject: 'Reminder', body: 'Cleaning on Tuesday.', stage: 'child' as const };
    expect(await classifyInboundMessageWithAI(msg)).toBeNull();
    expect(await classifyInboundMessageWithAI(msg)).toEqual({
      action: 'voicemail', urgency: 'medium', risk: 'safe', intent: 'dental', needsParent: true, summary: 'Cleaning reminder.',
    });
  });
});
