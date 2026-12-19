import 'server-only';

// Photos texted to the family's number get the same care as a photo snapped
// in the app — but only from a sender the code can PROVE is a member of this
// family (verifiedInboundSender: a number that member confirmed with a code).
// Anyone else's picture stays in the family inbox for a person to look at;
// a stranger's photo never puts anything on the calendar.
//
// Email is deliberately not handled here: a From header is whatever the sender
// typed (lib/contact-center/server.ts says why), so emailed attachments keep
// landing in Paperwork through the existing inbound pipeline, untouched.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { verifiedInboundSender } from '@/lib/contact-center/server';
import { fetchWithDeadline } from '@/lib/server/fetch-with-deadline';
import { assertFamilyAIAllowance } from '@/lib/server/ai-access';
import { withAiRequest } from '@/lib/ai/observability';
import { systemScopeForFamily } from '@/lib/services/scope';
import { textedCaptureId, textedMedia } from '@/lib/snap/texted';
import { handleSnap } from '@/lib/services/snap';
import type { DocumentInput } from '@/lib/ai/document-text';

type Admin = SupabaseClient<Database>;
const MAX_TEXTED_BYTES = 5 * 1024 * 1024;
const MEDIA_DEADLINE_MS = 10_000;

export type TextedSnapOutcome = 'no_media' | 'not_configured' | 'unverified_sender' | 'over_allowance' | 'unavailable' | 'handled' | 'not_handled';

async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > max) return null;
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

export async function snapTextedPhotos(admin: Admin, input: {
  familyId: string; params: Record<string, string>; accountSid: string | null | undefined; messageSid: string | null; from: string | null;
}): Promise<TextedSnapOutcome> {
  const accountSid = input.accountSid ?? '';
  const media = input.messageSid ? textedMedia(input.params, accountSid, input.messageSid) : [];
  if (media.length === 0 || !input.messageSid) return 'no_media';
  const configured = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!configured || !token || configured.toLowerCase() !== accountSid.toLowerCase()) return 'not_configured';

  const checked = await verifiedInboundSender(admin, { familyId: input.familyId, channel: 'sms', from: input.from });
  if (!checked.ok) return 'unavailable';
  if (!checked.sender || checked.sender.role === 'guest') return 'unverified_sender';

  const allowance = await assertFamilyAIAllowance(admin, input.familyId);
  if (!allowance.ok) return 'over_allowance';
  const scope = await systemScopeForFamily(admin, input.familyId, {
    userId: checked.sender.userId, memberId: checked.sender.memberId, role: checked.sender.role, actorKind: 'member',
  });
  if (!scope) return 'unavailable';

  const auth = `Basic ${Buffer.from(`${configured}:${token}`).toString('base64')}`;
  const files: DocumentInput[] = [];
  for (const [index, item] of media.entries()) {
    try {
      // Twilio answers with a redirect to its media store; fetch drops the
      // Authorization header when it leaves api.twilio.com.
      const res = await fetchWithDeadline(item.url, { headers: { authorization: auth } }, MEDIA_DEADLINE_MS);
      if (!res.ok) { console.error('[snap/texted] media fetch failed', { status: res.status }); continue; }
      const bytes = await readCapped(res, MAX_TEXTED_BYTES);
      if (!bytes || bytes.byteLength === 0) continue;
      files.push({ name: `texted-${index + 1}`, mediaType: item.contentType, bytes });
    } catch {
      console.error('[snap/texted] media fetch threw');
    }
  }
  if (files.length === 0) return 'unavailable';

  const captureId = textedCaptureId(input.familyId, input.messageSid);
  const result = await withAiRequest(scope, { feature: 'snap.read', text: 'Read a texted photo' }, async (obs) => {
    const handled = await handleSnap(scope, { captureId, files, source: 'text', sender: input.from }, { service: admin });
    if (handled.ok && handled.data.model && !handled.data.replay) obs.used(handled.data.model);
    return handled;
  });
  return result.ok ? 'handled' : 'not_handled';
}
