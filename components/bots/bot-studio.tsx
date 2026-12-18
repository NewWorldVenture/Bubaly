'use client';
import { useRouter } from 'next/navigation';
import { BotPersonalizationStep } from '@/components/onboarding/bot-personalization-step';
import { STUDIO_COPY } from '@/lib/bots/studio-copy';
import type { BotTarget, SaveRequest } from '@/lib/bots/personalization';

export function BotStudio({ target, returnToOnboarding = false }: { target: BotTarget | null; returnToOnboarding?: boolean }) {
  const router = useRouter();
  async function save(value: SaveRequest) {
    const response = await fetch('/api/bot/studio', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
    if (!response.ok) return { kind: 'unknown' };
    return await response.json();
  }
  return <BotPersonalizationStep target={target} copy={STUDIO_COPY}
    persistence={target ? { mode: 'runtime', save } : undefined}
    onContinue={() => router.push(returnToOnboarding ? '/onboarding?bot=ready' : '/home')} />;
}
