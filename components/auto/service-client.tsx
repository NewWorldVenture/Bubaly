'use client';

import { useState, useTransition } from 'react';

import { ActionError, useActionError } from '@/components/ui/action-error';
import { Wrench, Plus, Trash2 } from 'lucide-react';
import { saveAutoServiceAction, deleteAutoServiceAction } from '@/app/(app)/dashboard/auto/actions';
import { vehicleLabel } from '@/lib/auto/renewals';
import { useFormat } from '@/components/i18n/use-format';
import type { Tables } from '@/lib/database.types';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Field } from '@/components/home/field';
import { useConfirm } from '@/components/ui/confirm';
import { EmptyState } from '@/components/ui/states';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock } from '@/components/i18n/use-format';
import { formatCents } from '@/lib/wallet/ledger';

type AutoService = Tables<'auto_service_records'>;
type Vehicle = Tables<'vehicles'>;

// A service history runs over years; the default pattern ("Sun, Sep 20") does
// not say which one.
const DATE_WITH_YEAR = 'MMM d, yyyy';

export function AutoServiceClient({ records, vehicles }: { records: AutoService[]; vehicles: Vehicle[] }) {
  const clock = useFamilyClock();
  const { fmtDate } = useFormat();
  const t = useTranslations();
  const locale = useLocale();
  // In the reader's format. `auto_service_records.cost` is dollars (numeric, not
  // cents) with no currency column beside it, so the currency is USD.
  const money = (dollars: number) => formatCents(Math.round(dollars * 100), 'USD', locale.code);
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const { message: actionError, run, clear } = useActionError();
  const confirm = useConfirm();
  // The dialog covers the page, so a complaint about a save is shown inside it
  // and one about a delete on the page. Opening or leaving the dialog starts
  // clean, so neither is shown for the other's action.
  const openDialog = () => { clear(); setOpen(true); };
  const closeDialog = () => { clear(); setOpen(false); };
  // Nothing on this page brings a deleted record back: ask first, naming it.
  const remove = async (r: AutoService) => {
    if (!(await confirm({ title: t('confirm.deleteNamed', { name: r.title }), body: t('confirm.cannotBeUndone'), confirmLabel: t('a11y.delete') }))) return;
    start(async () => { await run(() => deleteAutoServiceAction(r.id)); });
  };
  const vName = (id: string | null) => { const v = vehicles.find((x) => x.id === id); return v ? vehicleLabel(v) : '—'; };
  const totalSpend = records.reduce((s, r) => s + (Number(r.cost) || 0), 0);

  return (
    <div className="space-y-4">
      {!open && <ActionError message={actionError} />}
      <div className="flex items-center justify-between">
        <div><h2 className="text-sm font-semibold">{t('serviceClient.serviceLog')}</h2><p className="text-xs text-muted">{t('serviceClient.oilChangesTiresRepairsAFull')}</p></div>
        <Button onClick={openDialog}><Plus className="h-4 w-4" /> {t('serviceClient.logService')}</Button>
      </div>

      {records.length === 0 ? (
        <EmptyState icon={Wrench} title={t('serviceClient.noServiceHistory')} description={t('serviceClient.logMaintenanceAsItHappens')} action={<Button onClick={openDialog}><Plus className="h-4 w-4" /> {t('serviceClient.logService')}</Button>} />
      ) : (
        <>
          <Badge tone="neutral">{t('serviceClient.totalLoggedAmount', { amount: money(totalSpend) })}</Badge>
          <div className="overflow-x-auto rounded-2xl border border-border">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="bg-elevated text-left text-xs text-muted"><tr><th className="px-3 py-2 font-medium">{t('serviceClient.service')}</th><th className="px-3 py-2 font-medium">{t('serviceClient.vehicle')}</th><th className="px-3 py-2 font-medium">{t('serviceClient.date')}</th><th className="px-3 py-2 font-medium">{t('serviceClient.mileage')}</th><th className="px-3 py-2 font-medium">{t('serviceClient.cost')}</th><th /></tr></thead>
              <tbody>
                {records.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <td className="px-3 py-2"><p className="font-medium">{r.title}</p>{r.provider && <p className="text-xs text-muted">{r.provider}</p>}</td>
                    <td className="px-3 py-2 text-muted">{vName(r.vehicle_id)}</td>
                    <td className="px-3 py-2 text-muted">{fmtDate(r.service_date, DATE_WITH_YEAR)}</td>
                    <td className="px-3 py-2 text-muted">{r.mileage != null ? `${r.mileage.toLocaleString(locale.code)} mi` : '—'}</td>
                    <td className="px-3 py-2">{r.cost != null ? money(Number(r.cost)) : '—'}</td>
                    <td className="px-3 py-2 text-right"><button aria-label={t('a11y.delete')} onClick={() => remove(r)} className="text-muted hover:text-danger"><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal open={open} onClose={closeDialog} title={t('serviceClient.logAService')}>
        <form action={(fd) => start(async () => { if (await run(() => saveAutoServiceAction(fd))) setOpen(false); })} className="space-y-3">
          <Field label={t('serviceClient.whatWasDone')}><Input name="title" required placeholder={t('serviceClient.oilChangeRotation')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('serviceClient.vehicle')}><Select name="vehicle_id" defaultValue=""><option value="">—</option>{vehicles.map((v) => <option key={v.id} value={v.id}>{vehicleLabel(v)}</option>)}</Select></Field>
            <Field label={t('serviceClient.date')}><Input type="date" name="service_date" defaultValue={clock.todayKey()} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('serviceClient.provider')}><Input name="provider" /></Field>
            <Field label={t('serviceClient.cost')}><Input type="number" inputMode="decimal" step="0.01" min="0" name="cost" /></Field>
            <Field label={t('serviceClient.mileage')}><Input type="number" name="mileage" min="0" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('serviceClient.nextDueDate')}><Input type="date" name="next_due_on" /></Field>
            <Field label={t('serviceClient.nextDueMileage')}><Input type="number" name="next_due_mileage" min="0" /></Field>
          </div>
          <Field label={t('serviceClient.notes')}><Textarea name="description" rows={2} /></Field>
          <ActionError message={actionError} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={closeDialog}>{t('serviceClient.cancel')}</Button><Button type="submit" loading={pending}>{t('serviceClient.save')}</Button></div>
        </form>
      </Modal>
    </div>
  );
}
