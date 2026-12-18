'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Stethoscope, Smile, Plus, Pencil, Trash2, FileText, ClipboardList,
  Phone, ShieldCheck, Camera, ChevronRight, Lock,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { uploadFamilyDocument, getDocumentSignedUrl, removeFamilyDocument } from '@/lib/storage/documents';
import { FormUploads, type SaveOutcome } from '@/lib/storage/form-uploads';
import { writeWasRefused } from '@/lib/supabase/write-outcome';
import { isManager } from '@/lib/constants/roles';
import { readsEveryonesRecords, recordsInScope } from '@/lib/records/personal-scope';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton, ErrorState, EmptyState } from '@/components/ui/states';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { ProviderInfoSheet, CheckInSheet } from '@/components/medical/print-sheet';
import { cn } from '@/lib/utils/cn';
import type { Tables, RecordKind } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useConfirm } from '@/components/ui/confirm';
import { wroteNoRows } from '@/lib/supabase/errors';

type Provider = Tables<'health_providers'>;
type Policy = Tables<'insurance_policies'>;
type Profile = Tables<'medical_profiles'>;

// Every line that names the provider ("Add Doctor", "No dentists yet") is a
// whole sentence per kind in the catalogue, so each language builds its own
// grammar rather than splicing an English noun into English (audit C1-S9-126).
const ICON: Record<RecordKind, typeof Stethoscope> = { medical: Stethoscope, dental: Smile };

const WHOLE_FAMILY = '__family__';

const blankProvider = { id: '', member_id: '', name: '', specialty: '', practice_name: '', phone: '', fax: '', email: '', address: '', is_primary: false, notes: '' };
const blankPolicy = { id: '', member_id: '', insurer: '', plan_name: '', plan_type: '', policy_number: '', group_number: '', rx_bin: '', rx_pcn: '', rx_group: '', customer_service_phone: '', effective_date: '', is_primary: true, notes: '', front_image_path: '', back_image_path: '' };
const blankProfile = { member_id: '', blood_type: '', allergies: '', conditions: '', current_medications: '', primary_physician: '', preferred_pharmacy: '', pharmacy_phone: '', emergency_contact_name: '', emergency_contact_phone: '', emergency_contact_relation: '', immunizations: '', dental_notes: '', notes: '' };

/** The profile's own columns, every one a field of the form. */
const PROFILE_FIELDS = [
  'blood_type', 'allergies', 'conditions', 'current_medications', 'primary_physician', 'preferred_pharmacy',
  'pharmacy_phone', 'emergency_contact_name', 'emergency_contact_phone', 'emergency_contact_relation',
  'immunizations', 'dental_notes', 'notes',
] as const;

/** Renders a private Storage image via a short-lived signed URL. */
function CardImage({ path, label }: { path: string | null; label: string }) {
  const t = useTranslations();
  const [image, setImage] = useState<{ path: string | null; url: string | null; failed: boolean }>({ path: null, url: null, failed: false });
  // Signing can fail with a fulfilled { url: null, error } as well as a rejection.
  // Bind each result to its path so a replacement never displays the old card.
  useEffect(() => {
    let active = true;
    setImage({ path, url: null, failed: false });
    if (!path) return;
    const sb = createClient();
    getDocumentSignedUrl(sb, path, 600).then(
      ({ url, error }) => {
        const signedUrl = !error && typeof url === 'string' && url.trim() ? url : null;
        if (!signedUrl) console.error('[medical-records] card image could not be signed');
        if (active) setImage({ path, url: signedUrl, failed: !signedUrl });
      },
      () => {
        console.error('[medical-records] card image could not be signed');
        if (active) setImage({ path, url: null, failed: true });
      },
    );
    return () => { active = false; };
  }, [path]);
  if (!path) return null;
  const current = image.path === path ? image : null;
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      {current?.url
        // A short-lived signed URL for a private card photo: next/image would
        // re-host it through the optimizer, which is exactly what the signed
        // read exists to avoid. The suppression sits on the <img> it covers;
        // one line higher it silenced nothing.
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={current.url} alt={label} className="h-24 w-full object-cover" />
        : <div className="grid h-24 w-full place-items-center bg-surface/40 text-xs text-muted">{current?.failed ? t('installButton.unavailable') : label}</div>}
    </div>
  );
}

/**
 * The module while its four reads load: the header, then each section at the
 * size its empty state draws. A three-card list stood in for it, and the
 * sections arriving pushed the visit history below them off the screen:
 * CLS 0.24 on a 1280x800 screen, 0.40 on a phone (PERF-001).
 */
