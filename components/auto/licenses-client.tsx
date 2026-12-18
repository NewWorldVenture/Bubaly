'use client';

import { useState, useTransition } from 'react';

import { ActionError, useActionError } from '@/components/ui/action-error';
import { IdCard, Plus, Pencil, Trash2 } from 'lucide-react';
import { saveLicenseAction, deleteLicenseAction } from '@/app/(app)/dashboard/auto/actions';
import { renewalStatus } from '@/lib/auto/renewals';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import type { Tables } from '@/lib/database.types';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { useConfirm } from '@/components/ui/confirm';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Field } from '@/components/home/field';
import { EmptyState } from '@/components/ui/states';
import { useTranslations } from '@/components/i18n/locale-provider';

type License = Tables<'driver_licenses'>;
type Member = { id: string; display_name: string | null };

export function LicensesClient({ licenses, members }: { licenses: License[]; members: Member[] }) {
  const { fmtDate } = useFormat();
  // The family's day: `expires_on` is a DATE (lib/auto/renewals.ts).
  const todayKey = useFamilyClock().todayKey();
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<License | null>(null);
  const [pending, start] = useTransition();
  const { message: actionError, run, clear } = useActionError();
  const confirm = useConfirm();
  // The dialog covers the page, so a complaint about a save is shown inside it
  // and one about a delete on the page: one message, in the place being looked
  // at. Opening or leaving the dialog starts clean, so neither is shown for the
  // other's action.
  const openDialog = (license: License | null) => { clear(); setEditing(license); setOpen(true); };
  const closeDialog = () => { clear(); setOpen(false); };
  // A delete blanks the licence's number and notes and nothing restores it
  // (SCRUBBED_ON_DELETE in the auto actions): ask first, naming the holder.
  const remove = async (l: License) => {
    if (!(await confirm({ title: t('confirm.deleteNamed', { name: l.holder_name }), body: t('confirm.cannotBeUndone'), confirmLabel: t('licensesClient.delete') }))) return;
    start(async () => { await run(() => deleteLicenseAction(l.id)); });
  };

  return (
    <div className="space-y-4">
      {!open && <ActionError message={actionError} />}
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t('licensesClient.driverAposSLicenses')}</h2>
        <Button onClick={() => openDialog(null)}><Plus className="h-4 w-4" /> {t('licensesClient.addLicense')}</Button>
      </div>

      {licenses.length === 0 ? (
        <EmptyState icon={IdCard} title={t('licensesClient.noLicensesYet')} description={t('licensesClient.storeEachDriverSLicense')} action={<Button onClick={() => openDialog(null)}><Plus className="h-4 w-4" /> {t('licensesClient.addLicense')}</Button>} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {licenses.map((l) => {
            const s = renewalStatus(l.expires_on, todayKey);
            return (
              <Card key={l.id}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{l.holder_name}</p>
                    <p className="text-xs text-muted">{[l.state, l.license_class && `Class ${l.license_class}`].filter(Boolean).join(' · ') || '—'}</p>
                  </div>
                  <Badge tone={s.tone}>{s.label}</Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                  {l.license_number && <Badge tone="brand">#{l.license_number}</Badge>}
                  {l.expires_on && <Badge tone="neutral">Exp {fmtDate(l.expires_on, 'MMM d, yyyy')}</Badge>}
                </div>
                <div className="mt-3 flex items-center gap-3 border-t border-border/50 pt-2 text-xs">
                  <button onClick={() => openDialog(l)} className="inline-flex items-center gap-1 text-muted hover:text-fg"><Pencil className="h-3.5 w-3.5" />{' '}{t('licensesClient.edit')}</button>
                  <button onClick={() => remove(l)} className="inline-flex items-center gap-1 text-muted hover:text-danger"><Trash2 className="h-3.5 w-3.5" />{' '}{t('licensesClient.delete')}</button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={open} onClose={closeDialog} title={editing ? t('dialogTitle.editLicense') : t('dialogTitle.addLicense')}>
        <form action={(fd) => start(async () => { if (await run(() => saveLicenseAction(fd))) setOpen(false); })} className="space-y-3">
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('licensesClient.holderName')}><Input name="holder_name" required defaultValue={editing?.holder_name ?? ''} /></Field>
            <Field label={t('licensesClient.familyMember')}><Select name="member_id" defaultValue={editing?.member_id ?? ''}><option value="">—</option>{members.map((m) => <option key={m.id} value={m.id}>{m.display_name ?? 'Member'}</option>)}</Select></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('licensesClient.license')}><Input name="license_number" defaultValue={editing?.license_number ?? ''} /></Field>
            <Field label={t('licensesClient.state')}><Input name="state" maxLength={2} defaultValue={editing?.state ?? ''} placeholder="CA" /></Field>
            <Field label={t('licensesClient.class')}><Input name="license_class" defaultValue={editing?.license_class ?? ''} placeholder="C" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('licensesClient.issued')}><Input type="date" name="issued_on" defaultValue={editing?.issued_on ?? ''} /></Field>
            <Field label={t('licensesClient.expires')}><Input type="date" name="expires_on" defaultValue={editing?.expires_on ?? ''} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('licensesClient.endorsements')}><Input name="endorsements" defaultValue={editing?.endorsements ?? ''} /></Field>
            <Field label={t('licensesClient.restrictions')}><Input name="restrictions" defaultValue={editing?.restrictions ?? ''} placeholder={t('licensesClient.correctiveLenses')} /></Field>
          </div>
          <Field label={t('licensesClient.notes')}><Textarea name="notes" rows={2} defaultValue={editing?.notes ?? ''} /></Field>
          <ActionError message={actionError} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={closeDialog}>{t('licensesClient.cancel')}</Button><Button type="submit" loading={pending}>{editing ? 'Save' : 'Add'}</Button></div>
        </form>
      </Modal>
    </div>
  );
}
