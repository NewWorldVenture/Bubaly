// Pure decisions about an inbound email: is this mail automatic, did the
// receiving side prove who sent it, is there exactly ONE mailbox a
// courteous auto-reply may go back to, and what a message is classified as
// when the concierge is withheld. No I/O, so the webhook can be driven in a
// test and the rules read in one place. Tested in
// tests/an-inbound-auto-reply-does-not-loop-or-reflect.test.ts.
//
// WHY. app/api/contact-center/email/route.ts ran the AI concierge, OCR'd every
// attachment and auto-replied to the raw `From` header of an unauthenticated
// message, once per message, with no mark that the reply was automatic and no
// budget of any kind (audit N1, N2, N6). Four things followed:
//
//   1. UNBOUNDED COST. Every message with a fresh Message-Id was one model
//      call and one attachment-extraction pass; the only budget on the whole
//      path was the urgent SMS lane's (lib/contact-center/urgent-delivery.ts).
//   2. A REFLECTOR. Whatever address the sender wrote in From received mail
//      from the family's verified @bubaly.com identity, under a subject the
//      sender wrote, up to 1,000 characters long and with control characters
//      intact — backscatter from Bubaly's own domain to any third party.
//   3. A LOOP. A sender whose mailbox auto-acknowledges (a helpdesk, a vacation
//      responder, a second family address reached through a forged From)
//      answered the reply, the answer re-entered the webhook under a fresh
//      Message-Id — so the once-per-message reservation never refused it — and
//      every hop cost another model call, inbox row and outbound mail.
//   4. NO BUDGET on replies either: nothing capped how many a family address
//      could emit, or how many one sender could draw.
//
// So the route now budgets the concierge and the extraction per family and per
// sender (the constants below), DECIDES the reply recipient from the headers
// rather than taking it from them, bounds the echoed subject, marks the reply
// `Auto-Submitted: auto-replied` so compliant responders stay quiet (RFC 3834),
// and budgets replies per family and per sender.
import { isChildLoginEmail } from '@/lib/onboarding/child-login';
import type { ConciergeResult } from './concierge';
import { BUBALY_DOMAIN } from './address';
import { autoReplyText, classifyIntent, summarizeInbound } from './routing';
import { safeContactText } from './text';

export type InboundFields = Record<string, unknown>;

/** One day, the window every budget below is counted over. */
export const DAY_MS = 86_400_000;

/**
 * Concierge runs (one model call each) plus attachment extraction one family
 * address may draw in a day, across every sender. Over it, the message is still
 * filed, with the deterministic classification (routing.ts) and without OCR or
 * an auto-reply. Anyone can mail the address, so this is a cost ceiling, not a
 * quota a household is expected to reach.
 */
export const EMAIL_CONCIERGE_PER_FAMILY_PER_DAY = 200;
/** The same, for one sender's inbox at one family: a flood from one address. */
export const EMAIL_CONCIERGE_PER_SENDER_PER_DAY = 40;
/** Auto-replies one family address may send in a day, across every sender. */
export const EMAIL_REPLY_PER_FAMILY_PER_DAY = 20;
/**
 * Auto-replies one sender's inbox may draw from one family in a day. Not one —
 * a teacher who mails twice is answered twice — but small enough that a
 * responder which ignores Auto-Submitted cannot keep a loop going.
 */
export const EMAIL_REPLY_PER_SENDER_PER_DAY = 3;
/**
 * The most of the inbound subject that is echoed into the reply's. The inbound
 * cap is 1,000 (MAX_SUBJECT); a Bubaly-signed subject line carries far less of a
 * stranger's text than that.
 */
export const MAX_REPLY_SUBJECT = 80;

/**
 * Headers sent on every auto-reply, so a compliant remote responder (RFC 3834,
 * Exchange's X-Auto-Response-Suppress, the Precedence convention) does not
 * answer it — the half of the loop guard that lives on OUR side.
 */
export const AUTO_REPLY_HEADERS: Readonly<Record<string, string>> = {
  'Auto-Submitted': 'auto-replied',
  'X-Auto-Response-Suppress': 'All',
  Precedence: 'auto_reply',
};

/**
 * What a message is filed as when the concierge is withheld: the same
 * deterministic verdict `runConcierge` falls back to when no AI is configured.
 */
export function withheldConcierge(text: string, familyLabel: string | undefined): ConciergeResult {
  const label = safeContactText(familyLabel || 'the family', 200);
  const intent = classifyIntent(text);
  return { intent, summary: summarizeInbound(text), reply: safeContactText(autoReplyText(intent, label), 320), aiUsed: false };
}

