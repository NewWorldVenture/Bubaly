'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Download, Plus, Home } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { ROLE_LABEL_KEYS, INVITABLE_ROLES, type MemberRole } from '@/lib/constants/roles';
import { adminCreateUserAction, adminCreateFamilyAction } from '@/app/(app)/admin/actions';
import { useTranslations } from '@/components/i18n/locale-provider';
import { csvDocument } from '@/lib/csv/spreadsheet-cell';

type ExportRow = { name: string; email: string; family: string; role: string; plan: string; status: string; joined: string };

function downloadCsv(rows: ExportRow[]) {
  const header = ['Name', 'Email', 'Family', 'Role', 'Plan', 'Status', 'Joined'];
  // Names, emails and family names are typed by users: csvDocument writes them
  // as text a spreadsheet will not run (lib/csv/spreadsheet-cell.ts).
  const lines = csvDocument([header, ...rows.map((r) => [r.name, r.email, r.family, r.role, r.plan, r.status, r.joined])]);
  const blob = new Blob([lines], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bubaly-users-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function UsersToolbar({ families, exportRows }: {
  families: { id: string; name: string }[];
  exportRows: ExportRow[];
}) {
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [modal, setModal] = useState<'user' | 'family' | null>(null);
  const [loading, setLoading] = useState(false);

  async function onCreateUser(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get('email') ?? '');
    const familyId = String(fd.get('familyId') ?? '');
    const role = String(fd.get('role') ?? '') as MemberRole;
    setLoading(true);
    let res: Awaited<ReturnType<typeof adminCreateUserAction>>;
    try {
      res = await adminCreateUserAction({ email, familyId: familyId || undefined, role: familyId ? role : undefined });
    } catch {
      // No answer is not a refusal: the invite may have gone out. Say so, and
      // read the list again so an account that was made shows.
      toastError(t('usersToolbar.noAnswer'));
      router.refresh();
      return;
    } finally {
      setLoading(false);
    }
    if (!res.ok) {
      toastError(res.error);
      // A failed answer can still have made the account ("User created, but
      // joining the family failed"), so the list is read again either way.
      router.refresh();
      return;
    }
    success(t('usersToolbar.inviteSentTheyLlGet'));
    setModal(null);
    router.refresh();
  }

  async function onCreateFamily(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setLoading(true);
    let res: Awaited<ReturnType<typeof adminCreateFamilyAction>>;
    try {
      res = await adminCreateFamilyAction({
        name: String(fd.get('name') ?? ''),
        timezone: String(fd.get('timezone') ?? 'UTC'),
        ownerEmail: String(fd.get('ownerEmail') ?? ''),
      });
    } catch {
      // As above: the family may have been created before the answer was lost.
      toastError(t('usersToolbar.noAnswer'));
      router.refresh();
      return;
    } finally {
      setLoading(false);
    }
    if (!res.ok) return toastError(res.error);
    success(t('usersToolbar.familyCreated'));
    setModal(null);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={() => downloadCsv(exportRows)}>
        <Download className="h-4 w-4" /> {t('usersToolbar.export')}
      </Button>
      <Button variant="secondary" size="sm" onClick={() => setModal('family')}>
        <Home className="h-4 w-4" /> {t('usersToolbar.createFamily')}
      </Button>
      <Button size="sm" onClick={() => setModal('user')}>
        <Plus className="h-4 w-4" /> {t('usersToolbar.addUser')}
      </Button>

      {modal === 'user' && (
        <Modal open onClose={() => setModal(null)} title={t('usersToolbar.addNewUser')} description={t('usersToolbar.sendsARealSupabaseSign')}>
          <form onSubmit={onCreateUser} className="space-y-4">
            <Field label={t('usersToolbar.email')} required>{(id) => <Input id={id} name="email" type="email" placeholder="person@example.com" autoFocus />}</Field>
            <Field label={t('usersToolbar.addDirectlyToAFamilyOptional')}>
              {(id) => (
                <Select id={id} name="familyId" defaultValue="">
                  <option value="">{t('usersToolbar.donTAddToA')}</option>
                  {families.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t('usersToolbar.roleInThatFamily')}>
              {(id) => (
                <Select id={id} name="role" defaultValue="adult">
                  {INVITABLE_ROLES.map((r) => <option key={r} value={r}>{t(ROLE_LABEL_KEYS[r])}</option>)}
                </Select>
              )}
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setModal(null)}>{t('usersToolbar.cancel')}</Button>
              <Button type="submit" loading={loading}>{t('usersToolbar.sendInvite')}</Button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'family' && (
        <Modal open onClose={() => setModal(null)} title={t('usersToolbar.createAFamily')} description={t('usersToolbar.createsTheFamilyWithAn')}>
          <form onSubmit={onCreateFamily} className="space-y-4">
            <Field label={t('usersToolbar.familyName')} required>{(id) => <Input id={id} name="name" placeholder={t('usersToolbar.theRiveraFamily')} autoFocus />}</Field>
            <Field label={t('usersToolbar.ownersEmail')} hint={t('usersToolbar.theyMustAlreadyHaveAn')} required>
              {(id) => <Input id={id} name="ownerEmail" type="email" placeholder="owner@example.com" />}
            </Field>
            <Field label={t('usersToolbar.timeZone')}>{(id) => <Input id={id} name="timezone" defaultValue="America/New_York" />}</Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setModal(null)}>{t('usersToolbar.cancel')}</Button>
              <Button type="submit" loading={loading}>{t('usersToolbar.createFamily')}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
