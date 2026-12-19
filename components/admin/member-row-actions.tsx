'use client';

import { useState } from 'react';
import { useDismissOnEscape } from '@/lib/hooks/use-dismiss-on-escape';
import { useRouter } from 'next/navigation';
import { MoreHorizontal, UserMinus, Pencil } from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ROLE_LABEL_KEYS, ROLE_ORDER } from '@/lib/constants/roles';
import { adminRemoveMemberAction, adminUpdateMemberAction } from '@/app/(app)/admin/actions';
import type { MemberRole } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';

export function MemberRowActions({ memberId, displayName, role }: { memberId: string; displayName: string; role: MemberRole }) {
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [open, setOpen] = useState(false);
  useDismissOnEscape(open, () => setOpen(false));
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  async function removeFromFamily() {
    if (!confirm(t('memberRowActions.removeThisPersonFromThe'))) return;
    setBusy(true);
    // A call that never reaches the server (offline, a new deploy) must say so
    // and must not leave the item disabled.
    let res: Awaited<ReturnType<typeof adminRemoveMemberAction>>;
    try {
      res = await adminRemoveMemberAction(memberId);
    } catch {
      setOpen(false);
      return toastError(t('actions.couldNotRemoveThatMember'));
    } finally {
      setBusy(false);
    }
    setOpen(false);
    if (!res.ok) return toastError(res.error);
    if (res.data?.warning) toastError(res.data.warning);
    else success(t('memberRowActions.removedFromFamily'));
    router.refresh();
  }

  async function saveEdit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const newName = String(form.get('display_name') ?? '').trim();
    const newRole = String(form.get('role') ?? role) as MemberRole;
    if (!newName) { toastError(t('memberRowActions.nameIsRequired')); return; }
    setBusy(true);
    // As above: an unreachable server leaves Save usable and says why.
    let res: Awaited<ReturnType<typeof adminUpdateMemberAction>>;
    try {
      res = await adminUpdateMemberAction(memberId, { displayName: newName, role: newRole });
    } catch {
      return toastError(t('actions.couldNotUpdateThatMember'));
    } finally {
      setBusy(false);
    }
    if (!res.ok) return toastError(res.error);
    if (res.data?.warning) toastError(res.data.warning);
    else success(t('memberRowActions.memberUpdated'));
    setEditing(false);
    router.refresh();
  }

  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} className="rounded-lg p-1.5 text-muted hover:bg-elevated" aria-label={t('memberRowActions.rowActions')}>
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <>
          {/* Presentational: no content, no name, nothing to focus. A click anywhere
              dismisses the menu; the keyboard path is Escape, bound above. */}
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
          <div aria-hidden="true" className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full z-20 mt-1 w-48 rounded-xl popover-surface p-1 shadow-glass animate-fade-in">
            <button onClick={() => { setOpen(false); setEditing(true); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-elevated">
              <Pencil className="h-4 w-4" /> {t('memberRowActions.editMember')}
            </button>
            <button onClick={removeFromFamily} disabled={busy} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-danger hover:bg-elevated disabled:opacity-50">
              <UserMinus className="h-4 w-4" /> {t('memberRowActions.removeFromFamily')}
            </button>
          </div>
        </>
      )}

      {editing && (
        <Modal open onClose={() => setEditing(false)} title={t('memberRowActions.editMember')}>
          <form onSubmit={saveEdit} className="space-y-4">
            <Field label={t('memberRowActions.name')} required>
              {(id) => <Input id={id} name="display_name" defaultValue={displayName} autoFocus />}
            </Field>
            <Field label={t('memberRowActions.role')}>
              {(id) => (
                <Select id={id} name="role" defaultValue={role}>
                  {ROLE_ORDER.map((r) => <option key={r} value={r}>{t(ROLE_LABEL_KEYS[r])}</option>)}
                </Select>
              )}
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setEditing(false)}>{t('memberRowActions.cancel')}</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