/** A raw header blob is bounded before it is parsed; a provider never sends more. */
const MAX_HEADER_BLOB = 64 * 1024;

function headerLines(blob: string): [string, string][] {
  const out: [string, string][] = [];
  // Unfold RFC 5322 continuation lines (a line starting with whitespace).
  const unfolded = blob.slice(0, MAX_HEADER_BLOB).replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    out.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return out;
}

/** The [name, value] pairs of a structured header list, whatever shape the provider chose. */
function headerPairs(value: unknown): [string, string][] {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[')) {
      // Mailgun's `message-headers`: a JSON string of [name, value] pairs.
      try { return headerPairs(JSON.parse(trimmed.slice(0, MAX_HEADER_BLOB))); } catch { return []; }
    }
    return headerLines(value);
  }
  if (Array.isArray(value)) {
    const out: [string, string][] = [];
    for (const item of value.slice(0, 500)) {
      if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string') out.push([item[0], item[1]]);
      else if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        const name = record.Name ?? record.name ?? record.key;
        const content = record.Value ?? record.value;
        if (typeof name === 'string' && typeof content === 'string') out.push([name, content]);
      }
    }
    return out;
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string');
  }
  return [];
}

/**
 * Every value of a header, by case-insensitive name, wherever the provider put
 * it: a top-level field (Mailgun, Cloudflare), a raw `headers` blob (SendGrid
 * Inbound Parse), a structured `Headers` list (Postmark) or Mailgun's
 * `message-headers` JSON. Empty when the header is absent everywhere.
 *
 * Every one of these can hold a header the SENDER wrote. That is fine for the
 * checks below that only ever withhold a reply (Auto-Submitted, Precedence,
 * List-Id, Reply-To on our own domain): a sender who writes them only gets
 * less. It is never fine for anything that grants trust, which is why
 * authentication is read by `inboundSenderAuthentication`, not here.
 */
export function inboundHeaderValues(fields: InboundFields, name: string): string[] {
  const wanted = name.toLowerCase();
  const out: string[] = [];
  const take = (key: string, value: string) => {
    if (key.trim().toLowerCase() === wanted && value.trim()) out.push(value.trim());
  };
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') take(key, value);
  }
  for (const key of ['headers', 'Headers', 'message-headers']) {
    for (const [headerName, value] of headerPairs(fields[key])) take(headerName, value);
  }
  return out;
}

/**
 * Mail that announces itself as automatic, or as list traffic, is never
 * answered: `Auto-Submitted` other than `no` (RFC 3834), a bulk/list/junk/
 * auto-reply `Precedence`, Exchange's `X-Auto-Response-Suppress`, the
 * `X-Autoreply`/`X-Autorespond` conventions, and anything carrying a `List-Id`
 * or `List-Unsubscribe`. Answering any of these is how a loop starts.
 */
export function isAutomatedInbound(fields: InboundFields): boolean {
  if (inboundHeaderValues(fields, 'auto-submitted').some((value) => value.toLowerCase() !== 'no')) return true;
  if (inboundHeaderValues(fields, 'precedence').some((value) => /^(bulk|list|junk|auto[-_]reply)$/i.test(value))) return true;
  return ['x-auto-response-suppress', 'x-autoreply', 'x-autorespond', 'list-id', 'list-unsubscribe']
    .some((name) => inboundHeaderValues(fields, name).length > 0);
}

/**
 * The field a trusted hand-off puts the RECEIVING provider's own verdict in
 * (lib/contact-center/resend-inbound.ts writes Resend's `authentication`
 * object here). It must be an object: a header the sender wrote reaches this
 * route only as a string (a raw blob, a [name, value] pair or, for providers
 * that map headers to form fields, a top-level string), so a string under this
 * name is ignored.
 */
export const PROVIDER_AUTHENTICATION_FIELD = 'provider_authentication';

/**
 * Whether the receiving side proved who the message is from.
 *
 *   - `pass`: DMARC passed, so the From domain itself was authenticated
 *     (SPF or DKIM passed AND aligned with the From domain).
 *   - `fail`: the receiving side said it failed.
 *   - `unverified`: nobody we trust said anything conclusive. This includes an
 *     SPF or DKIM pass without DMARC: those can pass for the sender's OWN domain
 *     while From names someone else's, so they prove nothing about From.
 */
export type SenderAuthentication = 'pass' | 'fail' | 'unverified';

