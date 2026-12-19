'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useTranslations } from '@/components/i18n/locale-provider';
import { refreshUsageAction } from '@/app/(app)/admin/growth/actions';

/** Reads every provider again now and stores the numbers, so the trend has a fresh point. */
export function RefreshUsageButton() {
  const t = useTranslations();
  const router = useRouter();
  const { success, error } = useToast();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="outline"
      onClick={() => start(async () => {
        const res = await refreshUsageAction();
        if (res.ok) success(res.message ?? t('serviceGrowth.refreshed'));
        else error(res.error);
        router.refresh();
      })}
      disabled={pending}
    >
      <RefreshCw className={pending ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
      {pending ? t('serviceGrowth.refreshing') : t('serviceGrowth.refresh')}
    </Button>
  );
}
