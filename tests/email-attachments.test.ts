import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request as httpRequest } from 'node:http';
import { NextRequest } from 'next/server';
import { NodeNextRequest } from 'next/dist/server/base-http/node';
import { NextRequestAdapter, signalFromNodeResponse } from 'next/dist/server/web/spec-extension/adapters/next-request';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import type { AIProvider } from '@/lib/ai/provider';
import { POST } from '@/app/api/contact-center/email/route';
import { emailAttachmentId, fileEmailAttachments, MAX_MULTIPART_EMAIL_BYTES } from '@/lib/services/paperwork/email-attachments';
import { MAX_DOCUMENT_BYTES } from '@/lib/ai/document-text';
import { familyScopedEmailRef } from '@/lib/contact-center/server';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { rateLimitHit } from './helpers/rate-limit-rpc';

const state = vi.hoisted(() => ({ db: null as unknown, provider: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => state.db }));
vi.mock('@/lib/ai/routing', () => ({ resolveProviderForTask: vi.fn(async () => state.provider) }));
vi.mock('@/lib/contact-center/concierge', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/contact-center/concierge')>(),
  runConcierge: vi.fn(async () => ({ intent: 'other', summary: 'Documents received', reply: 'Received' })),
}));
vi.mock('@/lib/server/email', () => ({ sendEmail: vi.fn() }));
vi.mock('@/lib/guardian/twilio', () => ({ sendSms: vi.fn() }));

type DB = SupabaseClient<Database>;
type StructuredCompletionInput = Parameters<AIProvider['structuredCompletion']>[0];
const FAMILY = 'family-1';
const RECEIPT = 'Receipt for your purchase. Total charged $42.50. Paid in full.';
const PERMISSION = 'Field trip permission slip. Sign and return by October 15, 2026.';
let db: ReturnType<typeof createInMemorySupabase<DB>>;
let transcribe: ReturnType<typeof vi.fn<(input: StructuredCompletionInput) => Promise<{ text: string }>>>;

const pdf = (text = RECEIPT, name = 'receipt.pdf') => new File([`%PDF-1.7\n${text}`], name, { type: 'application/pdf' });
const png = (text = PERMISSION, name = 'permission.png') => new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), text], name, { type: 'image/png' });

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubEnv('CONTACT_CENTER_INBOUND_SECRET', 'test-secret');
  vi.stubEnv('INBOUND_TRUSTED_AUTHSERV_IDS', 'mx.test.example');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = createInMemorySupabase<DB>({
    uniques: { paperwork_items: [['id']], family_inbox_messages: [['channel', 'provider_ref']] },
    defaults: { family_inbox_messages: { status: 'new', ai_handled: false } },
    // Attachment extraction is budgeted through the durable limiter (audit N1);
    // without the function the fake reads as "unavailable" and nothing is extracted.
    rpc: { rate_limit_hit: rateLimitHit },
  });
  db.seed('families', [{ id: FAMILY, name: 'Test household', timezone: 'America/New_York' }]);
  db.seed('family_contact_channels', [{ family_id: FAMILY, email_local: 'household', ai_concierge_enabled: false }]);
  // The family @bubaly.com address is Family+ (FAMILY_EMAIL_MIN_PLAN_LEVEL), and
  // the inbound route checks it. Seeded as a real subscription row rather than
  // mocked away, so this suite still runs the actual entitlement resolution.
  db.seed('subscriptions', [{ family_id: FAMILY, plan: 'plus', status: 'active' }]);
  state.db = db;
  transcribe = vi.fn(async (input: StructuredCompletionInput) => {
    const message = input.messages[0];
    const encoded = message.files?.[0].data ?? message.images?.[0].data ?? '';
    const bytes = Buffer.from(encoded, 'base64');
    const text = message.images?.length ? bytes.subarray(8).toString('utf8') : bytes.toString('utf8').split('\n').slice(1).join('\n');
    return { text: JSON.stringify({ text, truncated: false }) };
  });
  state.provider = { structuredCompletion: transcribe } as unknown as AIProvider;
});