export type SenderTrustOptions = {
  /**
   * authserv-ids (RFC 8601) whose Authentication-Results header is believed,
   * and only when it is the TOP-MOST such header in the message: that is the
   * one the receiving server added. Any lower one was already in the message
   * when it arrived, so the sender may have written it. Empty by default: the
   * production path (Resend) uses the structured verdict instead.
   */
  authservIds?: readonly string[];
};

/** INBOUND_TRUSTED_AUTHSERV_IDS, comma-separated, lowercased. */
export function trustedAuthservIds(raw: string | null | undefined): string[] {
  return (raw ?? '').split(',').map((id) => id.trim().toLowerCase()).filter((id) => /^[a-z0-9.-]+$/.test(id));
}

const VERDICT_WORD = /^[a-z_]+$/;

function verdictOf(value: unknown): string | null {
  return typeof value === 'string' && VERDICT_WORD.test(value.trim().toLowerCase()) ? value.trim().toLowerCase() : null;
}

/** The structured provider verdict, when a trusted hand-off supplied one. */
function structuredVerdict(fields: InboundFields): SenderAuthentication | null {
  const raw = fields[PROVIDER_AUTHENTICATION_FIELD];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const dmarc = verdictOf(record.dmarc);
  const spf = verdictOf(record.spf);
  const dkim = verdictOf(record.dkim);
  if (dmarc === 'pass') return 'pass';
  if (dmarc === 'fail' || spf === 'fail' || dkim === 'fail') return 'fail';
  return 'unverified';
}

/** Raw header pairs in message order (top-most first), from wherever the provider put them. */
function rawHeaderPairs(fields: InboundFields): [string, string][] {
  return ['headers', 'Headers', 'message-headers'].flatMap((key) => headerPairs(fields[key]));
}

/**
 * The verdict of the top-most Authentication-Results header, when its
 * authserv-id is one we trust. Only the top-most counts: every header below it
 * arrived with the message.
 */
function topAuthenticationResults(fields: InboundFields, from: string | null, ids: readonly string[]): SenderAuthentication | null {
  if (!ids.length) return null;
  const top = rawHeaderPairs(fields).find(([name]) => name.trim().toLowerCase() === 'authentication-results');
  if (!top) return null;
  const value = top[1];
  // authserv-id, optionally followed by a version number, before the first `;`.
  const authserv = value.split(';')[0].trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!ids.includes(authserv)) return null;
  const dmarc = /\bdmarc\s*=\s*([a-z]+)([^;]*)/i.exec(value);
  if (dmarc) {
    const result = dmarc[1].toLowerCase();
    if (result === 'pass') {
      // A pass for some other domain than the From is no proof about From.
      const headerFrom = /\bheader\.from\s*=\s*([^\s;]+)/i.exec(dmarc[2])?.[1]?.toLowerCase();
      const mailbox = parseSingleMailbox(from);
      if (headerFrom && (!mailbox || domainOf(mailbox) !== headerFrom.replace(/\.+$/, ''))) return 'unverified';
      return 'pass';
    }
    if (result === 'fail') return 'fail';
  }
  if (/\b(spf|dkim)\s*=\s*fail\b/i.test(value)) return 'fail';
  return 'unverified';
}

/**
 * What the RECEIVING side says about who sent this message.
 *
 * Only two sources are believed: the provider's structured verdict
 * (PROVIDER_AUTHENTICATION_FIELD), and the top-most Authentication-Results
 * header from a trusted authserv-id. Everything else that looks like a verdict
 * (an Authentication-Results lower down, `Received-SPF`, `SPF`, `dkim`,
 * `X-Mailgun-Spf` and the like, as a header or a top-level field) may have been
 * written by the sender, so it is ignored. Nothing believed is `unverified`,
 * never `pass`: this fails closed.
 */
export function inboundSenderAuthentication(fields: InboundFields, from: string | null, options: SenderTrustOptions = {}): SenderAuthentication {
  return structuredVerdict(fields)
    ?? topAuthenticationResults(fields, from, options.authservIds ?? [])
    ?? 'unverified';
}

/**
 * TRUE only when the receiving side proved the From domain AND From is exactly
 * one mailbox. Anything that treats a sender as a known contact or acts on
 * their behalf must check this first.
 */
export function inboundSenderVerified(fields: InboundFields, from: string | null, options: SenderTrustOptions = {}): boolean {
  return parseSingleMailbox(from) !== null && inboundSenderAuthentication(fields, from, options) === 'pass';
}

// The same mailbox grammar lib/server/email.ts accepts for a sender domain,
// bounded to RFC 5321's 254-octet address length.
const MAILBOX = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i;
const MAX_MAILBOX = 254;

