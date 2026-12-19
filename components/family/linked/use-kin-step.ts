'use client';

// One step on the linked-families screens: run the server action, say what
// happened, and re-read the page so it shows what the database now holds.
// A refusal from the engine arrives in its own words; the other three
// failures are ours to word.

import { useCallback, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useToast } from '@/components/ui/toast';
import type { KinActionResult, KinFailure } from '@/lib/family-os/kin/actions';

type T = ReturnType<typeof useTranslations>;

export function kinFailureText(t: T, failure: KinFailure): string {
  if (failure.reason === 'refused') return failure.message;
  if (failure.reason === 'switch_off') return t('linkedFamilies.switchOffShort');
  if (failure.reason === 'invalid') return t('linkedFamilies.checkAndTryAgain');
  return t('linkedFamilies.unavailable');
}

export function useKinStep() {
  const t = useTranslations();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();

  const run = useCallback(<R extends object>(
    work: () => Promise<KinActionResult<R>>,
    opts: { success?: string; onDone?: (result: { ok: true } & R) => void } = {},
  ) => {
    start(async () => {
      let result: KinActionResult<R>;
      try {
        result = await work();
      } catch {
        toast.error(t('linkedFamilies.unavailable'));
        return;
      }
      if (!result.ok) {
        toast.error(kinFailureText(t, result));
        return;
      }
      if (opts.success) toast.success(opts.success);
      opts.onDone?.(result);
      router.refresh();
    });
  }, [router, t, toast]);

  return { pending, run };
}
