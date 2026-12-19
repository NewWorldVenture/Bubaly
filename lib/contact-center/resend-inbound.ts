// Incoming @bubaly.com mail received by Resend.
//
// bubaly.com's MX points at Resend, which accepts mail for EVERY address at the
// domain and tells us with an `email.received` webhook (on the same signed
// endpoint as the delivery events, app/api/webhooks/resend/route.ts). That
// webhook carries only metadata, so the message itself is read back from
// Resend's Receiving API and handed, one @bubaly.com recipient at a time, to
// the family Contact Center's inbound route, which already resolves the family
// (and a member bot's `family+name` address), files it and answers it.
//
// That is why a family's addresses need nothing at sign-up beyond the row
// onboarding already writes: there is no mailbox to create anywhere. An address
// exists the moment Bubaly holds it.
//
// Addresses that used to forward somewhere through the old forwarding service
// (for example a support address to the owner's own inbox) keep working through
// INBOUND_EMAIL_FORWARDS: `local=destination` pairs, comma-separated. The pairs
// live in the environment, not in this public repository, because the
// destinations are personal addresses.
//
// Pure apart from the injected `deps`, so it runs in a unit test.
// Tested in tests/resend-inbound-mail-reaches-the-family-route.test.ts.

import { BUBALY_DOMAIN } from './address';
import { PROVIDER_AUTHENTICATION_FIELD } from './inbound-mail';

/** The part of Resend's received-email object this module reads. */
export type ResendReceivedEmail = {
  id?: string;
  from?: string | null;
  to?: string[] | string | null;
  cc?: string[] | string | null;
  received_for?: string[] | string | null;
  subject?: string | null;
  text?: string | null;
  html?: string | null;
  message_id?: string | null;
  headers?: Record<string, unknown> | null;
  /**
   * Resend's own SPF/DKIM/DMARC verdict, computed by its receiving server (not
   * read from the message's headers): `pass`, `fail`, `gray`,
   * `processing_failed` or `unknown`. Null on older mail.
   */
  authentication?: { spf?: string | null; dkim?: string | null; dmarc?: string | null } | null;
};

/** What the Contact Center route answered for one recipient. */
export type HandOffResult = { status: number };

export type ResendInboundDeps = {
  /** Read the full message from Resend's Receiving API. Null when Resend has no such message. */
  fetchEmail: (emailId: string) => Promise<ResendReceivedEmail | null>;
  /** Hand one recipient's copy to the Contact Center inbound route. */
  handOff: (fields: Record<string, unknown>) => Promise<HandOffResult>;
  /** Send a forward. Resolves false when the provider refused it. */
  forward: (args: { to: string; subject: string; html: string; replyTo?: string; idempotencyKey: string }) => Promise<boolean>;
  /** INBOUND_EMAIL_FORWARDS, raw. */
  forwards?: string | null;
};

export type ResendInboundOutcome = {
  recipients: string[];
  handedOff: string[];
  forwarded: string[];
  skipped: string[];
};

/** Thrown when the message was not handled and Resend should deliver the webhook again. */
export class RetryableInboundError extends Error {}

const ADDRESS_RE = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const OWN_DOMAIN_RE = new RegExp(`@${BUBALY_DOMAIN.replace('.', '\\.')}$`, 'i');

function list(value: string[] | string | null | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [value];
}

/** Bare addresses in a header-ish list: `"Smith" <smith@bubaly.com>` → `smith@bubaly.com`. */
export function addressesIn(values: string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    for (const match of value.matchAll(ADDRESS_RE)) {
      const address = match[0].toLowerCase();
      if (!out.includes(address)) out.push(address);
    }
  }
  return out;
}

/**
 * The @bubaly.com addresses this message was delivered to, each once.
 *
 * `received_for` is the envelope: it includes a Bcc and excludes a name that
 * only appears in the To header without the message being delivered for it.
 * The visible To and Cc are used only when Resend gives no envelope.
 */
export function bubalyRecipients(email: ResendReceivedEmail): string[] {
  const envelope = addressesIn(list(email.received_for));
  const source = envelope.length ? envelope : addressesIn([...list(email.to), ...list(email.cc)]);
  return source.filter((address) => OWN_DOMAIN_RE.test(address));
}

/** `support=me@example.com, hello=you@example.com` → Map. Malformed pairs are ignored. */
export function parseForwards(raw: string | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of (raw ?? '').split(',')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const local = pair.slice(0, eq).trim().toLowerCase();
    const destination = pair.slice(eq + 1).trim();
    if (!/^[a-z0-9._+-]+$/.test(local)) continue;
    const [address] = addressesIn([destination]);
    // Never forward into our own domain: that would loop straight back here.
    if (!address || OWN_DOMAIN_RE.test(address)) continue;
    out.set(local, address);
  }
  return out;
}

