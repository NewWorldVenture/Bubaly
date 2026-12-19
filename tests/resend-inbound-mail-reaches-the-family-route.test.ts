import { describe, expect, it, vi } from 'vitest';
import {
  RetryableInboundError, addressesIn, bubalyRecipients, contactCenterFields, providerAuthentication,
  deliverResendInbound, parseForwards, type ResendInboundDeps, type ResendReceivedEmail,
} from '@/lib/contact-center/resend-inbound';
import { inboundHeaderValues, inboundSenderAuthentication } from '@/lib/contact-center/inbound-mail';

// bubaly.com's mail arrives through Resend: every address at the domain, with
// no mailbox created for any of them. These tests pin how one received message
// becomes Contact Center deliveries, one per @bubaly.com recipient.

const email = (over: Partial<ResendReceivedEmail> = {}): ResendReceivedEmail => ({
  id: 'em_fixture',
  from: 'Teacher <teacher@school.example>',
  to: ['"The Smiths" <smith@bubaly.com>'],
  received_for: ['smith@bubaly.com'],
  subject: 'Field trip form',
  text: 'Please sign by Friday.',
  html: '<p>Please sign by Friday.</p>',
  message_id: '<abc@school.example>',
  headers: { 'X-Mailer': 'School', 'Authentication-Results': 'evil.example; dmarc=pass' },
  authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
  ...over,
});

function deps(message: ResendReceivedEmail | null, over: Partial<ResendInboundDeps> = {}) {
  const handOff = vi.fn(async () => ({ status: 200 }));
  const forward = vi.fn(async () => true);
  return { handOff, forward, deps: { fetchEmail: async () => message, handOff, forward, ...over } as ResendInboundDeps };
}

describe('recipients', () => {
  it('reads bare addresses out of display-name lists', () => {
    expect(addressesIn(['"A" <A@Bubaly.com>, b@x.example', 'a@bubaly.com'])).toEqual(['a@bubaly.com', 'b@x.example']);
  });

  it('prefers the envelope, so a Bcc to a family is delivered and a name only in To is not', () => {
    const message = email({ to: ['other@bubaly.com'], received_for: ['smith+dan@bubaly.com'] });
    expect(bubalyRecipients(message)).toEqual(['smith+dan@bubaly.com']);
  });

  it('falls back to To and Cc when Resend gives no envelope, and keeps only bubaly.com', () => {
    const message = email({ received_for: null, to: ['smith@bubaly.com', 'x@gmail.example'], cc: 'jones@bubaly.com' });
    expect(bubalyRecipients(message)).toEqual(['smith@bubaly.com', 'jones@bubaly.com']);
  });

  it('does not treat a look-alike domain as ours', () => {
    expect(bubalyRecipients(email({ received_for: ['smith@bubaly.com.example'] }))).toEqual([]);
  });
});

describe('fields for the Contact Center route', () => {
  it('carries one recipient and the message', () => {
    const fields = contactCenterFields(email(), 'smith@bubaly.com');
    expect(fields).toMatchObject({
      to: 'smith@bubaly.com', subject: 'Field trip form', text: 'Please sign by Friday.', 'Message-Id': '<abc@school.example>',
    });
  });

  it("drops the sender's own Authentication-Results and carries Resend's verdict instead", () => {
    const forged = contactCenterFields(email({ authentication: { spf: 'fail', dkim: 'fail', dmarc: 'fail' } }), 'smith@bubaly.com');
    expect(inboundHeaderValues(forged, 'authentication-results')).toEqual([]);
    expect(inboundSenderAuthentication(forged, String(forged.from))).toBe('fail');
    const genuine = contactCenterFields(email(), 'smith@bubaly.com');
    expect(inboundSenderAuthentication(genuine, String(genuine.from))).toBe('pass');
  });

  it('keeps other headers, so automatic mail is still never answered', () => {
    const fields = contactCenterFields(email({ headers: { 'Auto-Submitted': 'auto-replied' } }), 'smith@bubaly.com');
    expect(inboundHeaderValues(fields, 'auto-submitted')).toEqual(['auto-replied']);
  });

  it('gives a message without its own id a stable one', () => {
    expect(contactCenterFields(email({ message_id: null }), 'smith@bubaly.com')['Message-Id']).toBe('<resend-em_fixture@bubaly.com>');
  });

  it('writes no verdict when Resend gave none or an odd one, so the sender is unverified', () => {
    expect(providerAuthentication(null)).toBeNull();
    expect(providerAuthentication({ spf: 'pass; dmarc=pass' })).toBeNull();
    const none = contactCenterFields(email({ authentication: null }), 'smith@bubaly.com');
    expect(inboundSenderAuthentication(none, String(none.from))).toBe('unverified');
  });
});

