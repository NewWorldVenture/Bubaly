'use client';

// Per-user site super-admin toggle for the Admin → Users table. Writes the
// super_admins row via the guarded, audited adminSetSuperAdminAction. Built-in/
// env admins are shown locked (managed in code), and you can't toggle yourself
// off (the action also enforces both).

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { adminSetSuperAdminAction } from '@/app/(app)/admin/actions';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils/cn';
import { useTranslations } from '@/components/i18n/locale-provider';

export function SuperAdminToggle({ email, isAdmin, locked }: { email: string; isAdmin: boolean; locked: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [on, setOn] = useState(isAdmin);
  // The row the page last handed over. /admin/users is re-read on a search, a
  // page change and after any row's action, and this toggle stays mounted
  // through it (rows are keyed by member). When the page comes back with a
  // different answer, another admin's grant or removal say, that answer is
  // shown: a switch left on its first value offered to grant what was already
  // granted.
  const [loaded, setLoaded] = useState(isAdmin);
  let shown = on;
  if (loaded !== isAdmin) {
    setLoaded(isAdmin);
    setOn(isAdmin);
    shown = isAdmin;
  }
  const [pending, start] = useTransition();

  if (locked) {
    return (
      <span title={t('superAdminToggle.setViaCodeSuperAdminEmails')} className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-text">
        <ShieldCheck className="h-3.5 w-3.5" /> {t('superAdminToggle.adminCode')}
      </span>
    );
  }

  function toggle() {
    if (pending) return;
    const next = !shown;
    if (!window.confirm(next ? t('superAdminToggle.grantConfirm', { email }) : t('superAdminToggle.removeConfirm', { email }))) return;
    setOn(next); // optimistic
    start(async () => {
      let res: Awaited<ReturnType<typeof adminSetSuperAdminAction>>;
      try {
        res = await adminSetSuperAdminAction({ email, makeAdmin: next });
      } catch (error) {
        // The request itself failed (offline, a deploy mid-flight). Uncaught,
        // it left the switch showing access that was never saved and handed
        // the whole users page to the route's error boundary.
        console.error('[super-admin-toggle] request failed', error);
        setOn(!next);
        toastError(t('actions.couldNotUpdateSuperAdmin'));
        return;
      }
      if (!res.ok) {
        setOn(!next);
        toastError(res.error ?? t('actions.couldNotUpdateSuperAdmin'));
        return;
      }
      success(next ? t('superAdminToggle.nowSuperAdmin', { email }) : t('superAdminToggle.removedSuperAdmin', { email }));
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={pending}
      aria-pressed={shown}
      aria-label={t('superAdminToggle.superAdminFor', { email })}
      className={cn('relative h-6 w-10 rounded-full transition disabled:opacity-50', shown ? 'bg-brand' : 'bg-border')}
    >
      <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white transition', shown ? 'left-[18px]' : 'left-0.5')} />
    </button>
  );
}
