'use client';

import { useMemo, useState } from 'react';
import {
  PawPrint, Plus, Trash2, Stethoscope, Syringe, Pill, Scissors, Scale,
  CalendarClock, AlertTriangle, Sparkles, X, ChevronRight, Phone,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select, Textarea } from '@/components/ui/input';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import {
  PET_SPECIES, CARE_KINDS, speciesMeta, careKindMeta,
  petAgeLabel, careUrgency, upcomingCare, careSummary, recommendedCare, supersededCareIds,
  type CareUrgency,
} from '@/lib/pets/care';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat, useFamilyCalendarToday } from '@/components/i18n/use-format';
import { useConfirm } from '@/components/ui/confirm';
import { todayInZone } from '@/lib/schedule/zoned';

type Pet = Tables<'pets'>;
type CareRecord = Tables<'pet_care_records'>;

const CARE_ICON: Record<string, typeof Pill> = {
  vaccination: Syringe, vet_visit: Stethoscope, medication: Pill,
  grooming: Scissors, weight: Scale, other: PawPrint,
};

const URGENCY_STYLE: Record<CareUrgency, string> = {
  overdue: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  due_soon: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  upcoming: 'border-border bg-surface/50 text-muted',
  ok: 'border-border bg-surface/50 text-muted',
};