/** Headers as [name, value] pairs, dropping any authentication header the sender could have written. */
function headerPairs(headers: Record<string, unknown> | null | undefined): [string, string][] {
  const out: [string, string][] = [];
  for (const [name, value] of Object.entries(headers ?? {})) {
    // Only Resend's own verdict (below) may speak for authentication. A header
    // of one of these names already in the message may have been written by
    // whoever sent it. The inbound rules (inbound-mail.ts) do not believe such
    // headers anyway; dropping them here keeps a forged one from ever sitting
    // where an operator-trusted authserv-id would be read.
    if (/^(authentication-results|arc-authentication-results|received-spf|spf|dkim|x-mailgun-spf|x-mailgun-dkim-check-result)$/i.test(name)) continue;
    if (typeof value === 'string') out.push([name, value]);
    else if (Array.isArray(value)) for (const item of value) if (typeof item === 'string') out.push([name, item]);
  }
  return out.slice(0, 500);
}

/**
 * Resend's SPF/DKIM/DMARC verdict, as the structured object the inbound rules
 * believe (inbound-mail.ts, PROVIDER_AUTHENTICATION_FIELD). Only plain words
 * are carried; anything else is dropped, and no verdict at all is null, which
 * the rules read as an unverified sender.
 */
export function providerAuthentication(auth: ResendReceivedEmail['authentication']): Record<string, string> | null {
  if (!auth || typeof auth !== 'object') return null;
  const out: Record<string, string> = {};
  for (const kind of ['spf', 'dkim', 'dmarc'] as const) {
    const value = auth[kind];
    if (typeof value === 'string' && /^[a-z_]+$/i.test(value)) out[kind] = value.toLowerCase();
  }
  return Object.keys(out).length ? { provider: 'resend', ...out } : null;
}

/** The fields the Contact Center inbound route reads, for one recipient. */
export function contactCenterFields(email: ResendReceivedEmail, recipient: string): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    to: recipient,
    from: email.from ?? '',
    subject: email.subject ?? '',
    text: email.text ?? '',
    html: email.html ?? '',
    'Message-Id': email.message_id ?? (email.id ? `<resend-${email.id}@${BUBALY_DOMAIN}>` : ''),
    headers: headerPairs(email.headers),
  };
  const verdict = providerAuthentication(email.authentication);
  if (verdict) fields[PROVIDER_AUTHENTICATION_FIELD] = verdict;
  return fields;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function forwardHtml(email: ResendReceivedEmail, recipient: string): string {
  const body = email.text?.trim()
    ? `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(email.text.slice(0, 200_000))}</pre>`
    : (email.html ?? '').slice(0, 400_000);
  return [
    '<p style="color:#666;font-size:13px">',
    `Forwarded by Bubaly. Sent to ${escapeHtml(recipient)} by ${escapeHtml(email.from ?? 'an unknown sender')}.`,
    '</p><hr>',
    body,
  ].join('');
}

/**
 * Deliver one received message. Each @bubaly.com recipient goes either to its
 * configured forward or to the Contact Center route. Throws
 * RetryableInboundError when any recipient was not handled and a later webhook
 * delivery could handle it; everything already handled is idempotent there
 * (the route keys on the message id, forwards on an idempotency key).
 */
export async function deliverResendInbound(emailId: string, deps: ResendInboundDeps): Promise<ResendInboundOutcome> {
  const email = await deps.fetchEmail(emailId);
  if (!email) throw new RetryableInboundError('Received email not readable yet');

  const recipients = bubalyRecipients(email);
  const forwards = parseForwards(deps.forwards);
  const outcome: ResendInboundOutcome = { recipients, handedOff: [], forwarded: [], skipped: [] };

  for (const recipient of recipients) {
    const local = recipient.slice(0, recipient.indexOf('@'));
    const destination = forwards.get(local);
    if (destination) {
      const sent = await deps.forward({
        to: destination,
        subject: `Fwd: ${(email.subject ?? '(no subject)').slice(0, 200)}`,
        html: forwardHtml(email, recipient),
        replyTo: addressesIn(list(email.from))[0],
        idempotencyKey: `inbound-forward/${emailId}/${local}`.slice(0, 256),
      });
      if (!sent) throw new RetryableInboundError('Forward was not sent');
      outcome.forwarded.push(recipient);
      continue;
    }

    const { status } = await deps.handOff(contactCenterFields(email, recipient));
    if (status >= 200 && status < 300) { outcome.handedOff.push(recipient); continue; }
    // 401 is a configuration fault (the shared secret), 5xx a failed read:
    // either way a retry later can still file it, so the webhook is not acked.
    if (status === 401 || status >= 500) throw new RetryableInboundError(`Contact Center answered ${status}`);
    // 400 / 413: this message can never be filed; retrying would not change that.
    outcome.skipped.push(recipient);
  }
  return outcome;
}