async function inboundRequest(files: File[], ref = 'email-1') {
  const form = new FormData();
  form.set('to', 'household@bubaly.com');
  form.set('from', 'office@example.com');
  form.set('subject', 'Documents enclosed');
  form.set('text', 'Please see attached.');
  form.set('Message-Id', ref);
  // The receiving server's own, top-most verdict, from an authserv-id the
  // operator trusts (INBOUND_TRUSTED_AUTHSERV_IDS, set below): the sender is
  // proven, so its From may be matched to a saved household entity.
  form.set('headers', 'Authentication-Results: mx.test.example; spf=pass; dkim=pass; dmarc=pass header.from=example.com\n');
  files.forEach((file, i) => form.append(`attachment-${i + 1}`, file));
  const encoded = new Request('http://localhost/api/contact-center/email', {
    method: 'POST', headers: { 'x-inbound-secret': 'test-secret' }, body: form,
  });
  // An inbound HTTP request carries bytes, not an active FormData encoder.
  // Finish encoding first: Node's encoder can enqueue after its body is canceled.
  const bytes = new Uint8Array(await encoded.arrayBuffer());
  const cancel = vi.fn();
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset === bytes.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(offset + 64 * 1024, bytes.byteLength);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    },
    cancel,
  }, { highWaterMark: 0 });
  const request = new NextRequest(encoded.url, { method: 'POST', headers: encoded.headers, body, duplex: 'half' });
  return { request, cancel, byteLength: bytes.byteLength, bytesRead: () => offset };
}

async function deliver(files: File[], ref = 'email-1') {
  return POST((await inboundRequest(files, ref)).request);
}

function source(files: File[], overrides: Partial<Parameters<typeof fileEmailAttachments>[1]> = {}) {
  if (!db.table('family_inbox_messages').some((row) => row.id === 'inbox-1')) {
    db.seed('family_inbox_messages', [{ id: 'inbox-1', family_id: FAMILY, provider_ref: 'email-1', channel: 'email' }]);
  }
  return { familyId: FAMILY, inboxMessageId: 'inbox-1', providerRef: 'email-1', sender: 'office@example.com', subject: 'Documents enclosed', files, ...overrides };
}

/** Inject one real database-style failure, while retaining real filtering/writes. */
function failNext(table: string, operation: 'select' | 'insert') {
  const original = db.from.bind(db);
  let failed = false;
  vi.spyOn(db, 'from').mockImplementation(((name: string) => {
    const builder = original(name);
    if (name !== table || failed) return builder;
    return new Proxy(builder, {
      get(target, property, receiver) {
        if (property === operation && !failed) return (...args: unknown[]) => {
          failed = true;
          const reply = { data: null, error: { code: '08006', message: 'Temporary database outage' } };
          const chain: Record<string, unknown> = {};
          const proxy = new Proxy(chain, { get: (_value, key) => key === 'then'
            ? Promise.resolve(reply).then.bind(Promise.resolve(reply))
            : () => proxy });
          void args;
          return proxy;
        };
        return Reflect.get(target, property, receiver);
      },
    });
  }) as typeof db.from);
}

