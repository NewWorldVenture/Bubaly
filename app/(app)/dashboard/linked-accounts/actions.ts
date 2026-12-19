'use server';

// Unlink one read-only linked account, or switch its personal/work label.
// Both act only on the signed-in person's OWN row in the active family, using
// the service client with the owner filters spelled out: family RLS on
// sync_accounts would let any member reach any member's row.

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServiceClient } from '@/lib/supabase/server';
import { getRefreshToken } from '@/lib/sync/accounts';
import { revokeToken as revokeGoogleToken } from '@/lib/sync/providers/google';
import { logSyncAudit } from '@/lib/sync/audit';
import { isAccountKind, isLinkProvider, readLinkedMarker } from '@/lib/linked-accounts/purposes';
import type { Json } from '@/lib/database.types';

const PATH = '/dashboard/linked-accounts';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function ownLinkedRow(accountId: string) {
  const ctx = await requireUserContext();
  if (!UUID.test(accountId)) return { ctx, row: null };
  const admin = createServiceClient();
  const { data, error } = await admin.from('sync_accounts')
    .select('id, provider, metadata')
    .eq('id', accountId).eq('user_id', ctx.user.id).eq('family_id', ctx.active.familyId)
    .maybeSingle();
  if (error) throw new Error('Could not read the linked account');
  if (!data || !isLinkProvider(data.provider) || !readLinkedMarker(data.metadata)) return { ctx, row: null };
  return { ctx, row: data as typeof data & { provider: 'google' | 'microsoft' } };
}

export async function unlinkAccountAction(formData: FormData): Promise<void> {
  const accountId = String(formData.get('accountId') ?? '');
  let query = 'error=unlink_failed';
  try {
    const { ctx, row } = await ownLinkedRow(accountId);
    if (!row) {
      query = 'error=not_found';
    } else {
      const admin = createServiceClient();
      // Google lets us withdraw the grant; Microsoft Graph has no revoke
      // endpoint, so the person is told how to remove it themselves.
      let revoked = false;
      if (row.provider === 'google') {
        const refresh = await getRefreshToken(admin, row.id).catch(() => null);
        if (refresh) revoked = await revokeGoogleToken(refresh).then(() => true).catch(() => false);
      }
      const { error } = await admin.from('sync_accounts').delete()
        .eq('id', row.id).eq('user_id', ctx.user.id).eq('family_id', ctx.active.familyId).select('id');
      // A row already gone is unlinked; an error is not.
      if (error) throw new Error('Could not delete the linked account');
      await logSyncAudit(admin, {
        user_id: ctx.user.id, family_id: ctx.active.familyId, provider: row.provider, action: 'unlink',
        detail: { revoked },
      });
      query = `unlinked=${row.provider}&revoked=${revoked ? '1' : '0'}`;
    }
  } catch (err) {
    if (err && typeof err === 'object' && 'digest' in err) throw err; // redirect from requireUserContext
    console.error('[linked-accounts] unlink failed');
  }
  revalidatePath(PATH);
  redirect(`${PATH}?${query}`);
}

export async function setAccountKindAction(formData: FormData): Promise<void> {
  const accountId = String(formData.get('accountId') ?? '');
  const kind = formData.get('kind');
  let query = 'error=update_failed';
  try {
    const { ctx, row } = await ownLinkedRow(accountId);
    if (!row || !isAccountKind(kind)) {
      query = 'error=not_found';
    } else {
      const metadata = (row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)) ? row.metadata : {};
      const marker = readLinkedMarker(metadata)!;
      const admin = createServiceClient();
      const { data: updated, error } = await admin.from('sync_accounts')
        .update({ metadata: { ...metadata, linkedAccount: { ...marker, kind } } as Json, updated_by: ctx.user.id })
        .eq('id', row.id).eq('user_id', ctx.user.id).eq('family_id', ctx.active.familyId).select('id');
      if (error || (updated ?? []).length !== 1) throw new Error('Could not update the linked account');
      query = 'relabelled=1';
    }
  } catch (err) {
    if (err && typeof err === 'object' && 'digest' in err) throw err;
    console.error('[linked-accounts] relabel failed');
  }
  revalidatePath(PATH);
  redirect(`${PATH}?${query}`);
}