function RecordsSkeleton({ members, withAction }: { members: number; withAction: boolean }) {
  const t = useTranslations();
  const emptyState = (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-14">
      <Skeleton className="mb-4 h-14 w-14 rounded-2xl" />
      <Skeleton className="h-6 w-40" />
      <Skeleton className="mt-1 h-5 w-64 max-w-full" />
      {withAction && <Skeleton className="mt-5 h-10 w-36 rounded-xl" />}
    </div>
  );
  return (
    <div className="space-y-5" role="status" aria-label={t('states.loading')}>
      <div className="mb-5 space-y-2 sm:mb-6">
        <Skeleton className="h-7 w-48 sm:h-8 lg:h-9" />
        <Skeleton className="h-4 w-72 max-w-full sm:h-5" />
      </div>
      {['insurance', 'providers'].map((section) => (
        <section key={section} className="rounded-2xl border border-border bg-surface/40 p-5">
          <Skeleton className="mb-4 h-6 w-40" />
          {emptyState}
        </section>
      ))}
      <section className="rounded-2xl border border-border bg-surface/40 p-5">
        <Skeleton className="mb-4 h-6 w-40" />
        <div className="grid max-h-[36rem] grid-cols-1 gap-3 overflow-hidden sm:grid-cols-2">
          {Array.from({ length: members }, (_, i) => (
            <div key={i} className="rounded-xl border border-border p-4">
              <div className="mb-2 flex items-center gap-2.5">
                <Skeleton className="h-8 w-8 rounded-full" />
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-3 w-16" />
                </div>
              </div>
              <Skeleton className="h-3 w-full" />
              <Skeleton className="mt-1.5 h-3 w-5/6" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function MedicalRecordsModule({ kind }: { kind: RecordKind }) {
  const t = useTranslations();
  const askConfirm = useConfirm();
  const { familyId, userId, members, selfMember, role } = useApp();
  const { success, error: toastError } = useToast();
  const canEdit = isManager(role);
  const Icon = ICON[kind];
  const k = (name: string) => t(`medicalRecordsModule.${kind}.${name}`);

  // ── Data ──────────────────────────────────────────────────
  const { data: rawProviders, loading: pLoading, error: pError, refresh: refreshProviders, setData: setProviders } = useRealtimeQuery<Provider>({
    table: 'health_providers', familyId, deps: [familyId, kind],
    fetcher: (sb) => sb.from('health_providers').select('*').eq('family_id', familyId).eq('kind', kind).order('is_primary', { ascending: false }).order('name'),
  });
  const { data: rawPolicies, loading: polLoading, error: polError, refresh: refreshPolicies, setData: setPolicies } = useRealtimeQuery<Policy>({
    table: 'insurance_policies', familyId, deps: [familyId, kind],
    fetcher: (sb) => sb.from('insurance_policies').select('*').eq('family_id', familyId).eq('kind', kind).order('is_primary', { ascending: false }),
  });
  const { data: profiles, loading: profLoading, error: profError, refresh: refreshProfiles } = useRealtimeQuery<Profile>({
    table: 'medical_profiles', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('medical_profiles').select('*').eq('family_id', familyId),
  });
  const { data: medications, loading: medsLoading, error: medsError, refresh: refreshMeds } = useRealtimeQuery<Tables<'medications'>>({
    table: 'medications', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('medications').select('*').eq('family_id', familyId).eq('is_active', true),
  });

  // The held 0517: a policy is a parent's, an adult's or its member's to read;
  // a provider also a caregiver's. The page asks for exactly that.
  const policies = useMemo(() => recordsInScope(rawPolicies, role, selfMember?.id), [rawPolicies, role, selfMember]);
  const providers = useMemo(() => recordsInScope(rawProviders, role, selfMember?.id, 'medical'), [rawProviders, role, selfMember]);
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const profileByMember = useMemo(() => new Map(profiles.map((p) => [p.member_id, p])), [profiles]);
  const loading = pLoading || polLoading || profLoading || medsLoading;
  const error = pError || polError || profError || medsError;
  const refresh = () => { void refreshProviders(); void refreshPolicies(); void refreshProfiles(); void refreshMeds(); };

  // Providers grouped: whole-family first, then per member.
  const providerGroups = useMemo(() => {
    const groups: { key: string; label: string; color: string | null; member: Tables<'family_members'> | null; items: Provider[] }[] = [];
    const family = providers.filter((p) => !p.member_id);
    if (family.length) groups.push({ key: WHOLE_FAMILY, label: t('medicalRecordsModule.wholeFamily'), color: null, member: null, items: family });
    for (const m of members) {
      const items = providers.filter((p) => p.member_id === m.id);
      if (items.length) groups.push({ key: m.id, label: m.display_name, color: m.color, member: m, items });
    }
    return groups;
  }, [providers, members, t]);

  // ── Modal state ───────────────────────────────────────────
  const [providerForm, setProviderForm] = useState<typeof blankProvider | null>(null);
  const [policyForm, setPolicyForm] = useState<typeof blankPolicy | null>(null);
  const [profileForm, setProfileForm] = useState<typeof blankProfile | null>(null);
  // The profile as it was when the form opened. Only what the person changed
  // from it is written (see saveProfile).
  const [profileBaseline, setProfileBaseline] = useState<typeof blankProfile | null>(null);
  const [saving, setSaving] = useState(false);
  // What the open insurance form put in the bucket, one session per side. A
  // card photo uploads the moment it is picked, so until a save points the
  // row at it — or after a save points the row somewhere else — the object
  // belongs to nothing; lib/storage/form-uploads.ts decides when it may go.
  const policyUploads = useRef<{ front: FormUploads; back: FormUploads } | null>(null);
  const [uploading, setUploading] = useState<'front' | 'back' | null>(null);

  // Print sheets
  const [infoSheet, setInfoSheet] = useState<{ member: Tables<'family_members'> | null; items: Provider[] } | null>(null);
  const [checkInPicker, setCheckInPicker] = useState(false);
  const [checkInMemberId, setCheckInMemberId] = useState<string | null>(null);

  const checkInMember = checkInMemberId ? memberById.get(checkInMemberId) ?? null : null;

  // ── CRUD ──────────────────────────────────────────────────
  // health_providers, insurance_policies and medical_profiles are not in the
  // realtime publication (lib/realtime/published-tables.ts), so no channel ever
  // re-reads them: each confirmed write below re-reads its own list, or drops
  // the deleted row from the screen, or the page shows the old state until a
  // reload.
  async function saveProvider() {
    if (!providerForm?.name) return;
    setSaving(true);
    const sb = createClient();
    const fields = {
      member_id: providerForm.member_id || null,
      name: providerForm.name,
      specialty: providerForm.specialty || null,
      practice_name: providerForm.practice_name || null,
      phone: providerForm.phone || null,
      fax: providerForm.fax || null,
      email: providerForm.email || null,
      address: providerForm.address || null,
      is_primary: providerForm.is_primary,
      notes: providerForm.notes || null,
    };
    // A refused write is not an error: a manager-only RLS policy FILTERS the
    // update/delete, so it matches nothing and succeeds. `.select('id')` asks
    // for the rows back, which is the only way to tell.
    const { data: rows, error: err } = providerForm.id
      ? await sb.from('health_providers').update(fields).eq('id', providerForm.id).eq('family_id', familyId).select('id')
      : await sb.from('health_providers').insert({ ...fields, family_id: familyId, kind, created_by: userId }).select('id');
    setSaving(false);
    if (err) { toastError(k('couldNotSave')); return; }
    if (wroteNoRows(rows)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    void refreshProviders();
    success(k('saved'));
    setProviderForm(null);
  }

  async function deleteProvider(p: Provider) {
    // One tap on a trash icon used to be the whole interaction. The same
    // surface asks before deleting a medication; a doctor's number is the kind
    // of thing a family looks up at a walk-in clinic, and there is no undo.
    if (!(await askConfirm({ title: t('medicalRecords.deleteProviderQ'), body: t('confirm.cannotBeUndone') }))) return;
    const sb = createClient();
    const { data: rows, error: err } = await sb.from('health_providers').delete().eq('id', p.id).eq('family_id', familyId).select('id');
    if (err) { toastError(t('medicalRecordsModule.couldNotDelete')); return; }
    if (wroteNoRows(rows)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    setProviders((list) => list.filter((row) => row.id !== p.id));
    success(t('medicalRecordsModule.deleted'));
  }

  /**
   * Remove card photos nothing points at. Logged, not shown: they hold a member
   * ID, group number and Rx BIN, every member can list the folder, and nothing
   * in the product can reach them again.
   */
  async function releaseCardPhotos(paths: string[]) {
    const sb = createClient();
    for (const path of paths) {
      const removal = await removeFamilyDocument(sb, path);
      if (removal.error) console.error('[medical-records] an insurance card photo nothing points at could not be removed', removal.error);
    }
  }

  function openPolicy(p: Policy | null) {
    policyUploads.current = {
      front: new FormUploads(p?.front_image_path ?? null, releaseCardPhotos),
      back: new FormUploads(p?.back_image_path ?? null, releaseCardPhotos),
    };
    setPolicyForm(p
      ? { id: p.id, member_id: p.member_id ?? '', insurer: p.insurer, plan_name: p.plan_name ?? '', plan_type: p.plan_type ?? '', policy_number: p.policy_number ?? '', group_number: p.group_number ?? '', rx_bin: p.rx_bin ?? '', rx_pcn: p.rx_pcn ?? '', rx_group: p.rx_group ?? '', customer_service_phone: p.customer_service_phone ?? '', effective_date: p.effective_date ?? '', is_primary: p.is_primary, notes: p.notes ?? '', front_image_path: p.front_image_path ?? '', back_image_path: p.back_image_path ?? '' }
      : { ...blankPolicy });
  }

  /** Closed without saving: what this form uploaded goes, unless a save in flight may still point at it. */
  function closePolicy() {
    const uploads = policyUploads.current;
    policyUploads.current = null;
    if (uploads) { void uploads.front.dismiss(); void uploads.back.dismiss(); }
    setPolicyForm(null);
  }

  async function uploadCard(side: 'front' | 'back', file: File) {
    const session = policyUploads.current;
    if (!policyForm || !session) return;
    setUploading(side);
    const sb = createClient();
    const { path, error: err } = await uploadFamilyDocument(sb, { familyId, folder: 'insurance', file });
    setUploading(null);
    if (err || !path) { toastError(err ?? t('medicalRecordsModule.uploadFailed')); return; }
    // False when the form closed while this was uploading: nothing will save it, so it is already gone.
    if (!session[side].landed(path)) return;
    setPolicyForm((f) => (f ? { ...f, [side === 'front' ? 'front_image_path' : 'back_image_path']: path } : f));
    success(side === 'front' ? t('medicalRecordsModule.frontUploaded') : t('medicalRecordsModule.backUploaded'));
  }

  async function savePolicy() {
    if (!policyForm?.insurer) return;
    setSaving(true);
    const sb = createClient();
    const fields = {
      member_id: policyForm.member_id || null,
      insurer: policyForm.insurer,
      plan_name: policyForm.plan_name || null,
      plan_type: policyForm.plan_type || null,
      policy_number: policyForm.policy_number || null,
      group_number: policyForm.group_number || null,
      rx_bin: policyForm.rx_bin || null,
      rx_pcn: policyForm.rx_pcn || null,
      rx_group: policyForm.rx_group || null,
      customer_service_phone: policyForm.customer_service_phone || null,
      effective_date: policyForm.effective_date || null,
      is_primary: policyForm.is_primary,
      front_image_path: policyForm.front_image_path || null,
      back_image_path: policyForm.back_image_path || null,
      notes: policyForm.notes || null,
    };
    // Each side's photo is only released once the row is confirmed to point
    // somewhere else: the one an edit replaced, and every other upload of this
    // form. A refused save keeps its photos while the form is open; a save
    // whose reply was lost may have committed, so its photos stay.
    const uploads = policyUploads.current;
    const sent = uploads ? [uploads.front.send(fields.front_image_path), uploads.back.send(fields.back_image_path)] : [];
    const settle = (outcome: SaveOutcome) => Promise.all(sent.map((done) => done(outcome)));
    const { data: rows, error: err } = policyForm.id
      ? await sb.from('insurance_policies').update(fields).eq('id', policyForm.id).eq('family_id', familyId).select('id')
      : await sb.from('insurance_policies').insert({ ...fields, family_id: familyId, kind, created_by: userId }).select('id');
    setSaving(false);
    if (err) { void settle(writeWasRefused(err) ? 'refused' : 'unanswered'); toastError(t('medicalRecordsModule.couldNotSaveInsurance')); return; }
    if (wroteNoRows(rows)) { void settle('refused'); toastError(t('errors.thatChangeWasNotSaved')); return; }
    void refreshPolicies();
    await settle('saved');
    success(t('medicalRecordsModule.insuranceSaved'));
    // Close this form only if it is still the one on screen.
    if (policyUploads.current === uploads) { policyUploads.current = null; setPolicyForm(null); }
  }

  async function deletePolicy(p: Policy) {
    if (!(await askConfirm({ title: t('medicalRecords.deletePolicyQ'), body: t('medicalRecords.deletePolicyBody') }))) return;
    const sb = createClient();
    const { data: rows, error: err } = await sb.from('insurance_policies').delete().eq('id', p.id).eq('family_id', familyId).select('id');
    if (err) { toastError(t('medicalRecordsModule.couldNotDelete')); return; }
    if (wroteNoRows(rows)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    // The row is confirmed gone, whatever becomes of its photos below.
    setPolicies((list) => list.filter((row) => row.id !== p.id));
    // "The card photos go with it", as the confirmation promises — after the
    // row, which is confirmed gone. No documents row points at these objects,
    // so nothing restricts them (0303): left behind, every member could still
    // list and open a member ID, group number and Rx BIN nobody can see.
    let kept = false;
    for (const path of [p.front_image_path, p.back_image_path]) {
      if (!path) continue;
      const removal = await removeFamilyDocument(sb, path);
      if (removal.error) { kept = true; console.error('[medical-records] a deleted policy\'s card photo survived', { policyId: p.id }, removal.error); }
    }
    if (kept) { toastError(t('medicalRecordsModule.deletedButCardPhotosKept')); return; }
    success(t('medicalRecordsModule.deleted'));
  }

  async function saveProfile() {
    if (!profileForm?.member_id) return;
    setSaving(true);
    const sb = createClient();
    // ONLY WHAT THIS PERSON CHANGED. The form is a snapshot taken when it
    // opened, and realtime never refreshes an open form, so writing every
    // column back put that snapshot over anything saved meanwhile: a parent
    // updating the pharmacy on a laptop erased the peanut allergy the other
    // parent had just added, and both were told "Profile saved". The upsert's
    // ON CONFLICT DO UPDATE sets only the columns it is given, so a column
    // nobody touched here keeps whatever is stored.
    const baseline = profileBaseline ?? { ...blankProfile, member_id: profileForm.member_id };
    const changed: Partial<Record<(typeof PROFILE_FIELDS)[number], string | null>> = {};
    for (const field of PROFILE_FIELDS) {
      if (profileForm[field] !== baseline[field]) changed[field] = profileForm[field] || null;
    }
    const payload = {
      family_id: familyId,
      member_id: profileForm.member_id,
      ...changed,
      updated_by: userId,
    };
    // The fifth manager-gated write in this module, and the one the other four
    // fixes did not reach. An upsert that RLS filters is the UPDATE half
    // matching nothing, so without a row count this said "Profile saved" over
    // allergies and emergency contacts that never changed.
    const { data: rows, error: err } = await sb.from('medical_profiles')
      .upsert(payload, { onConflict: 'member_id' }).select('id');
    setSaving(false);
    if (err) { toastError(t('medicalRecordsModule.couldNotSaveProfile')); return; }
    if (wroteNoRows(rows)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    void refreshProfiles();
    success(t('medicalRecordsModule.profileSaved'));
    setProfileForm(null);
    setProfileBaseline(null);
  }

  function openProfile(memberId: string) {
    const existing = profileByMember.get(memberId);
    const snapshot = existing
      ? {
          member_id: memberId,
          blood_type: existing.blood_type ?? '', allergies: existing.allergies ?? '', conditions: existing.conditions ?? '',
          current_medications: existing.current_medications ?? '', primary_physician: existing.primary_physician ?? '',
          preferred_pharmacy: existing.preferred_pharmacy ?? '', pharmacy_phone: existing.pharmacy_phone ?? '',
          emergency_contact_name: existing.emergency_contact_name ?? '', emergency_contact_phone: existing.emergency_contact_phone ?? '',
          emergency_contact_relation: existing.emergency_contact_relation ?? '', immunizations: existing.immunizations ?? '',
          dental_notes: existing.dental_notes ?? '', notes: existing.notes ?? '',
        }
      : { ...blankProfile, member_id: memberId };
    setProfileForm(snapshot);
    setProfileBaseline(snapshot);
  }

  if (error) return <ErrorState message={error} onRetry={refresh} />;
  if (loading) return <RecordsSkeleton members={members.length} withAction={canEdit} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title={k('title')}
        description={k('description')}
        action={
          <div className="flex items-center gap-2">
            <AiInsight kind="medical" iconOnly />
            {canEdit ? (
              <>
                <Button onClick={() => setCheckInPicker(true)} className="btn-cta"><ClipboardList className="h-4 w-4" /> {t('medicalRecords.atTheDoctor')}</Button>
                <Button onClick={() => setProviderForm({ ...blankProvider })} variant="secondary"><Plus className="h-4 w-4" /> {k('add')}</Button>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted"><Lock className="h-3.5 w-3.5" /> {t('medicalRecords.viewOnly')}</span>
            )}
          </div>
        }
      />

      {/* ── Insurance ─────────────────────────────────────── */}
      <section className="rounded-2xl border border-border bg-surface/40 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4 text-brand-text" /> {t('medicalRecords.insuranceCards')}</h2>
          {canEdit && <button onClick={() => openPolicy(null)} className="text-xs font-semibold text-brand-text">{t('medicalRecords.addInsurance')}</button>}
        </div>
        {!readsEveryonesRecords(role) && <p className="mb-3 text-xs text-muted">{t('medicalRecordsModule.onlyYourOwnInsurance')}</p>}
        {policies.length === 0 ? (
          <EmptyState icon={ShieldCheck} title={t('medicalRecords.noInsuranceOnFile')} description={canEdit ? k('noInsuranceBody') : t('medicalRecordsModule.noInsuranceYet')} action={canEdit ? <Button onClick={() => openPolicy(null)} className="btn-cta"><Plus className="h-4 w-4" /> {t('medicalRecords.addInsurance')}</Button> : undefined} />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {policies.map((p) => {
              const m = p.member_id ? memberById.get(p.member_id) : null;
              return (
                <div key={p.id} className="rounded-xl border border-border p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-bold">{p.insurer}</p>
                      <p className="text-xs text-muted">{[p.plan_name, p.plan_type].filter(Boolean).join(' · ') || 'Plan'}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {p.is_primary && <span className="rounded-full bg-emerald-600/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">PRIMARY</span>}
                      {canEdit && (
                        <>
                          <button aria-label={t('a11y.edit')} onClick={() => openPolicy(p)} className="text-muted hover:text-fg"><Pencil className="h-3.5 w-3.5" /></button>
                          <button aria-label={t('a11y.delete')} onClick={() => deletePolicy(p)} className="text-muted hover:text-danger"><Trash2 className="h-3.5 w-3.5" /></button>
                        </>
                      )}
                    </div>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                    {p.policy_number && <div><dt className="text-muted">{t('medicalRecords.memberId')}</dt><dd className="font-semibold">{p.policy_number}</dd></div>}
                    {p.group_number && <div><dt className="text-muted">{t('medicalRecords.group')}</dt><dd className="font-semibold">{p.group_number}</dd></div>}
                    {m && <div><dt className="text-muted">{t('medicalRecords.covers')}</dt><dd className="font-semibold">{m.display_name}</dd></div>}
                    {p.customer_service_phone && <div><dt className="text-muted">{t('medicalRecords.phone')}</dt><dd className="font-semibold">{p.customer_service_phone}</dd></div>}
                  </dl>
                  {(p.front_image_path || p.back_image_path) && (
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <CardImage path={p.front_image_path} label={t('medicalRecords.front')} />
                      <CardImage path={p.back_image_path} label={t('medicalRecords.back')} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Providers ─────────────────────────────────────── */}
      <section className="rounded-2xl border border-border bg-surface/40 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-semibold"><Icon className="h-4 w-4 text-brand-text" /> {k('providers')}</h2>
          {canEdit && <button onClick={() => setProviderForm({ ...blankProvider })} className="text-xs font-semibold text-brand-text">{k('add')}</button>}
        </div>
        {!readsEveryonesRecords(role, 'medical') && <p className="mb-3 text-xs text-muted">{t('medicalRecordsModule.onlyYourOwnProviders')}</p>}
        {providerGroups.length === 0 ? (
          <EmptyState icon={Icon} title={k('noneYet')} description={canEdit ? k('noneYetBody') : t('medicalRecordsModule.noProvidersYet')} action={canEdit ? <Button onClick={() => setProviderForm({ ...blankProvider })} className="btn-cta"><Plus className="h-4 w-4" /> {k('add')}</Button> : undefined} />
        ) : (
          <div className="space-y-4">
            {providerGroups.map((g) => (
              <div key={g.key} className="rounded-xl border border-border p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    {g.member ? <Avatar name={g.label} color={g.color} size={28} /> : <div className="grid h-7 w-7 place-items-center rounded-full bg-brand/15 text-brand-text"><Stethoscope className="h-4 w-4" /></div>}
                    <span className="text-sm font-semibold">{g.label}</span>
                  </div>
                  <button onClick={() => setInfoSheet({ member: g.member, items: g.items })} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-muted hover:text-fg">
                    <FileText className="h-3.5 w-3.5" /> {t('medicalRecords.infoFile')}
                  </button>
                </div>
                <div className="space-y-2">
                  {g.items.map((p) => (
                    <div key={p.id} className="flex items-center gap-3 rounded-lg bg-surface/40 p-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{p.name}{p.is_primary && <span className="ml-2 text-[10px] font-bold text-emerald-300">PRIMARY</span>}</p>
                        <p className="truncate text-xs text-muted">{[p.specialty, p.practice_name].filter(Boolean).join(' · ') || k('provider')}</p>
                      </div>
                      {p.phone && <a href={`tel:${p.phone}`} className="inline-flex items-center gap-1 text-xs text-brand-text"><Phone className="h-3 w-3" />{p.phone}</a>}
                      {canEdit && (
                        <div className="flex items-center gap-1.5">
                          <button aria-label={t('a11y.edit')} onClick={() => setProviderForm({ id: p.id, member_id: p.member_id ?? '', name: p.name, specialty: p.specialty ?? '', practice_name: p.practice_name ?? '', phone: p.phone ?? '', fax: p.fax ?? '', email: p.email ?? '', address: p.address ?? '', is_primary: p.is_primary, notes: p.notes ?? '' })} className="text-muted hover:text-fg"><Pencil className="h-3.5 w-3.5" /></button>
                          <button aria-label={t('a11y.delete')} onClick={() => deleteProvider(p)} className="text-muted hover:text-danger"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ── Medical Profiles ──────────────────────────────── */}
      <section className="rounded-2xl border border-border bg-surface/40 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-semibold"><ClipboardList className="h-4 w-4 text-brand-text" /> {t('medicalRecords.healthProfiles')}</h2>
        </div>
        {/* 0438: a parent or adult reads every profile, anyone else their own. */}
        {!canEdit && <p className="mb-3 text-xs text-muted">{t('medicalRecordsModule.onlyYourOwnProfile')}</p>}
        <div className="grid max-h-[36rem] gap-3 overflow-y-auto sm:grid-cols-2">
          {members.map((m) => {
            const prof = profileByMember.get(m.id);
            return (
              <div key={m.id} className="rounded-xl border border-border p-4">
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <Avatar name={m.display_name} color={m.color} size={32} />
                    <div>
                      <p className="text-sm font-semibold">{m.display_name}</p>
                      <p className="text-xs text-muted">{m.role}</p>
                    </div>
                  </div>
                  {canEdit && <button aria-label={t('a11y.edit')} onClick={() => openProfile(m.id)} className="text-muted hover:text-fg"><Pencil className="h-4 w-4" /></button>}
                </div>
                {prof ? (
                  <dl className="space-y-1 text-xs">
                    {prof.blood_type && <div className="flex gap-2"><dt className="w-24 shrink-0 text-muted">{t('medicalRecords.bloodType')}</dt><dd className="font-medium">{prof.blood_type}</dd></div>}
                    <div className="flex gap-2"><dt className="w-24 shrink-0 text-muted">{t('medicalRecords.allergies')}</dt><dd className="font-medium">{prof.allergies || 'None reported'}</dd></div>
                    <div className="flex gap-2"><dt className="w-24 shrink-0 text-muted">{t('medicalRecords.conditions')}</dt><dd className="font-medium">{prof.conditions || 'None reported'}</dd></div>
                    {kind === 'dental' && prof.dental_notes && <div className="flex gap-2"><dt className="w-24 shrink-0 text-muted">{t('medicalRecords.dental')}</dt><dd className="font-medium">{prof.dental_notes}</dd></div>}
                  </dl>
                ) : (
                  // No row is "none on file" only for a reader who could see one.
                  // Anyone else's profile is withheld from a non-manager, so
                  // reading its absence as "no allergies recorded" would be false.
                  <p className="text-xs text-muted">{canEdit ? 'No profile yet — click the pencil to add allergies, conditions, and emergency contacts.' : m.id === selfMember?.id ? 'No profile on file.' : t('medicalRecordsModule.profileKeptForManagers')}</p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ── Provider modal ────────────────────────────────── */}
      <Modal open={!!providerForm} title={providerForm?.id ? k('edit') : k('add')} onClose={() => setProviderForm(null)}>
        {providerForm && (
          <div className="space-y-3">
            <Field label={t('medicalRecords.belongsTo')}>{(id) => <Select id={id} value={providerForm.member_id} onChange={(e) => setProviderForm({ ...providerForm, member_id: e.target.value })}><option value="">{t('medicalRecords.wholeFamily')}</option>{members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select>}</Field>
            <Field label={t('medicalRecords.name')}>{(id) => <Input id={id} value={providerForm.name} onChange={(e) => setProviderForm({ ...providerForm, name: e.target.value })} placeholder={kind === 'dental' ? 'e.g. Dr. Mark Williams' : 'e.g. Dr. Sarah Patel'} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('medicalRecords.specialty')}>{(id) => <Input id={id} value={providerForm.specialty} onChange={(e) => setProviderForm({ ...providerForm, specialty: e.target.value })} placeholder={kind === 'dental' ? 'Orthodontist' : 'Pediatrician'} />}</Field>
              <Field label={t('medicalRecords.practice')}>{(id) => <Input id={id} value={providerForm.practice_name} onChange={(e) => setProviderForm({ ...providerForm, practice_name: e.target.value })} placeholder={t('medicalRecords.clinicName')} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('medicalRecords.phone')}>{(id) => <Input id={id} value={providerForm.phone} onChange={(e) => setProviderForm({ ...providerForm, phone: e.target.value })} placeholder="(555) 123-4567" />}</Field>
              <Field label="Fax">{(id) => <Input id={id} value={providerForm.fax} onChange={(e) => setProviderForm({ ...providerForm, fax: e.target.value })} placeholder="(555) 123-4568" />}</Field>
            </div>
            <Field label={t('medicalRecords.email')}>{(id) => <Input id={id} value={providerForm.email} onChange={(e) => setProviderForm({ ...providerForm, email: e.target.value })} placeholder="office@clinic.com" />}</Field>
            <Field label={t('medicalRecords.address')}>{(id) => <Input id={id} value={providerForm.address} onChange={(e) => setProviderForm({ ...providerForm, address: e.target.value })} placeholder={t('medicalRecords.123MainStSuite200')} />}</Field>
            <Field label={t('medicalRecords.notes')}>{(id) => <Textarea id={id} value={providerForm.notes} onChange={(e) => setProviderForm({ ...providerForm, notes: e.target.value })} rows={2} placeholder={t('medicalRecords.hoursParkingPortalLoginEtc')} />}</Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={providerForm.is_primary} onChange={(e) => setProviderForm({ ...providerForm, is_primary: e.target.checked })} /> {k('primary')}</label>
            <Button onClick={saveProvider} disabled={saving || !providerForm.name} loading={saving} className="w-full">{providerForm.id ? t('medicalRecordsModule.saveChanges') : k('add')}</Button>
          </div>
        )}
      </Modal>

      {/* ── Insurance modal ───────────────────────────────── */}
      <Modal open={!!policyForm} title={policyForm?.id ? t('medicalRecords.editInsurance') : t('medicalRecords.addInsuranceTitle')} onClose={closePolicy} className="sm:max-w-lg">
        {policyForm && (
          <div className="space-y-3">
            <Field label={t('medicalRecords.covers')}>{(id) => <Select id={id} value={policyForm.member_id} onChange={(e) => setPolicyForm({ ...policyForm, member_id: e.target.value })}><option value="">{t('medicalRecords.wholeFamily')}</option>{members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select>}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('medicalRecords.insurer')}>{(id) => <Input id={id} value={policyForm.insurer} onChange={(e) => setPolicyForm({ ...policyForm, insurer: e.target.value })} placeholder={kind === 'dental' ? 'Delta Dental' : 'Blue Cross Blue Shield'} />}</Field>
              <Field label={t('medicalRecords.planName')}>{(id) => <Input id={id} value={policyForm.plan_name} onChange={(e) => setPolicyForm({ ...policyForm, plan_name: e.target.value })} placeholder={t('medicalRecords.ppoFamily')} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('medicalRecords.memberPolicy')}>{(id) => <Input id={id} value={policyForm.policy_number} onChange={(e) => setPolicyForm({ ...policyForm, policy_number: e.target.value })} placeholder="XYZ123456789" />}</Field>
              <Field label={t('medicalRecords.group')}>{(id) => <Input id={id} value={policyForm.group_number} onChange={(e) => setPolicyForm({ ...policyForm, group_number: e.target.value })} placeholder="GRP-0042" />}</Field>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Field label={t('medicalRecords.rxBin')}>{(id) => <Input id={id} value={policyForm.rx_bin} onChange={(e) => setPolicyForm({ ...policyForm, rx_bin: e.target.value })} />}</Field>
              <Field label={t('medicalRecords.rxPcn')}>{(id) => <Input id={id} value={policyForm.rx_pcn} onChange={(e) => setPolicyForm({ ...policyForm, rx_pcn: e.target.value })} />}</Field>
              <Field label={t('medicalRecords.rxGroup')}>{(id) => <Input id={id} value={policyForm.rx_group} onChange={(e) => setPolicyForm({ ...policyForm, rx_group: e.target.value })} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('medicalRecords.memberServicesPhone')}>{(id) => <Input id={id} value={policyForm.customer_service_phone} onChange={(e) => setPolicyForm({ ...policyForm, customer_service_phone: e.target.value })} placeholder="(800) 555-1000" />}</Field>
              <Field label={t('medicalRecords.effectiveDate')}>{(id) => <Input id={id} type="date" value={policyForm.effective_date} onChange={(e) => setPolicyForm({ ...policyForm, effective_date: e.target.value })} />}</Field>
            </div>
            {/* Card photos */}
            <div className="grid grid-cols-2 gap-3">
              {(['front', 'back'] as const).map((side) => (
                <div key={side}>
                  <p className="mb-1.5 text-xs font-medium text-muted">{side === 'front' ? t('medicalRecords.frontOfCard') : t('medicalRecords.backOfCard')}</p>
                  <CardImage path={side === 'front' ? policyForm.front_image_path : policyForm.back_image_path} label={side === 'front' ? t('medicalRecords.frontOfCard') : t('medicalRecords.backOfCard')} />
                  <label className="mt-2 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border py-2 text-xs font-semibold text-muted hover:text-fg">
                    <Camera className="h-4 w-4" /> {uploading === side ? t('medicalRecords.uploading') : t('medicalRecords.takePhotoOrUpload')}
                    <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadCard(side, f); e.target.value = ''; }} />
                  </label>
                </div>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={policyForm.is_primary} onChange={(e) => setPolicyForm({ ...policyForm, is_primary: e.target.checked })} /> {t('medicalRecords.primaryPlan')}</label>
            <Button onClick={savePolicy} disabled={saving || !policyForm.insurer} loading={saving} className="w-full">{policyForm.id ? t('medicalRecordsModule.saveChanges') : t('medicalRecordsModule.addInsurance')}</Button>
          </div>
        )}
      </Modal>

      {/* ── Profile modal ─────────────────────────────────── */}
      <Modal open={!!profileForm} title={t('medicalRecords.healthProfile')} description={profileForm ? memberById.get(profileForm.member_id)?.display_name : undefined} onClose={() => setProfileForm(null)} className="sm:max-w-lg">
        {profileForm && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('medicalRecords.bloodType')}>{(id) => <Input id={id} value={profileForm.blood_type} onChange={(e) => setProfileForm({ ...profileForm, blood_type: e.target.value })} placeholder="O+" />}</Field>
              <Field label={t('medicalRecords.primaryPhysician')}>{(id) => <Input id={id} value={profileForm.primary_physician} onChange={(e) => setProfileForm({ ...profileForm, primary_physician: e.target.value })} placeholder={t('medicalRecords.drPatel')} />}</Field>
            </div>
            <Field label={t('medicalRecords.allergies')}>{(id) => <Textarea id={id} value={profileForm.allergies} onChange={(e) => setProfileForm({ ...profileForm, allergies: e.target.value })} rows={2} placeholder={t('medicalRecords.penicillinPeanuts')} />}</Field>
            <Field label={t('medicalRecords.conditions')}>{(id) => <Textarea id={id} value={profileForm.conditions} onChange={(e) => setProfileForm({ ...profileForm, conditions: e.target.value })} rows={2} placeholder={t('medicalRecords.asthmaAdhd')} />}</Field>
            <Field label={t('medicalRecords.currentMedications')}>{(id) => <Textarea id={id} value={profileForm.current_medications} onChange={(e) => setProfileForm({ ...profileForm, current_medications: e.target.value })} rows={2} placeholder={t('medicalRecords.albuterolInhalerAsNeeded')} />}</Field>
            <Field label={t('medicalRecords.immunizations')}>{(id) => <Input id={id} value={profileForm.immunizations} onChange={(e) => setProfileForm({ ...profileForm, immunizations: e.target.value })} placeholder={t('medicalRecords.upToDateFlu2025')} />}</Field>
            {kind === 'dental' && <Field label={t('medicalRecords.dentalNotes')}>{(id) => <Textarea id={id} value={profileForm.dental_notes} onChange={(e) => setProfileForm({ ...profileForm, dental_notes: e.target.value })} rows={2} placeholder={t('medicalRecords.bracesSensitivityLastCleaning')} />}</Field>}
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('medicalRecords.preferredPharmacy')}>{(id) => <Input id={id} value={profileForm.preferred_pharmacy} onChange={(e) => setProfileForm({ ...profileForm, preferred_pharmacy: e.target.value })} placeholder={t('medicalRecords.walgreensOakSt')} />}</Field>
              <Field label={t('medicalRecords.pharmacyPhone')}>{(id) => <Input id={id} value={profileForm.pharmacy_phone} onChange={(e) => setProfileForm({ ...profileForm, pharmacy_phone: e.target.value })} placeholder="(555) 222-3333" />}</Field>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Field label={t('medicalRecords.emergencyContact')}>{(id) => <Input id={id} value={profileForm.emergency_contact_name} onChange={(e) => setProfileForm({ ...profileForm, emergency_contact_name: e.target.value })} placeholder={t('medicalRecords.name')} />}</Field>
              <Field label={t('medicalRecords.relationship')}>{(id) => <Input id={id} value={profileForm.emergency_contact_relation} onChange={(e) => setProfileForm({ ...profileForm, emergency_contact_relation: e.target.value })} placeholder={t('medicalRecords.grandmother')} />}</Field>
              <Field label={t('medicalRecords.theirPhone')}>{(id) => <Input id={id} value={profileForm.emergency_contact_phone} onChange={(e) => setProfileForm({ ...profileForm, emergency_contact_phone: e.target.value })} placeholder="(555) 876-5432" />}</Field>
            </div>
            <Field label={t('medicalRecords.otherNotes')}>{(id) => <Textarea id={id} value={profileForm.notes} onChange={(e) => setProfileForm({ ...profileForm, notes: e.target.value })} rows={2} />}</Field>
            <Button onClick={saveProfile} disabled={saving} loading={saving} className="w-full">{t('medicalRecords.saveProfile')}</Button>
          </div>
        )}
      </Modal>

      {/* ── Check-in member picker ────────────────────────── */}
      <Modal open={checkInPicker} title={t('medicalRecords.atTheDoctorCheckIn')} description={t('medicalRecordsModule.whoIsThisVisitFor')} onClose={() => setCheckInPicker(false)}>
        <div className="space-y-2">
          {selfMember && (
            <button onClick={() => { setCheckInMemberId(selfMember.id); setCheckInPicker(false); }} className="flex w-full items-center gap-3 rounded-xl border border-border p-3 text-left hover:bg-elevated">
              <Avatar name={selfMember.display_name} color={selfMember.color} size={36} />
              <div className="flex-1"><p className="text-sm font-semibold">{selfMember.display_name} (Me)</p><p className="text-xs text-muted">{t('medicalRecords.myself')}</p></div>
              <ChevronRight className="h-4 w-4 text-muted" />
            </button>
          )}
          {members.filter((m) => m.id !== selfMember?.id).map((m) => (
            <button key={m.id} onClick={() => { setCheckInMemberId(m.id); setCheckInPicker(false); }} className="flex w-full items-center gap-3 rounded-xl border border-border p-3 text-left hover:bg-elevated">
              <Avatar name={m.display_name} color={m.color} size={36} />
              <div className="flex-1"><p className="text-sm font-semibold">{m.display_name}</p><p className="text-xs text-muted capitalize">{m.role}</p></div>
              <ChevronRight className="h-4 w-4 text-muted" />
            </button>
          ))}
        </div>
      </Modal>

      {/* ── Print sheets ──────────────────────────────────── */}
      {infoSheet && (
        <ProviderInfoSheet kind={kind} member={infoSheet.member} providers={infoSheet.items} onClose={() => setInfoSheet(null)} />
      )}
      {checkInMember && (
        <CheckInSheet
          kind={kind}
          member={checkInMember}
          profile={profileByMember.get(checkInMember.id) ?? null}
          policy={policies.find((p) => p.member_id === checkInMember.id) ?? policies.find((p) => !p.member_id) ?? null}
          providers={providers.filter((p) => p.member_id === checkInMember.id || !p.member_id)}
          medications={medications.filter((m) => m.member_id === checkInMember.id)}
          onClose={() => setCheckInMemberId(null)}
        />
      )}
    </div>
  );
}
