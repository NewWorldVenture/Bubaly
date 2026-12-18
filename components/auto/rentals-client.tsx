'use client';

import { useState, useTransition } from 'react';

import { ActionError, useActionError } from '@/components/ui/action-error';
import { KeyRound, Plus, Pencil, Trash2, MapPin } from 'lucide-react';
import { saveRentalAction, deleteRentalAction } from '@/app/(app)/dashboard/auto/actions';
import { RENTAL_STATUSES } from '@/lib/auto/renewals';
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
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { instantToDatetimeLocal } from '@/lib/time/datetime-local';

type Rental = Tables<'rental_cars'>;
const TONE: Record<string, 'success' | 'brand' | 'neutral' | 'danger'> = { active: 'success', upcoming: 'brand', returned: 'neutral', cancelled: 'danger' };

export function RentalsClient({ rentals }: { rentals: Rental[] }) {
  const t = useTranslations();
  const { fmtDateTime, fmtMoney } = useFormat();
  // The form shows the family's wall time, the same zone saveRentalAction
  // reads it back in; the two are inverses only on the same clock.
  const clock = useFamilyClock();
  const toLocal = (iso: string | null) => instantToDatetimeLocal(iso, clock.timeZone);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Rental | null>(null);
  const [pending, start] = useTransition();
  const { message: actionError, run, clear } = useActionError();
  const confirm = useConfirm();
  // The dialog covers the page, so a complaint about a save is shown inside it
  // and one about a delete on the page: one message, in the place being looked
  // at. Opening or leaving the dialog starts clean, so neither is shown for the
  // other's action.
  const openDialog = (rental: Rental | null) => { clear(); setEditing(rental); setOpen(true); };
  const closeDialog = () => { clear(); setOpen(false); };
  const rentalLabel = (r: Rental) => r.company ?? r.vehicle_desc ?? t('rentalsClient.rental');
  // A deleted booking takes its confirmation number, times and notes with it
  // and nothing on this page brings it back: ask first, naming the rental.
  const remove = async (r: Rental) => {
    if (!(await confirm({ title: t('confirm.deleteNamed', { name: rentalLabel(r) }), body: t('confirm.cannotBeUndone'), confirmLabel: t('rentalsClient.delete') }))) return;
    start(async () => { await run(() => deleteRentalAction(r.id)); });
  };

  return (
    <div className="space-y-4">
      {!open && <ActionError message={actionError} />}
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t('rentalsClient.rentalCars')}</h2>
        <Button onClick={() => openDialog(null)}><Plus className="h-4 w-4" /> {t('rentalsClient.addRental')}</Button>
      </div>

      {rentals.length === 0 ? (
        <EmptyState icon={KeyRound} title={t('rentalsClient.noRentals')} description="Track rental reservations — confirmation, pickup/return, and coverage — all in one place." action={<Button onClick={() => openDialog(null)}><Plus className="h-4 w-4" /> {t('rentalsClient.addRental')}</Button>} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {rentals.map((r) => (
            <Card key={r.id}>
              <div className="flex items-start justify-between gap-2">
                <div><p className="font-semibold">{r.company ?? t('rentalsClient.rental')}</p><p className="text-xs text-muted">{r.vehicle_desc ?? '—'}{r.confirmation_number ? ` · #${r.confirmation_number}` : ''}</p></div>
                <Badge tone={TONE[r.status] ?? 'neutral'}>{r.status}</Badge>
              </div>
              <div className="mt-2 space-y-1 text-xs text-muted">
                {r.pickup_at && <p><MapPin className="mr-1 inline h-3 w-3" />Pick up {fmtDateTime(r.pickup_at)}{r.pickup_location ? ` · ${r.pickup_location}` : ''}</p>}
                {r.return_at && <p><MapPin className="mr-1 inline h-3 w-3" />Return {fmtDateTime(r.return_at)}{r.dropoff_location ? ` · ${r.dropoff_location}` : ''}</p>}
                {r.total_cost != null && <p>Total {fmtMoney(Math.round(Number(r.total_cost) * 100))}</p>}
              </div>
              <div className="mt-3 flex items-center gap-3 border-t border-border/50 pt-2 text-xs">
                <button onClick={() => openDialog(r)} className="inline-flex items-center gap-1 text-muted hover:text-fg"><Pencil className="h-3.5 w-3.5" />{' '}{t('rentalsClient.edit')}</button>
                <button onClick={() => remove(r)} className="inline-flex items-center gap-1 text-muted hover:text-danger"><Trash2 className="h-3.5 w-3.5" />{' '}{t('rentalsClient.delete')}</button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={open} onClose={closeDialog} title={editing ? t('dialogTitle.editRental') : t('dialogTitle.addRental')}>
        <form action={(fd) => start(async () => { if (await run(() => saveRentalAction(fd))) setOpen(false); })} className="space-y-3">
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('rentalsClient.company')}><Input name="company" defaultValue={editing?.company ?? ''} placeholder={t('rentalsClient.enterprise')} /></Field>
            <Field label={t('rentalsClient.confirmation')}><Input name="confirmation_number" defaultValue={editing?.confirmation_number ?? ''} /></Field>
          </div>
          <Field label={t('rentalsClient.vehicle')}><Input name="vehicle_desc" defaultValue={editing?.vehicle_desc ?? ''} placeholder={t('rentalsClient.midsizeSuv')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('rentalsClient.pickup')}><Input type="datetime-local" name="pickup_at" defaultValue={toLocal(editing?.pickup_at ?? null)} /></Field>
            <Field label={t('rentalsClient.return')}><Input type="datetime-local" name="return_at" defaultValue={toLocal(editing?.return_at ?? null)} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('rentalsClient.pickupLocation')}><Input name="pickup_location" defaultValue={editing?.pickup_location ?? ''} /></Field>
            <Field label={t('rentalsClient.dropoffLocation')}><Input name="dropoff_location" defaultValue={editing?.dropoff_location ?? ''} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('rentalsClient.dailyRate')}><Input type="number" inputMode="decimal" step="0.01" min="0" name="daily_rate" defaultValue={editing?.daily_rate ?? ''} /></Field>
            <Field label={t('rentalsClient.totalCost')}><Input type="number" inputMode="decimal" step="0.01" min="0" name="total_cost" defaultValue={editing?.total_cost ?? ''} /></Field>
            <Field label={t('rentalsClient.status')}><Select name="status" defaultValue={editing?.status ?? 'upcoming'}>{RENTAL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>
          </div>
          <Field label={t('rentalsClient.coverage')}><Input name="coverage" defaultValue={editing?.coverage ?? ''} placeholder={t('rentalsClient.cdwLdwIncluded')} /></Field>
          <Field label={t('rentalsClient.notes')}><Textarea name="notes" rows={2} defaultValue={editing?.notes ?? ''} /></Field>
          <ActionError message={actionError} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={closeDialog}>{t('rentalsClient.cancel')}</Button><Button type="submit" loading={pending}>{t('rentalsClient.save')}</Button></div>
        </form>
      </Modal>
    </div>
  );
}
