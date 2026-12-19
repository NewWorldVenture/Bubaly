'use client';

import { useState, useTransition } from 'react';

import { ActionError, useActionError } from '@/components/ui/action-error';
import { Wrench, Plus, Trash2, CalendarClock } from 'lucide-react';
import { saveServiceRecordAction, deleteServiceRecordAction } from '@/app/(app)/dashboard/home/actions';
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

type ServiceRecord = Tables<'home_service_records'>;
type Asset = Tables<'home_assets'>;

export function ServiceClient({ records, assets }: { records: ServiceRecord[]; assets: Asset[] }) {
  const clock = useFamilyClock();
  const { fmtDate } = useFormat();
  const t = useTranslations();
  const locale = useLocale();
  // In the reader's format. `home_service_records.cost` is dollars (numeric, not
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
  // Nothing on this page brings a deleted visit back: ask first, naming it.
  const remove = async (r: ServiceRecord) => {
    if (!(await confirm({ title: t('confirm.deleteNamed', { name: r.title }), body: t('confirm.cannotBeUndone'), confirmLabel: t('a11y.delete') }))) return;
    start(async () => { await run(() => deleteServiceRecordAction(r.id)); });
  };
  const assetName = (id: string | null) => assets.find((a) => a.id === id)?.name ?? null;
  const totalSpend = records.reduce((s, r) => s + (Number(r.cost) || 0), 0);

  return (
    <div className="space-y-4">
      {!open && <ActionError message={actionError} />}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t('serviceClient.serviceLog')}</h1>
          <p className="text-sm text-muted">{t('serviceClient.aCompleteRepairAmpMaintenanceHistory')}</p>
        </div>
        <Button onClick={openDialog}><Plus className="h-4 w-4" /> {t('serviceClient.logService')}</Button>
      </div>

      {records.length > 0 && (
        <div className="grid-stats">
          <div className="stat-card"><div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand/10 text-brand-text"><Wrench className="h-5 w-5" /></div><div><p className="text-xl font-bold leading-none">{records.length}</p><p className="mt-1 text-xs text-muted">{t('serviceClient.records')}</p></div></div>
          <div className="stat-card"><div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-success/10 text-success"><CalendarClock className="h-5 w-5" /></div><div><p className="text-xl font-bold leading-none">{money(totalSpend)}</p><p className="mt-1 text-xs text-muted">{t('serviceClient.totalLoggedSpend')}</p></div></div>
        </div>
      )}

      {records.length === 0 ? (
        <EmptyState icon={Wrench} title={t('serviceClient.noServiceHistoryYet')} description={t('serviceClient.logRepairsAndMaintenanceAs')} action={<Button onClick={openDialog}><Plus className="h-4 w-4" /> {t('serviceClient.logService')}</Button>} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-elevated text-left text-xs text-muted">
              <tr><th className="px-3 py-2 font-medium">{t('serviceClient.service')}</th><th className="px-3 py-2 font-medium">{t('serviceClient.asset')}</th><th className="px-3 py-2 font-medium">{t('serviceClient.date')}</th><th className="px-3 py-2 font-medium">{t('serviceClient.cost')}</th><th className="px-3 py-2 font-medium">{t('serviceClient.nextDue')}</th><th /></tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="px-3 py-2"><p className="font-medium">{r.title}</p>{r.provider && <p className="text-xs text-muted">{r.provider}</p>}</td>
                  <td className="px-3 py-2 text-muted">{assetName(r.asset_id) ?? '—'}</td>
                  <td className="px-3 py-2 text-muted">{fmtDate(r.service_date)}</td>
                  <td className="px-3 py-2">{r.cost != null ? money(Number(r.cost)) : '—'}</td>
                  <td className="px-3 py-2">{r.next_due_on ? <Badge tone="warning">{fmtDate(r.next_due_on)}</Badge> : '—'}</td>
                  <td className="px-3 py-2 text-right"><button aria-label={t('a11y.delete')} onClick={() => remove(r)} className="text-muted hover:text-danger"><Trash2 className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={closeDialog} title={t('serviceClient.logAService')}>
        <form action={(fd) => start(async () => { if (await run(() => saveServiceRecordAction(fd))) setOpen(false); })} className="space-y-3">
          <Field label={t('serviceClient.whatWasDone')}><Input name="title" required placeholder={t('serviceClient.hvacAnnualTuneUp')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('serviceClient.asset')}>
              <Select name="asset_id" defaultValue=""><option value="">{t('serviceClient.none')}</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
            </Field>
            <Field label={t('serviceClient.date')}><Input type="date" name="service_date" defaultValue={clock.todayKey()} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('serviceClient.provider')}><Input name="provider" placeholder={t('serviceClient.acmeHeating')} /></Field>
            <Field label={t('serviceClient.cost')}><Input type="number" inputMode="decimal" step="0.01" name="cost" /></Field>
          </div>
          <Field label={t('serviceClient.nextDueOptional')}><Input type="date" name="next_due_on" /></Field>
          <Field label={t('serviceClient.notes')}><Textarea name="description" rows={2} /></Field>
          <ActionError message={actionError} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={closeDialog}>{t('serviceClient.cancel')}</Button><Button type="submit" loading={pending}>{t('serviceClient.save')}</Button></div>
        </form>
      </Modal>
    </div>
  );
}