describe('forwards', () => {
  it('parses local=destination pairs and ignores malformed ones', () => {
    const map = parseForwards(' Support = Owner <owner@mail.example> , bad, =x@y.example, hello=nobody');
    expect([...map]).toEqual([['support', 'owner@mail.example']]);
  });

  it('never forwards back into bubaly.com', () => {
    expect(parseForwards('support=smith@bubaly.com').size).toBe(0);
  });
});

describe('delivery', () => {
  it('hands each family recipient to the Contact Center once', async () => {
    const { deps: d, handOff } = deps(email({ received_for: ['smith@bubaly.com', 'smith+dan@bubaly.com'] }));
    const outcome = await deliverResendInbound('em_fixture', d);
    expect(handOff).toHaveBeenCalledTimes(2);
    expect(outcome.handedOff).toEqual(['smith@bubaly.com', 'smith+dan@bubaly.com']);
  });

  it('forwards a configured address instead of filing it, replying to the sender', async () => {
    const { deps: d, handOff, forward } = deps(email({ received_for: ['support@bubaly.com'] }), { forwards: 'support=owner@mail.example' });
    const outcome = await deliverResendInbound('em_fixture', d);
    expect(handOff).not.toHaveBeenCalled();
    expect(forward).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@mail.example', replyTo: 'teacher@school.example', idempotencyKey: 'inbound-forward/em_fixture/support',
      subject: 'Fwd: Field trip form',
    }));
    expect(outcome.forwarded).toEqual(['support@bubaly.com']);
  });

  it('escapes the forwarded text', async () => {
    const { deps: d, forward } = deps(email({ received_for: ['support@bubaly.com'], text: '<script>x</script>' }), { forwards: 'support=o@mail.example' });
    await deliverResendInbound('em_fixture', d);
    const html = (forward.mock.calls[0] as unknown as [{ html: string }])[0].html;
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('asks Resend to retry when the message cannot be read yet', async () => {
    await expect(deliverResendInbound('em_fixture', deps(null).deps)).rejects.toBeInstanceOf(RetryableInboundError);
  });

  it.each([401, 503])('asks Resend to retry when the route answers %i', async (status) => {
    const { deps: d } = deps(email(), { handOff: async () => ({ status }) });
    await expect(deliverResendInbound('em_fixture', d)).rejects.toBeInstanceOf(RetryableInboundError);
  });

  it('acknowledges a message the route can never file, rather than retrying it forever', async () => {
    const { deps: d } = deps(email(), { handOff: async () => ({ status: 413 }) });
    expect((await deliverResendInbound('em_fixture', d)).skipped).toEqual(['smith@bubaly.com']);
  });

  it('asks Resend to retry when a forward is refused', async () => {
    const { deps: d } = deps(email({ received_for: ['support@bubaly.com'] }), { forwards: 'support=o@mail.example', forward: async () => false });
    await expect(deliverResendInbound('em_fixture', d)).rejects.toBeInstanceOf(RetryableInboundError);
  });

  it('files nothing for mail with no bubaly.com recipient', async () => {
    const { deps: d, handOff } = deps(email({ received_for: ['someone@else.example'] }));
    expect((await deliverResendInbound('em_fixture', d)).recipients).toEqual([]);
    expect(handOff).not.toHaveBeenCalled();
  });
});
