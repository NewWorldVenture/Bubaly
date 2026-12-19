// An inbound email's sender is believed only when the RECEIVING side proved it
// (security checklist item 8). Before this, any Authentication-Results,
// `SPF` or `dkim` value anywhere in the delivery was read, including headers the
// sender wrote into the message, and a message that stated no result at all
// counted as authenticated. A spoofer could add `Authentication-Results:
// dmarc=pass` to a forged From and be answered from the family's own address,
// and an emailed bill under a forged From was matched to the household contact
// whose address it named.
//
// Now only two sources count: the provider's structured verdict (Resend's
// `authentication`, carried by lib/contact-center/resend-inbound.ts) and the
// top-most Authentication-Results from an authserv-id the operator trusts.
// Nothing believed is "unverified", which is filed and shown but never answered
// and never matched to a contact.
import { describe, expect, it } from 'vitest';
import {
  PROVIDER_AUTHENTICATION_FIELD, decideAutoReplyRecipient, inboundSenderAuthentication, inboundSenderVerified, trustedAuthservIds,
} from '@/lib/contact-center/inbound-mail';
import { contactCenterFields, type ResendReceivedEmail } from '@/lib/contact-center/resend-inbound';
import { senderForMatching } from '@/lib/services/paperwork';

const FROM = 'Teacher <teacher@school.example>';
const SENDER = 'Bubaly <notifications@bubaly.com>';
const TRUST = { authservIds: ['mx.bubaly.com'] };

const resendMail = (over: Partial<ResendReceivedEmail> = {}): ResendReceivedEmail => ({
  id: 'em_1', from: FROM, to: ['ours@bubaly.com'], received_for: ['ours@bubaly.com'],
  subject: 'Invoice', text: 'Amount due $40', message_id: '<m1@school.example>', headers: {}, authentication: null, ...over,
});

describe('a spoofed Authentication-Results is not believed', () => {
  it.each([
    ['as a top-level field', { 'Authentication-Results': 'mx.bubaly.com; dmarc=pass' }],
    ['in a raw header blob', { headers: 'Authentication-Results: mx.bubaly.com; dmarc=pass\n' }],
    ['in a structured header list', { Headers: [{ Name: 'Authentication-Results', Value: 'mx.bubaly.com; dmarc=pass' }] }],
    ['as SendGrid or Mailgun pass fields', { SPF: 'pass', dkim: '{@school.example : pass}', 'X-Mailgun-Spf': 'Pass' }],
    ['as the verdict field written as a string', { [PROVIDER_AUTHENTICATION_FIELD]: 'dmarc=pass' }],
  ])('%s, with no trusted authserv-id', (_label, fields) => {
    expect(inboundSenderAuthentication(fields, FROM)).toBe('unverified');
    expect(inboundSenderVerified(fields, FROM)).toBe(false);
  });

  it('under a trusted authserv-id, a pass below the top-most header is the sender\'s, not the receiver\'s', () => {
    const headers = 'Authentication-Results: mx.bubaly.com; dmarc=fail header.from=school.example\n'
      + 'Authentication-Results: mx.bubaly.com; dmarc=pass header.from=school.example\n';
    expect(inboundSenderAuthentication({ headers }, FROM, TRUST)).toBe('fail');
  });

  it('a top-most header from an authserv-id nobody trusts is not believed', () => {
    expect(inboundSenderAuthentication({ headers: 'Authentication-Results: evil.example; dmarc=pass\n' }, FROM, TRUST)).toBe('unverified');
  });

  it('a DMARC pass for another domain than From proves nothing about From', () => {
    const headers = 'Authentication-Results: mx.bubaly.com; dmarc=pass header.from=attacker.example\n';
    expect(inboundSenderAuthentication({ headers }, FROM, TRUST)).toBe('unverified');
  });

  it('a Resend message keeps no sender-written verdict, and with no Resend verdict the sender is unverified', () => {
    const fields = contactCenterFields(resendMail({ headers: { 'authentication-results': 'mx.resend.com; dmarc=pass' } }), 'ours@bubaly.com');
    expect(inboundSenderVerified(fields, FROM, { authservIds: ['mx.resend.com'] })).toBe(false);
  });
});

describe('no stated result is unverified, not a pass', () => {
  it('fails closed', () => {
    expect(inboundSenderAuthentication({}, FROM)).toBe('unverified');
    expect(decideAutoReplyRecipient({}, FROM, SENDER)).toEqual({ ok: false, reason: 'sender_unverified' });
  });

  it.each([['gray'], ['unknown'], ['processing_failed']])('Resend DMARC %s is unverified', (dmarc) => {
    expect(inboundSenderAuthentication({ [PROVIDER_AUTHENTICATION_FIELD]: { spf: 'pass', dkim: 'pass', dmarc } }, FROM)).toBe('unverified');
  });

  it('a stated failure is a failure, and is never answered', () => {
    const fields = { [PROVIDER_AUTHENTICATION_FIELD]: { spf: 'pass', dkim: 'fail', dmarc: 'fail' } };
    expect(decideAutoReplyRecipient(fields, FROM, SENDER)).toEqual({ ok: false, reason: 'authentication_failed' });
  });

  it('trusts no list of authserv-ids by default, and reads only plain host names from the setting', () => {
    expect(trustedAuthservIds(undefined)).toEqual([]);
    expect(trustedAuthservIds(' MX.Bubaly.com , bad id;, ')).toEqual(['mx.bubaly.com']);
  });
});

describe('a genuine pass is believed (control)', () => {
  it('Resend\'s DMARC pass verifies the sender and the reply goes to the one mailbox in From', () => {
    const fields = contactCenterFields(resendMail({ authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' } }), 'ours@bubaly.com');
    expect(inboundSenderVerified(fields, FROM)).toBe(true);
    expect(decideAutoReplyRecipient(fields, FROM, SENDER)).toEqual({ ok: true, to: 'teacher@school.example' });
  });

  it('the top-most header from a trusted authserv-id, for the From domain, verifies the sender', () => {
    const headers = 'Authentication-Results: mx.bubaly.com; spf=pass; dkim=pass; dmarc=pass header.from=school.example\n'
      + 'Authentication-Results: evil.example; dmarc=fail\n';
    expect(inboundSenderVerified({ headers }, FROM, TRUST)).toBe(true);
  });

  it('a pass does not verify a From that is not exactly one mailbox', () => {
    const fields = { [PROVIDER_AUTHENTICATION_FIELD]: { dmarc: 'pass' } };
    expect(inboundSenderVerified(fields, 'a@school.example, b@school.example')).toBe(false);
  });
});

describe('an unproven email sender is never matched to a household contact', () => {
  it('uses an emailed sender only when the receiving side proved it', () => {
    expect(senderForMatching({ source: 'inbound_email', sender_verified: false }, FROM)).toBeNull();
    expect(senderForMatching({ source: 'inbound_email_attachment' }, FROM)).toBeNull();
    expect(senderForMatching({ source: 'inbound_email', sender_verified: true }, FROM)).toBe(FROM);
  });

  it('leaves a sender a member entered on other paperwork as it was (control)', () => {
    expect(senderForMatching({ source: 'capture_upload' }, 'office@oak.example')).toBe('office@oak.example');
    expect(senderForMatching({}, null)).toBeNull();
  });
});
