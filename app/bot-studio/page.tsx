import { BotStudio } from '@/components/bots/bot-studio';
import { authenticatedPersonalRuntime } from '@/lib/bubaly-runtime/personal-server';
import { getUser } from '@/lib/supabase/auth';
import { redirect } from 'next/navigation';
import { personalRuntimeConfig } from '@/lib/bubaly-runtime/personal-client';

export const dynamic = 'force-dynamic';
export default async function BotStudioPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!await getUser()) redirect('/login?redirect=/bot-studio');
  // Bot Studio exists only where Bubaly Bot's runtime is set up. Without it,
  // or for an account it does not serve, the person goes home.
  let configured = false;
  try { configured = personalRuntimeConfig() !== null; } catch { configured = false; }
  if (!configured) redirect('/home');
  let runtime: Awaited<ReturnType<typeof authenticatedPersonalRuntime>>;
  try { runtime = await authenticatedPersonalRuntime(); } catch { redirect('/home'); }
  const target = await runtime.client.read(runtime.authority);
  const query = await searchParams ?? {};
  return <main className="mx-auto max-w-5xl px-[max(1rem,var(--safe-left))] pb-[calc(1rem+var(--safe-bottom))] pt-[calc(1rem+var(--safe-top))]"><BotStudio target={target} returnToOnboarding={query.returnTo === 'onboarding'} /></main>;
}