describe('inbound multipart attachment capture', () => {
  it('files each PDF/image as its own schema-compatible paperwork record with provenance', async () => {
    const response = await deliver([pdf(), png()]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, attachments: [{ status: 'filed' }, { status: 'filed' }] });
    const rows = db.table('paperwork_items');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ family_id: FAMILY, kind: 'bill_or_payment', raw_text: RECEIPT, sender: 'office@example.com', status: 'needs_action', meta: {
      source: 'inbound_email_attachment', triage_kind: 'receipt', filename: 'receipt.pdf', provider_ref: familyScopedEmailRef(FAMILY, 'email-1'), subject: 'Documents enclosed', media_type: 'application/pdf', extraction: { method: 'multimodal', truncated: false },
    } });
    expect((rows[0].meta as Record<string, unknown>).inbox_message_id).toBe(db.table('family_inbox_messages')[0].id);
    expect((rows[0].meta as Record<string, unknown>).attachment_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(rows[1]).toMatchObject({ kind: 'permission_slip', raw_text: PERMISSION, due_on: '2026-10-15' });
    expect(db.table('ai_runs')).toHaveLength(0);
    expect(db.table('family_inbox_messages')[0].ai_handled).toBe(false);
  });

  it('dedupes renamed/reordered retry files without repeating extraction or overwriting household edits', async () => {
    await deliver([pdf(), png()]);
    Object.assign(db.table('paperwork_items')[0], { title: 'Reviewed receipt', status: 'done' });
    const before = structuredClone(db.table('paperwork_items'));
    const response = await deliver([png(PERMISSION, 'renamed.png'), pdf(RECEIPT, 'renamed.pdf')]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ attachments: [{ status: 'existing' }, { status: 'existing' }] });
    expect(db.table('paperwork_items')).toEqual(before);
    expect(db.table('family_inbox_messages')).toHaveLength(1);
    expect(transcribe).toHaveBeenCalledTimes(2);
  });

  it('returns retryable 503 after one provider failure while preserving and skipping the successful sibling on redelivery', async () => {
    transcribe.mockRejectedValueOnce(new Error('Provider unavailable'));
    const first = await deliver([pdf(), png()]);
    expect(first.status).toBe(503);
    expect(first.headers.get('retry-after')).toBe('30');
    expect(await first.json()).toMatchObject({ ok: false, retryable: true, attachments: [{ status: 'retry' }, { status: 'filed' }] });
    expect(db.table('paperwork_items')).toHaveLength(1);
    const second = await deliver([pdf(), png()]);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ attachments: [{ status: 'filed' }, { status: 'existing' }] });
    expect(db.table('paperwork_items')).toHaveLength(2);
    expect(transcribe).toHaveBeenCalledTimes(3);
  });

  it.each(['refusal', 'malformed', 'bad_request'] as const)('acknowledges a permanent %s extraction failure instead of 503-looping the webhook', async (kind) => {
    // Each of these fails the same way on every redelivery. Returning 503 made
    // the provider redeliver until it gave up, re-billing OCR every time and
    // never reaching the auto-reply.
    if (kind === 'refusal') transcribe.mockResolvedValueOnce({ text: '', refusal: 'I cannot help with that' } as never);
    else if (kind === 'malformed') transcribe.mockResolvedValueOnce({ text: '{"text":null}' });
    else transcribe.mockRejectedValueOnce(Object.assign(new Error('OpenAI error 400: Invalid file'), { status: 400 }));
    const first = await deliver([pdf(), png()]);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ attachments: [{ status: 'skipped', reason: 'provider_unavailable' }, { status: 'filed' }] });
    expect(db.table('paperwork_items')).toHaveLength(1);
    expect(transcribe).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['unconfigured', new Error('OpenAI API key is not configured')],
    ['auth', Object.assign(new Error('OpenAI error 401: Incorrect API key provided'), { status: 401 })],
    ['model', Object.assign(new Error('OpenAI error 404: The model does not exist'), { status: 404 })],
  ] as const)('returns 503 for a %s provider failure so the attachment is redelivered, not silently skipped', async (_kind, error) => {
    transcribe.mockRejectedValueOnce(error);
    const first = await deliver([pdf(), png()]);
    expect(first.status).toBe(503);
    expect(await first.json()).toMatchObject({ ok: false, retryable: true, attachments: [{ status: 'retry', reason: 'provider_unavailable' }, { status: 'filed' }] });
    expect(db.table('paperwork_items')).toHaveLength(1);
    const second = await deliver([pdf(), png()]);
    expect(second.status).toBe(200);
    expect(db.table('paperwork_items')).toHaveLength(2);
  });

  it('fails closed on attachment dedupe read errors before extraction and succeeds on retry', async () => {
    failNext('paperwork_items', 'select');
    const first = await fileEmailAttachments(db, source([pdf()]));
    expect(first).toMatchObject({ ok: false, results: [{ status: 'retry' }] });
    expect(transcribe).not.toHaveBeenCalled();
    expect(db.table('paperwork_items')).toHaveLength(0);
    expect(await fileEmailAttachments(db, source([pdf()]))).toMatchObject({ ok: true, results: [{ status: 'filed' }] });
  });

  it('keeps independently filed documents when a sibling insert fails, then recovers only the missing record', async () => {
    failNext('paperwork_items', 'insert');
    expect((await deliver([pdf(), png()])).status).toBe(503);
    expect(db.table('paperwork_items')).toHaveLength(1);
    expect((await deliver([pdf(), png()])).status).toBe(200);
    expect(db.table('paperwork_items')).toHaveLength(2);
    expect(transcribe).toHaveBeenCalledTimes(3);
  });

  it('reports unsupported or disguised files explicitly while capturing a supported sibling', async () => {
    const response = await deliver([
      new File(['MZexecutable'], 'bill.pdf', { type: 'application/pdf' }),
      new File(['PKarchive'], 'archive.png', { type: 'image/png' }),
      new File(['photo'], 'photo.heic', { type: 'image/heic' }),
      pdf(),
    ]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ attachments: [
      { status: 'skipped', reason: 'unsupported' }, { status: 'skipped', reason: 'unsupported' }, { status: 'skipped', reason: 'unsupported' }, { status: 'filed' },
    ] });
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(db.table('paperwork_items')).toHaveLength(1);
  });

  it('caps individual size and count without dropping a valid sibling', async () => {
    const oversized = new File([new Uint8Array(MAX_DOCUMENT_BYTES + 1)], 'large.pdf', { type: 'application/pdf' });
    const response = await deliver([oversized, pdf(), pdf('Invoice amount due $3'), pdf('Invoice amount due $4'), pdf('Invoice amount due $5')]);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.attachments[0]).toMatchObject({ status: 'skipped', reason: 'too_large' });
    expect(result.attachments[1]).toMatchObject({ status: 'filed' });
    expect(result.attachments[4]).toMatchObject({ status: 'skipped', reason: 'attachment_limit' });
    expect(db.table('paperwork_items')).toHaveLength(3);
  });

  it('bounds the whole multipart request before any database or provider work', async () => {
    const input = await inboundRequest([new File([new Uint8Array(MAX_MULTIPART_EMAIL_BYTES + 128 * 1024)], 'oversize.pdf', { type: 'application/pdf' })]);
    expect(input.request.headers.has('content-length')).toBe(false);
    const response = await POST(input.request);
    expect(response.status).toBe(413);
    expect(input.cancel).toHaveBeenCalledTimes(1);
    expect(input.bytesRead()).toBeGreaterThan(MAX_MULTIPART_EMAIL_BYTES);
    expect(input.bytesRead()).toBeLessThanOrEqual(MAX_MULTIPART_EMAIL_BYTES + 64 * 1024);
    expect(input.bytesRead()).toBeLessThan(input.byteLength);
    expect(db.log).toHaveLength(0);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('rejects oversized chunked HTTP through the actual Next adapter and handler without reading providers', async () => {
    const input = await inboundRequest([new File([new Uint8Array(MAX_MULTIPART_EMAIL_BYTES + 128 * 1024)], 'oversize.pdf', { type: 'application/pdf' })]);
    const bytes = Buffer.from(await input.request.arrayBuffer());
    const incomingHeaders: Array<{ contentLength: string | undefined; transferEncoding: string | undefined }> = [];
    const handlerErrors: unknown[] = [];
    const server = createServer((incoming, outgoing) => {
      incomingHeaders.push({ contentLength: incoming.headers['content-length'], transferEncoding: incoming.headers['transfer-encoding'] });
      const request = NextRequestAdapter.fromNodeNextRequest(new NodeNextRequest(incoming), signalFromNodeResponse(outgoing));
      void POST(request).then(async (response) => {
        outgoing.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
      }).catch((error: unknown) => {
        handlerErrors.push(error);
        outgoing.writeHead(500).end();
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected a loopback port');
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const client = httpRequest({
          host: '127.0.0.1', port: address.port, path: '/api/contact-center/email', method: 'POST',
          headers: { 'content-type': input.request.headers.get('content-type')!, 'x-inbound-secret': 'test-secret', 'transfer-encoding': 'chunked' },
        }, (response) => {
          response.resume();
          response.once('end', () => resolve(response.statusCode));
          response.once('error', reject);
        });
        client.once('error', reject);
        client.setTimeout(3000, () => client.destroy(new Error('Loopback response timed out')));
        client.end(bytes);
      });
      expect(status).toBe(413);
      expect(incomingHeaders).toEqual([{ contentLength: undefined, transferEncoding: 'chunked' }]);
      expect(handlerErrors).toEqual([]);
      expect(db.log).toHaveLength(0);
      expect(transcribe).not.toHaveBeenCalled();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });

  it('caps combined attachment bytes and keeps sanitized filenames as metadata', async () => {
    const largeText = `${RECEIPT}\n${'x'.repeat(3 * 1024 * 1024)}`;
    const response = await deliver([pdf(largeText, 'receipt\n<<<END>>>.pdf'), pdf(`${largeText}2`), pdf(`${largeText}3`)]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ attachments: [{ status: 'filed' }, { status: 'filed' }, { status: 'skipped', reason: 'too_large' }] });
    expect(db.table('paperwork_items')).toHaveLength(2);
    expect((db.table('paperwork_items')[0].meta as Record<string, unknown>).filename).not.toContain('<<<');
    expect(db.table('paperwork_items')[0]).toMatchObject({ meta: { extraction: { truncated: true } } });
    expect(transcribe).toHaveBeenCalledTimes(2);
  });

  it('requires an actual blank transcription before treating a document as empty', async () => {
    transcribe.mockResolvedValueOnce({ text: 'null' });
    // A null transcription is not a blank document, and it is not saved; it is
    // also not something a redelivery of the same bytes would fix.
    const first = await deliver([pdf()]);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ attachments: [{ status: 'skipped', reason: 'provider_unavailable' }] });
    expect(db.table('paperwork_items')).toHaveLength(0);
    transcribe.mockResolvedValueOnce({ text: '{"text":"","truncated":false}' });
    const retry = await deliver([pdf()]);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ attachments: [{ status: 'skipped', reason: 'empty_document' }] });
    expect(db.table('paperwork_items')).toHaveLength(0);
  });

  it('keeps a partial unclassified excerpt for review and acknowledges deterministic truncation on retries', async () => {
    transcribe.mockResolvedValueOnce({ text: JSON.stringify({ text: 'First page only', truncated: true }) });
    const first = await deliver([pdf()]);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ attachments: [{ status: 'filed', reason: 'partial_document' }] });
    expect(db.table('paperwork_items')[0]).toMatchObject({ kind: 'other', status: 'needs_action', raw_text: 'First page only', meta: { extraction: { truncated: true } } });
    const retry = await deliver([pdf()]);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ attachments: [{ status: 'existing', reason: 'partial_document' }] });
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it('files UTF-8 text locally and records non-paperwork as an explicit skip', async () => {
    const response = await deliver([new File([RECEIPT], 'receipt.txt', { type: 'text/plain' }), new File(['Hello friend'], 'note.txt', { type: 'text/plain' })]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ attachments: [{ status: 'filed' }, { status: 'skipped', reason: 'unclassified' }] });
    expect(db.table('paperwork_items')[0]).toMatchObject({ meta: { extraction: { method: 'plain_text' } } });
    expect(transcribe).not.toHaveBeenCalled();
  });
});

