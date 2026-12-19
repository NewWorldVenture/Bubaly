'use client';

import { useState, useTransition } from 'react';

import { ActionError, useActionError } from '@/components/ui/action-error';
import { useConfirm } from '@/components/ui/confirm';
import { FileText, Plus, Pencil, Trash2, ClipboardCheck } from 'lucide-react';
import {
  saveRegistrationAction, deleteRegistrationAction, saveInspectionAction, deleteInspectionAction,
} from '@/app/(app)/dashboard/auto/actions';
import { renewalStatus, vehicleLabel, INSPECTION_TYPES } from '@/lib/auto/renewals';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import type { Tables } from '@/lib/database.types';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Field } from '@/components/home/field';
import { EmptyState } from '@/components/ui/states';
import { useTranslations } from '@/components/i18n/locale-provider';

type Registration = Tables<'vehicle_registrations'>;
type Inspection = Tables<'vehicle_inspections'>;
type Vehicle = Tables<'vehicles'>;

export function RegistrationClient({
  registrations, inspections, vehicles, ownOnly = false,
}: {
  registrations: Registration[]; inspections: Inspection[]; vehicles: Vehicle[];
  /** The viewer reads only the registrations they added (the held 0514). */
  ownOnly?: boolean;
}) {
  const { fmtDate } = useFormat();
  // The family's day: `expires_on` is a DATE (lib/auto/renewals.ts).
  const todayKey = useFamilyClock().todayKey();
  const tr = useTranslations();
  const [regOpen, setRegOpen] = useState(false);
  const [regEdit, setRegEdit] = useState<Registration | null>(null);
  const [inspOpen, setInspOpen] = useState(false);
  const [inspEdit, setInspEdit] = useState<Inspection | null>(null);
  const [pending, start] = useTransition();
  const { message: actionError, run, clear } = useActionError();
  const confirm = useConfirm();
  // A refusal belongs to the attempt that earned it: opening or leaving a
  // dialog starts clean, so a failed delete is not read as a failed save.
  const openReg = (row: Registration | null) => { clear(); setRegEdit(row); setRegOpen(true); };
  const closeReg = () => { clear(); setRegOpen(false); };
  const openInsp = (row: Inspection | null) => { clear(); setInspEdit(row); setInspOpen(true); };
  const closeInsp = () => { clear(); setInspOpen(false); };
  // A delete blanks the plate, the station and the notes for good
  // (SCRUBBED_ON_DELETE in the auto actions), so it asks first.
  const remove = async (title: string, action: () => Promise<unknown>) => {
    if (!(await confirm({ title, body: tr('confirm.cannotBeUndone'), confirmLabel: tr('registrationClient.delete') }))) return;
    start(async () => { await run(action); });
  };
  const vName = (id: string | null) => { const v = vehicles.find((x) => x.id === id); return v ? vehicleLabel(v) : '—'; };

  return (
    <div className="space-y-6">
      {/* While a dialog is open the page is behind its scrim, so the dialog
          carries the message instead (below). */}
      {!regOpen && !inspOpen && <ActionError message={actionError} />}
      {/* Registrations */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><FileText className="h-4 w-4 text-brand-text" /> {tr('registrationClient.registrations')}</h2>
          <Button onClick={() => openReg(null)}><Plus className="h-4 w-4" /> Add</Button>
        </div>
        {ownOnly && <p className="text-xs text-muted">{tr('householdMoney.onlyWhatYouAdded')}</p>}
        {registrations.length === 0 ? (
          <EmptyState icon={FileText} title={tr('registrationClient.noRegistrations')} description={tr('registrationClient.trackEachVehicleSRegistration')} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {registrations.map((r) => {
              const s = renewalStatus(r.expires_on, todayKey);
              return (
                <Card key={r.id}>
                  <div className="flex items-start justify-between gap-2">
                    <div><p className="font-semibold">{vName(r.vehicle_id)}</p><p className="text-xs text-muted">{[r.plate, r.state].filter(Boolean).join(' · ') || '—'}{r.expires_on ? ` · exp ${fmtDate(r.expires_on)}` : ''}</p></div>
                    <Badge tone={s.tone}>{s.label}</Badge>
                  </div>
                  <div className="mt-3 flex items-center gap-3 border-t border-border/50 pt-2 text-xs">
                    <button onClick={() => openReg(r)} className="inline-flex items-center gap-1 text-muted hover:text-fg"><Pencil className="h-3.5 w-3.5" />{tr('registrationClient.edit')}</button>
                    <button onClick={() => remove(tr('registrationClient.deleteThisRegistration'), () => deleteRegistrationAction(r.id))} className="inline-flex items-center gap-1 text-muted hover:text-danger"><Trash2 className="h-3.5 w-3.5" />{tr('registrationClient.delete')}</button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Inspections */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><ClipboardCheck className="h-4 w-4 text-brand-text" /> {tr('registrationClient.inspectionStickers')}</h2>
          <Button onClick={() => openInsp(null)}><Plus className="h-4 w-4" /> Add</Button>
        </div>
        {inspections.length === 0 ? (
          <EmptyState icon={ClipboardCheck} title={tr('registrationClient.noInspections')} description={tr('registrationClient.trackSafetyEmissionsStickerExpiry')} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {inspections.map((i) => {
              const s = renewalStatus(i.expires_on, todayKey);
              return (
                <Card key={i.id}>
                  <div className="flex items-start justify-between gap-2">
                    <div><p className="font-semibold">{vName(i.vehicle_id)}</p><p className="text-xs capitalize text-muted">{i.inspection_type}{i.result ? ` · ${i.result}` : ''}{i.expires_on ? ` · exp ${fmtDate(i.expires_on)}` : ''}</p></div>
                    <Badge tone={s.tone}>{s.label}</Badge>
                  </div>
                  <div className="mt-3 flex items-center gap-3 border-t border-border/50 pt-2 text-xs">
                    <button onClick={() => openInsp(i)} className="inline-flex items-center gap-1 text-muted hover:text-fg"><Pencil className="h-3.5 w-3.5" />{' '}{tr('registrationClient.edit')}</button>
                    <button onClick={() => remove(tr('registrationClient.deleteThisInspection'), () => deleteInspectionAction(i.id))} className="inline-flex items-center gap-1 text-muted hover:text-danger"><Trash2 className="h-3.5 w-3.5" />{' '}{tr('registrationClient.delete')}</button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Registration modal */}
      <Modal open={regOpen} onClose={closeReg} title={regEdit ? tr('dialogTitle.editRegistration') : tr('dialogTitle.addRegistration')}>
        <form action={(fd) => start(async () => { if (await run(() => saveRegistrationAction(fd))) setRegOpen(false); })} className="space-y-3">
          {regEdit && <input type="hidden" name="id" value={regEdit.id} />}
          <Field label={tr('registrationClient.vehicle')}><Select name="vehicle_id" defaultValue={regEdit?.vehicle_id ?? ''}><option value="">—</option>{vehicles.map((v) => <option key={v.id} value={v.id}>{vehicleLabel(v)}</option>)}</Select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('registrationClient.plate')}><Input name="plate" defaultValue={regEdit?.plate ?? ''} /></Field>
            <Field label={tr('registrationClient.state')}><Input name="state" maxLength={2} defaultValue={regEdit?.state ?? ''} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label={tr('registrationClient.registered')}><Input type="date" name="registered_on" defaultValue={regEdit?.registered_on ?? ''} /></Field>
            <Field label={tr('registrationClient.expires')}><Input type="date" name="expires_on" defaultValue={regEdit?.expires_on ?? ''} /></Field>
            <Field label="Fee"><Input type="number" name="fee" defaultValue={regEdit?.fee ?? ''} /></Field>
          </div>
          <Field label={tr('registrationClient.notes')}><Textarea name="notes" rows={2} defaultValue={regEdit?.notes ?? ''} /></Field>
          <ActionError message={actionError} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={closeReg}>{tr('registrationClient.cancel')}</Button><Button type="submit" loading={pending}>{tr('registrationClient.save')}</Button></div>
        </form>
      </Modal>

      {/* Inspection modal */}
      <Modal open={inspOpen} onClose={closeInsp} title={inspEdit ? tr('dialogTitle.editInspection') : tr('dialogTitle.addInspection')}>
        <form action={(fd) => start(async () => { if (await run(() => saveInspectionAction(fd))) setInspOpen(false); })} className="space-y-3">
          {inspEdit && <input type="hidden" name="id" value={inspEdit.id} />}
          <Field label={tr('registrationClient.vehicle')}><Select name="vehicle_id" defaultValue={inspEdit?.vehicle_id ?? ''}><option value="">—</option>{vehicles.map((v) => <option key={v.id} value={v.id}>{vehicleLabel(v)}</option>)}</Select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('registrationClient.type')}><Select name="inspection_type" defaultValue={inspEdit?.inspection_type ?? 'safety'}>{INSPECTION_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select></Field>
            <Field label={tr('registrationClient.result')}><Select name="result" defaultValue={inspEdit?.result ?? ''}><option value="">—</option><option value="pass">{tr('registrationClient.pass')}</option><option value="fail">{tr('registrationClient.fail')}</option><option value="advisory">{tr('registrationClient.advisory')}</option></Select></Field>
          </div>
          <Field label={tr('registrationClient.station')}><Input name="station" defaultValue={inspEdit?.station ?? ''} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('registrationClient.inspected')}><Input type="date" name="inspected_on" defaultValue={inspEdit?.inspected_on ?? ''} /></Field>
            <Field label={tr('registrationClient.stickerExpires')}><Input type="date" name="expires_on" defaultValue={inspEdit?.expires_on ?? ''} /></Field>
          </div>
          <Field label={tr('registrationClient.notes')}><Textarea name="notes" rows={2} defaultValue={inspEdit?.notes ?? ''} /></Field>
          <ActionError message={actionError} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={closeInsp}>{tr('registrationClient.cancel')}</Button><Button type="submit" loading={pending}>{tr('registrationClient.save')}</Button></div>
        </form>
      </Modal>
    </div>
  );
}
