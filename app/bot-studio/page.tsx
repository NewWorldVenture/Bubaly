import { BotStudio } from '@/components/bots/bot-studio';
import { authenticatedPersonalRuntime } from '@/lib/bubaly-runtime/personal-server';
import { getUser } from '@/lib/supabase/auth';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';
export default async function BotStudioPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!await getUser()) redirect('/login?redirect=/bot-studio');
  const { client, authority } = await authenticatedPersonalRuntime();
  const target = await client.read(authority);
  const query = await searchParams ?? {};
  return <main className="mx-auto max-w-5xl p-4"><BotStudio target={target} returnToOnboarding={query.returnTo === 'onboarding'} /></main>;
}