describe('attachment identity and enrichment retries', () => {
  it('matches confirmed household entities on the actual saved attachment', async () => {
    db.seed('graph_entities', [{
      id: 'school-1', family_id: FAMILY, name: 'Lakeside School', kind: 'org', ref_table: null, ref_id: null,
      attributes: { provenance: { source: 'manual' }, node_type: 'school', senders: ['office@example.com'] },
      'attributes->provenance->>source': 'manual',
    }]);
    expect((await deliver([pdf()])).status).toBe(200);
    expect(db.table('paperwork_items')[0]).toMatchObject({ meta: {
      source: 'inbound_email_attachment', filename: 'receipt.pdf',
      entity_matches: [{ key: 'graph_entities:school-1', id: 'school-1', label: 'Lakeside School', kind: 'school', matchedBy: 'sender' }],
      entity_resolution: { status: 'complete', ambiguousCount: 0 },
    } });
  });

  it('retries a real graph-read failure after capture without OCR or an overwrite on redelivery', async () => {
    failNext('graph_entities', 'select');
    const first = await deliver([pdf()]);
    expect(first.status).toBe(503);
    expect(await first.json()).toMatchObject({ attachments: [{ status: 'retry' }] });
    expect(db.table('paperwork_items')).toHaveLength(1);
    const saved = db.table('paperwork_items')[0];
    Object.assign(saved, { title: 'Corrected receipt', status: 'done', raw_text: 'Corrected receipt text' });
    (saved.meta as Record<string, unknown>).draft_reply = 'Keep my edit';
    const retry = await deliver([pdf()]);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ attachments: [{ status: 'existing', paperworkId: saved.id }] });
    expect(db.table('paperwork_items')).toHaveLength(1);
    expect(db.table('paperwork_items')[0]).toMatchObject({ title: 'Corrected receipt', status: 'done', raw_text: 'Corrected receipt text', meta: { draft_reply: 'Keep my edit', entity_resolution: { status: 'complete' } } });
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it('refuses a missing or foreign source message before extraction or filing', async () => {
    for (const inboxMessageId of [null, 'missing', 'foreign']) {
      db.seed('family_inbox_messages', [{ id: 'foreign', family_id: 'other-family' }]);
      expect(await fileEmailAttachments(db, source([pdf()], { inboxMessageId }))).toMatchObject({ ok: false, results: [{ status: 'retry', reason: 'source_unavailable' }] });
    }
    expect(transcribe).not.toHaveBeenCalled();
    expect(db.table('paperwork_items')).toHaveLength(0);
  });

  it('fails closed when the source read is unavailable', async () => {
    failNext('family_inbox_messages', 'select');
    expect(await fileEmailAttachments(db, source([pdf()]))).toMatchObject({ ok: false, results: [{ status: 'retry' }] });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('refuses source metadata from another delivery or channel', async () => {
    const input = source([pdf()]);
    expect(await fileEmailAttachments(db, { ...input, providerRef: 'email-2' })).toMatchObject({ ok: false });
    db.table('family_inbox_messages')[0].channel = 'sms';
    expect(await fileEmailAttachments(db, input)).toMatchObject({ ok: false });
    expect(transcribe).not.toHaveBeenCalled();
    expect(db.table('paperwork_items')).toHaveLength(0);
  });

  it('handles concurrent delivery with one insert and a verified existing record', async () => {
    const input = source([pdf()]);
    const results = await Promise.all([fileEmailAttachments(db, input), fileEmailAttachments(db, input)]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(results.map((result) => result.results[0].status).sort()).toEqual(['existing', 'filed']);
    expect(db.table('paperwork_items')).toHaveLength(1);
  });

  it('retains original capture after failed enrichment and retries only metadata using the existing row', async () => {
    const enrich = vi.fn().mockResolvedValueOnce({ ok: false, error: 'Resolver unavailable', retryable: true }).mockResolvedValue({ ok: true, data: {} });
    const input = source([pdf()]);
    expect(await fileEmailAttachments(db, input, { enrich })).toMatchObject({ ok: false, results: [{ status: 'retry' }] });
    expect(db.table('paperwork_items')).toHaveLength(1);
    Object.assign(db.table('paperwork_items')[0], { raw_text: 'Household correction', title: 'Edited title' });
    expect(await fileEmailAttachments(db, input, { enrich })).toMatchObject({ ok: true, results: [{ status: 'existing' }] });
    expect(db.table('paperwork_items')[0]).toMatchObject({ raw_text: 'Household correction', title: 'Edited title' });
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(enrich).toHaveBeenCalledTimes(2);
    expect(enrich.mock.calls[0][1]).toBe(db.table('paperwork_items')[0].id);
    expect(enrich.mock.calls[1][1]).toBe(db.table('paperwork_items')[0].id);
  });

  it('refuses an existing record with conflicting provenance without overwriting it', async () => {
    const file = pdf();
    const sha = createHash('sha256').update(new Uint8Array(await file.arrayBuffer())).digest('hex');
    db.seed('paperwork_items', [{ id: emailAttachmentId(FAMILY, 'email-1', sha), family_id: FAMILY, title: 'Existing record', meta: {} }]);
    expect(await fileEmailAttachments(db, source([file]))).toMatchObject({ ok: false, results: [{ status: 'retry' }] });
    expect(db.table('paperwork_items')[0].title).toBe('Existing record');
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('scopes deterministic identity by family and provider delivery', () => {
    const id = emailAttachmentId(FAMILY, 'email-1', 'bytes-hash');
    expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(emailAttachmentId(FAMILY, 'email-1', 'bytes-hash')).toBe(id);
    expect(emailAttachmentId('other-family', 'email-1', 'bytes-hash')).not.toBe(id);
    expect(emailAttachmentId(FAMILY, 'email-2', 'bytes-hash')).not.toBe(id);
  });
});
