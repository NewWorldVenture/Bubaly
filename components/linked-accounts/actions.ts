'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { requireUserContext } from '@/lib/supabase/auth';
import { LINK_PROMPT_DISMISSED_COOKIE } from '@/components/linked-accounts/prompt-cookie';

/** "Not now" on the one-tap linking card: hide it on this device for 60 days. */
export async function dismissLinkPromptAction(): Promise<void> {
  await requireUserContext();
  const jar = await cookies();
  jar.set(LINK_PROMPT_DISMISSED_COOKIE, '1', {
    path: '/',
    maxAge: 60 * 24 * 60 * 60,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  });
  revalidatePath('/home');
  revalidatePath('/dashboard');
}