export function PetsModule() {
  const { fmtDate: fmt } = useFormat();
  const fmtDate = (d: string) => fmt(d.slice(0, 10), 'MMM d, yyyy');
  const clock = useFamilyClock();
  const familyToday = useFamilyCalendarToday();
  const t = useTranslations();
  const { familyId, userId } = useApp();
  const { success, error: toastError } = useToast();

  const pets = useRealtimeQuery<Pet>({
    table: 'pets', familyId,
    fetcher: (s) => s.from('pets').select('*').eq('family_id', familyId).eq('is_active', true).order('created_at'),
    deps: [familyId],
  });
  const allRecords = useRealtimeQuery<CareRecord>({
    table: 'pet_care_records', familyId,
    fetcher: (s) => s.from('pet_care_records').select('*').eq('family_id', familyId).order('record_date', { ascending: false }),
    deps: [familyId],
  });

  const [addPetOpen, setAddPetOpen] = useState(false);
  const [selected, setSelected] = useState<Pet | null>(null);
  const [careForPet, setCareForPet] = useState<Pet | null>(null);

  // Care records of the pets still in the household. Removing a pet only marks
  // it inactive (its records stay: the ON DELETE CASCADE of migration 0083 fires
  // only on a real delete, which this screen never issues), so a removed pet's
  // overdue booster kept counting in Care status and listed in Upcoming care
  // with no name. The confirm now says the records are kept.
  const activeRecordData = useMemo(() => {
    const ids = new Set(pets.data.map((p) => p.id));
    return allRecords.data.filter((r) => ids.has(r.pet_id));
  }, [pets.data, allRecords.data]);
  const records = { ...allRecords, data: activeRecordData };

  const summary = useMemo(
    () => careSummary(pets.data.length, records.data, familyToday),
    [pets.data.length, records.data, familyToday],
  );
  const upcoming = useMemo(() => upcomingCare(records.data, familyToday).slice(0, 6), [records.data, familyToday]);

  // The AI care engine: deterministic recommendations across all pets — on the
  // family's day, like Care status beside it, not the device's.
  const recommendations = useMemo(
    () => pets.data.flatMap((p) => recommendedCare({ id: p.id, species: p.species }, records.data, familyToday)),
    [pets.data, records.data, familyToday],
  );

  async function removePet(id: string) {
    if (!confirm(t('petsModule.removeThisPetItsCareRecords'))) return;
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-85.
    const { data: updated, error } = await createClient().from('pets').update({ is_active: false }).eq('id', id).select('id');
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(updated)) return toastError(t('errors.thatChangeWasNotSaved'));
    // Neither table is in the realtime publication, so nothing but this screen
    // will ever tell it about its own writes: each confirmed write updates the list.
    pets.setData((rows) => rows.filter((row) => row.id !== id));
    setSelected(null);
    success(t('petsModule.petRemoved'));
  }

  function petSaved(pet: Pet) {
    pets.setData((rows) => [...rows.filter((row) => row.id !== pet.id), pet]);
    setAddPetOpen(false);
    success(t('petsModule.petAdded'));
  }

  function careSaved(record: CareRecord) {
    allRecords.setData((rows) => [record, ...rows.filter((row) => row.id !== record.id)]);
    setCareForPet(null);
    success(t('petsModule.careRecordAdded'));
  }

  function careDeleted(id: string) {
    allRecords.setData((rows) => rows.filter((row) => row.id !== id));
    success(t('petsModule.careRecordDeleted'));
  }

  const petById = (id: string) => pets.data.find((p) => p.id === id);

  const loading = pets.loading || allRecords.loading;
  const error = pets.error || allRecords.error;
  const refresh = () => { void pets.refresh(); void allRecords.refresh(); };

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={t('petsModule.couldNotLoadPetCare')} onRetry={refresh} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('pets.pets')}
        description={t('petsModule.profilesAndCompleteCareOperations')}
        action={<div className="flex items-center gap-2"><AiInsight kind="pets" iconOnly /><Button onClick={() => setAddPetOpen(true)}><Plus className="h-4 w-4" /> {t('pets.addPet')}</Button></div>}
      />

      {/* Care summary + AI recommendations */}
      {pets.data.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="rounded-2xl border border-border bg-surface/40 p-5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <CalendarClock className="h-4 w-4 text-brand-text" /> {t('pets.careStatus')}
            </div>
            <p className={cn('mt-2 text-2xl font-bold', summary.overdue > 0 ? 'text-rose-300' : summary.dueSoon > 0 ? 'text-amber-300' : 'text-emerald-300')}>
              {summary.text}
            </p>
            <p className="mt-1 text-xs text-muted">{pets.data.length} pet{pets.data.length === 1 ? '' : 's'} {t('pets.inYourHousehold')}</p>
          </div>

          <div className="rounded-2xl border border-brand/20 bg-brand/5 p-5 lg:col-span-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-brand-text">
              <Sparkles className="h-4 w-4" /> {t('pets.careNeeds')}
            </div>
            {recommendations.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{t('pets.everythingLooksOnTrackNewRecommendations')}</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {recommendations.slice(0, 5).map((r, i) => {
                  const pet = petById(r.petId);
                  const Icon = CARE_ICON[r.kind] ?? PawPrint;
                  return (
                    <li key={i} className={cn('flex items-center gap-3 rounded-xl border px-3 py-2', URGENCY_STYLE[r.urgency])}>
                      <Icon className="h-4 w-4 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-fg">{pet?.name}: {r.title}</p>
                        <p className="text-xs">{r.reason}</p>
                      </div>
                      {r.urgency === 'overdue' && <AlertTriangle className="h-4 w-4 shrink-0" />}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Pet grid */}
      {pets.data.length === 0 ? (
        <EmptyState icon={PawPrint} title={t('pets.noPetsYet')} description={t('petsModule.addYourFirstPetTo')} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {pets.data.map((pet) => {
            const meta = speciesMeta(pet.species);
            const age = petAgeLabel(pet.birthday, familyToday);
            const petRecords = records.data.filter((r) => r.pet_id === pet.id);
            const nextDue = upcomingCare(petRecords, familyToday)[0];
            return (
              <button
                key={pet.id}
                onClick={() => setSelected(pet)}
                className="flex items-center gap-4 rounded-2xl border border-border bg-surface/40 p-4 text-left transition hover:bg-elevated"
              >
                <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-brand/10 text-3xl">{meta.emoji}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{pet.name}</p>
                  <p className="truncate text-xs text-muted">
                    {meta.label}{pet.breed ? ` · ${pet.breed}` : ''}{age ? ` · ${age}` : ''}
                  </p>
                  {nextDue && (
                    <span className={cn('mt-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]', URGENCY_STYLE[nextDue.urgency])}>
                      {careKindMeta(nextDue.kind).emoji} {nextDue.urgency === 'overdue' ? 'Overdue' : `Due ${fmtDate(nextDue.nextDue)}`}
                    </span>
                  )}
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
              </button>
            );
          })}
        </div>
      )}

      {/* Upcoming care timeline */}
      {upcoming.length > 0 && (
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <CalendarClock className="h-4 w-4 text-brand-text" /> {t('pets.upcomingCare')}
          </div>
          <ul className="space-y-2">
            {upcoming.map((u) => {
              const pet = petById(u.petId);
              const Icon = CARE_ICON[u.kind] ?? PawPrint;
              return (
                <li key={u.id} className="flex items-center gap-3 rounded-xl border border-border px-3 py-2">
                  <Icon className="h-4 w-4 shrink-0 text-brand-text" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{pet?.name}: {u.title}</p>
                  </div>
                  <span className={cn('shrink-0 rounded-full border px-2 py-0.5 text-xs', URGENCY_STYLE[u.urgency])}>
                    {u.urgency === 'overdue' ? `${Math.abs(u.daysUntil)}d overdue` : fmtDate(u.nextDue)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {addPetOpen && (
        <PetForm familyId={familyId} userId={userId} onClose={() => setAddPetOpen(false)} onSaved={petSaved} />
      )}

      {selected && (
        <PetDetail
          pet={selected}
          records={records.data.filter((r) => r.pet_id === selected.id)}
          onClose={() => setSelected(null)}
          onAddCare={() => { setCareForPet(selected); setSelected(null); }}
          onRemove={() => removePet(selected.id)}
          onRecordDeleted={careDeleted}
        />
      )}

      {careForPet && (
        <CareForm
          familyId={familyId} userId={userId} pet={careForPet}
          onClose={() => setCareForPet(null)}
          onSaved={careSaved}
        />
      )}
    </div>
  );
}

function PetForm({ familyId, userId, onClose, onSaved }: { familyId: string; userId: string; onClose: () => void; onSaved: (pet: Pet) => void }) {
  const t = useTranslations();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') ?? '').trim();
    if (!name) return toastError(t('petsModule.nameIsRequired'));
    setLoading(true);
    const { data: saved, error } = await createClient().from('pets').insert({
      family_id: familyId,
      name,
      species: String(f.get('species') ?? 'dog') as Pet['species'],
      breed: String(f.get('breed') ?? '').trim() || null,
      birthday: String(f.get('birthday') ?? '') || null,
      weight_kg: f.get('weight_kg') ? Number(f.get('weight_kg')) : null,
      color: String(f.get('color') ?? '').trim() || null,
      microchip_id: String(f.get('microchip_id') ?? '').trim() || null,
      vet_name: String(f.get('vet_name') ?? '').trim() || null,
      vet_phone: String(f.get('vet_phone') ?? '').trim() || null,
      notes: String(f.get('notes') ?? '').trim() || null,
      created_by: userId,
    }).select('*');
    setLoading(false);
    if (error) return toastError(describeDbError(error));
    // The saved row is what goes on the screen; a write that answers with none was not saved.
    if (wroteNoRows(saved)) return toastError(t('errors.thatChangeWasNotSaved'));
    onSaved(saved[0]);
  }

  return (
    <Modal open title={t('pets.addAPet')} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('pets.name')} required>{(id) => <Input id={id} name="name" autoFocus placeholder={t('pets.buddy')} />}</Field>
          <Field label={t('pets.species')}>{(id) => <Select id={id} name="species" defaultValue="dog">{PET_SPECIES.map((s) => <option key={s.value} value={s.value}>{s.emoji} {s.label}</option>)}</Select>}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('pets.breed')}>{(id) => <Input id={id} name="breed" placeholder={t('pets.labrador')} />}</Field>
          <Field label={t('pets.birthday')}>{(id) => <Input id={id} name="birthday" type="date" />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('pets.weightKg')}>{(id) => <Input id={id} name="weight_kg" type="number" inputMode="decimal" step="0.1" min="0" placeholder="12.5" />}</Field>
          <Field label={t('pets.color')}>{(id) => <Input id={id} name="color" placeholder={t('pets.golden')} />}</Field>
        </div>
        <Field label={t('pets.microchipId')}>{(id) => <Input id={id} name="microchip_id" placeholder={t('pets.optional')} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('pets.vetName')}>{(id) => <Input id={id} name="vet_name" placeholder={t('pets.drSmith')} />}</Field>
          <Field label={t('pets.vetPhone')}>{(id) => <Input id={id} name="vet_phone" type="tel" placeholder="(555) 000-0000" />}</Field>
        </div>
        <Field label={t('pets.notes')}>{(id) => <Textarea id={id} name="notes" placeholder={t('pets.allergiesBehaviorDiet')} />}</Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{t('pets.cancel')}</Button>
          <Button type="submit" loading={loading}>{t('pets.addPet')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function CareForm({ familyId, userId, pet, onClose, onSaved }: { familyId: string; userId: string; pet: Pet; onClose: () => void; onSaved: (record: CareRecord) => void }) {
  const t = useTranslations();
  const { family } = useApp();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const title = String(f.get('title') ?? '').trim();
    if (!title) return toastError(t('petsModule.titleIsRequired'));
    setLoading(true);
    const { data: saved, error } = await createClient().from('pet_care_records').insert({
      family_id: familyId,
      pet_id: pet.id,
      kind: String(f.get('kind') ?? 'vet_visit') as CareRecord['kind'],
      title,
      record_date: String(f.get('record_date') ?? '') || todayInZone(family?.timezone ?? 'UTC'),
      next_due: String(f.get('next_due') ?? '') || null,
      dose: String(f.get('dose') ?? '').trim() || null,
      weight_kg: f.get('weight_kg') ? Number(f.get('weight_kg')) : null,
      notes: String(f.get('notes') ?? '').trim() || null,
      created_by: userId,
    }).select('*');
    setLoading(false);
    if (error) return toastError(describeDbError(error));
    // The saved row is what goes on the screen; a write that answers with none was not saved.
    if (wroteNoRows(saved)) return toastError(t('errors.thatChangeWasNotSaved'));
    onSaved(saved[0]);
  }

  return (
    <Modal open title={t('pets.addCareTitle', { name: pet.name })} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('pets.type')}>{(id) => <Select id={id} name="kind" defaultValue="vet_visit">{CARE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.emoji} {k.label}</option>)}</Select>}</Field>
          <Field label={t('pets.date')}>{(id) => <Input id={id} name="record_date" type="date" defaultValue={todayInZone(family?.timezone ?? 'UTC')} />}</Field>
        </div>
        <Field label={t('pets.title')} required>{(id) => <Input id={id} name="title" autoFocus placeholder={t('pets.rabiesBooster')} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('pets.nextDue')} hint={t('petsModule.powersCareReminders')}>{(id) => <Input id={id} name="next_due" type="date" />}</Field>
          <Field label={t('pets.doseAmount')}>{(id) => <Input id={id} name="dose" placeholder={t('pets.1Tablet')} />}</Field>
        </div>
        <Field label={t('pets.weightKg')} hint={t('petsModule.optionalForWeightCheckIns')}>{(id) => <Input id={id} name="weight_kg" type="number" inputMode="decimal" step="0.1" min="0" />}</Field>
        <Field label={t('pets.notes')}>{(id) => <Textarea id={id} name="notes" placeholder={t('pets.vetRemarksReactions')} />}</Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{t('pets.cancel')}</Button>
          <Button type="submit" loading={loading}>{t('pets.saveRecord')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function PetDetail({ pet, records, onClose, onAddCare, onRemove, onRecordDeleted }: {
  pet: Pet; records: CareRecord[]; onClose: () => void; onAddCare: () => void; onRemove: () => void;
  onRecordDeleted: (id: string) => void;
}) {
  const { fmtDate: fmt } = useFormat();
  const fmtDate = (d: string) => fmt(d.slice(0, 10), 'MMM d, yyyy');
  // Date-only helpers read local calendar fields: give them the FAMILY's day (TIME-003).
  const familyToday = useFamilyCalendarToday();
  const t = useTranslations();
  const askConfirm = useConfirm();
  const { error: toastError } = useToast();
  const meta = speciesMeta(pet.species);
  const age = petAgeLabel(pet.birthday, familyToday);
  const sorted = [...records].sort((a, b) => (a.record_date < b.record_date ? 1 : -1));
  // A booster logged again answers the old one's date: that one is history.
  const replaced = supersededCareIds(records);

  async function deleteRecord(id: string) {
    if (!(await askConfirm({ title: t('pets.deleteRecordQ'), body: t('confirm.cannotBeUndone') }))) return;
    const { data: removed, error } = await createClient().from('pet_care_records').delete().eq('id', id).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(removed)) toastError(t('errors.thatChangeWasNotSaved'));
    else onRecordDeleted(id);
  }

  return (
    <Modal open title={pet.name} onClose={onClose}>
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-brand/10 text-4xl">{meta.emoji}</span>
          <div className="min-w-0">
            <p className="text-sm text-muted">{meta.label}{pet.breed ? ` · ${pet.breed}` : ''}</p>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
              {age && <span>{age} old</span>}
              {pet.color && <span>{pet.color}</span>}
              {pet.weight_kg != null && <span>{pet.weight_kg} kg</span>}
              {pet.microchip_id && <span>{t('pets.chip')} {pet.microchip_id}</span>}
            </div>
          </div>
        </div>

        {(pet.vet_name || pet.vet_phone) && (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-surface/40 px-3 py-2 text-sm">
            <Stethoscope className="h-4 w-4 text-brand-text" />
            <span>{pet.vet_name || 'Veterinarian'}</span>
            {pet.vet_phone && <a href={`tel:${pet.vet_phone}`} className="ml-auto inline-flex items-center gap-1 text-brand-text"><Phone className="h-3.5 w-3.5" /> {pet.vet_phone}</a>}
          </div>
        )}

        {pet.notes && <p className="rounded-xl border border-border bg-surface/40 px-3 py-2 text-sm text-muted">{pet.notes}</p>}

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">{t('pets.careHistory')}</h3>
            <Button size="sm" variant="secondary" onClick={onAddCare}><Plus className="h-3.5 w-3.5" /> {t('pets.addCare')}</Button>
          </div>
          {sorted.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border py-6 text-center text-sm text-muted">{t('pets.noCareRecordsYet')}</p>
          ) : (
            <ul className="space-y-1.5">
              {sorted.map((r) => {
                const Icon = CARE_ICON[r.kind] ?? PawPrint;
                const u = replaced.has(r.id) ? 'ok' : careUrgency(r.next_due, familyToday);
                return (
                  <li key={r.id} className="group flex items-center gap-3 rounded-xl border border-border px-3 py-2">
                    <Icon className="h-4 w-4 shrink-0 text-brand-text" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{r.title}</p>
                      <p className="text-xs text-muted">
                        {fmtDate(r.record_date)}{r.dose ? ` · ${r.dose}` : ''}
                        {r.next_due && <span className={cn('ml-1', u === 'overdue' ? 'text-rose-300' : u === 'due_soon' ? 'text-amber-300' : '')}>{t('pets.next')} {fmtDate(r.next_due)}</span>}
                      </p>
                    </div>
                    <button onClick={() => deleteRecord(r.id)} aria-label={t('pets.deleteRecord')} className="shrink-0 p-1 text-muted opacity-100 sm:opacity-0 transition hover:text-rose-400 sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex justify-between border-t border-border pt-3">
          <Button variant="ghost" onClick={onRemove} className="text-rose-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /> {t('pets.removePet')}</Button>
          <Button variant="ghost" onClick={onClose}><X className="h-4 w-4" /> {t('pets.close')}</Button>
        </div>
      </div>
    </Modal>
  );
}