/**
 * Exactly one RFC-shaped mailbox from a From/Reply-To header, or null.
 *
 * `Name <a@x>` and `a@x` are one mailbox. A list (`a@x, b@y`, two bracketed
 * addresses, trailing text after the bracket), group syntax, a display name
 * alone, an empty `<>` envelope sender, a control character or anything else
 * the grammar does not recognise is null — and the route then files the
 * message without replying, rather than guessing whom to mail from the
 * family's address.
 */
export function parseSingleMailbox(header: string | null | undefined): string | null {
  if (typeof header !== 'string') return null;
  const value = header.trim();
  if (!value || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value)) return null;
  const bracketed = [...value.matchAll(/<([^<>]*)>/g)];
  let address: string;
  if (bracketed.length > 1) return null;
  if (bracketed.length === 1) {
    if (value.slice(value.indexOf('>') + 1).trim()) return null;
    address = bracketed[0][1].trim();
  } else {
    if (/[\s,;:<>]/.test(value)) return null;
    address = value;
  }
  return address.length <= MAX_MAILBOX && MAILBOX.test(address) ? address : null;
}

/** Every address-shaped token in a header, for a check that must see them all. */
function everyMailboxIn(header: string): string[] {
  return [...header.matchAll(/[^\s<>,;"']+@[^\s<>,;"']+/g)].map((m) => m[0].replace(/[.)]+$/, ''));
}

function domainOf(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1).toLowerCase().replace(/\.+$/, '');
}

/**
 * The product's own sender mailbox, from the configured `Name <addr>` or bare
 * address. A reply to it would land in Bubaly's own inbox, not a person's.
 */
function productMailbox(configuredSender: string): string | null {
  const configured = configuredSender.trim();
  const inner = /^[^<>\r\n]*<([^<>\s]+)>$/.exec(configured)?.[1] ?? configured;
  return MAILBOX.test(inner) ? inner.toLowerCase() : null;
}

/** An address the product must never auto-reply to: its own domain, or its own sender. */
export function isOwnAddress(address: string, configuredSender: string): boolean {
  if (domainOf(address) === BUBALY_DOMAIN) return true;
  const own = productMailbox(configuredSender);
  return own !== null && address.toLowerCase() === own;
}

/** Mailboxes nobody reads replies at: bounce and no-reply conventions, and a kid login's synthetic address. */
export function isSystemMailbox(address: string): boolean {
  if (isChildLoginEmail(address)) return true;
  const local = address.slice(0, address.lastIndexOf('@')).toLowerCase();
  return /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?)(\+.*)?$/.test(local);
}

export type AutoReplyRefusal = 'no_sender' | 'automated' | 'authentication_failed' | 'sender_unverified' | 'not_one_mailbox' | 'own_address' | 'system_mailbox';
export type AutoReplyDecision = { ok: true; to: string } | { ok: false; reason: AutoReplyRefusal };

/**
 * Whom the courteous auto-reply may go to, or why it goes to nobody.
 *
 * The message is filed either way; only the reply is withheld. The order is
 * cheapest-first and each refusal names its rule, so the route can log why no
 * acknowledgement went out without logging the sender.
 */
export function decideAutoReplyRecipient(
  fields: InboundFields, from: string | null, configuredSender: string, options: SenderTrustOptions = {},
): AutoReplyDecision {
  if (!from) return { ok: false, reason: 'no_sender' };
  if (isAutomatedInbound(fields)) return { ok: false, reason: 'automated' };
  // Only a sender the receiving side proved is answered. A reply to an
  // unproven From is backscatter from the family's own address to whoever the
  // sender chose to name.
  const authentication = inboundSenderAuthentication(fields, from, options);
  if (authentication === 'fail') return { ok: false, reason: 'authentication_failed' };
  if (authentication !== 'pass') return { ok: false, reason: 'sender_unverified' };
  const to = parseSingleMailbox(from);
  if (!to) return { ok: false, reason: 'not_one_mailbox' };
  // A Reply-To on our own domain, or at the product's own sender, is a loop
  // waiting to be closed by the next hop, whatever the From says.
  const replyTo = inboundHeaderValues(fields, 'reply-to').flatMap(everyMailboxIn);
  if ([to, ...replyTo].some((address) => isOwnAddress(address, configuredSender))) return { ok: false, reason: 'own_address' };
  if (isSystemMailbox(to)) return { ok: false, reason: 'system_mailbox' };
  return { ok: true, to };
}
