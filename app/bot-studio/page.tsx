import { BotStudio } from '@/components/bots/bot-studio';
import { authenticatedPersonalRuntime } from '@/lib/bubaly-runtime/personal-server';
import { getUser } from '@/lib/supabase/auth';
import { notFound, redirect } from 'next/navigation';
import { personalRuntimeConfig } from '@/lib/bubaly-runtime/personal-client';

export const dynamic = 'force-dynamic';
export default async function BotStudioPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!await getUser()) redirect('/login?redirect=/bot-studio');
  // Bot Studio exists only where Bubaly Bot's runtime is set up. Without it,
  // or for an account it does not serve, there is no page here.
  let configured = false;
  try { configured = personalRuntimeConfig() !== null; } catch { configured = false; }
  if (!configured) notFound();
  let runtime: Awaited<ReturnType<typeof authenticatedPersonalRuntime>>;
  try { runtime = await authenticatedPersonalRuntime(); } catch { notFound(); }
  const target = await runtime.client.read(runtime.authority);
  const query = await searchParams ?? {};
  return <main className="mx-auto max-w-5xl p-4"><BotStudio target={target} returnToOnboarding={query.returnTo === 'onboarding'} /></main>;
}
