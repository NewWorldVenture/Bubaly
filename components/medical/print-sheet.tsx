'use client';

import { parseISO } from 'date-fns';
import { Printer, X } from 'lucide-react';
import type { Tables, RecordKind } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import type { Format } from '@/lib/utils/format';
import { ageOn } from '@/lib/utils/birthday';

type Provider = Tables<'health_providers'>;
type Policy = Tables<'insurance_policies'>;
type Profile = Tables<'medical_profiles'>;
type Member = Tables<'family_members'>;
type Medication = Tables<'medications'>;

// Whole sentences per kind, not a noun spliced into English word order.
const SHEET_KEYS = {
  medical: { providers: 'medicalRecords.providersSheetTitleMedical', checkIn: 'medicalRecords.checkInSheetTitleMedical', noInsurance: 'printSheet.noInsuranceOnFileMedical' },
  dental: { providers: 'medicalRecords.providersSheetTitleDental', checkIn: 'medicalRecords.checkInSheetTitleDental', noInsurance: 'printSheet.noInsuranceOnFileDental' },
} as const satisfies Record<RecordKind, Record<string, string>>;

// parseISO reads a date-only string ('2015-03-04', how a birthday is stored)
// as that calendar day in local time. `new Date()` reads it as UTC midnight,
// which west of Greenwich is the evening before: the sheet printed March 3.
// Through the shared formatter (TIME-003), which renders a DATE as written and
// an instant in the family's zone.
const formatDateWith = (fmtDate: Format['fmtDate']) => (iso: string | null): string => {
  if (!iso) return '—';
  const d = parseISO(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return fmtDate(iso, 'MMMM d, yyyy') || '—';
};

/** `today` is the family's calendar day (clock.calendarToday()), not the device's. */
function ageFrom(birthday: string | null, today: Date): string {
  const age = ageOn(birthday, today);
  return age === null ? '' : `${age}`;
}

/** A labelled row that prints cleanly (label left, value right). */
function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="flex gap-3 py-1.5 text-sm">
      <span className="w-44 shrink-0 font-semibold text-gray-600">{label}</span>
      <span className="min-w-0 flex-1 text-gray-900">{value}</span>
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-1.5 mt-5 border-b-2 border-gray-800 pb-1 text-base font-bold uppercase tracking-wide text-gray-900">
      {children}
    </h2>
  );
}

/** The shell: a fixed white overlay with a print toolbar (hidden when printing). */
function SheetShell({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const formatDate = formatDateWith(useFormat().fmtDate);
  const t = useTranslations();
  return (
    <div className="print-sheet fixed inset-0 z-[120] overflow-y-auto bg-white">
      {/* Toolbar — excluded from print */}
      <div className="print-hide sticky top-0 z-10 flex items-center justify-between border-b border-gray-200 bg-gray-50 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-gray-700">
          <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-gray-200 coarse:min-h-11 coarse:min-w-11" aria-label={t('printSheet.close')}>
            <X className="h-4 w-4" />
          </button>
          {t('printSheet.printPreview')}
        </div>
        <button
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white hover:bg-gray-700"
        >
          <Printer className="h-4 w-4" /> {t('printSheet.printSaveAsPdf')}
        </button>
      </div>

      {/* The page itself */}
      <div className="print-page mx-auto max-w-[8.5in] px-8 py-8 text-gray-900">
        <header className="mb-4 flex items-start justify-between border-b-4 border-gray-900 pb-3">
          <div>
            <h1 className="text-2xl font-black">{title}</h1>
            {subtitle && <p className="text-sm text-gray-600">{subtitle}</p>}
          </div>
          <div className="text-right text-xs text-gray-500">
            <p className="font-bold text-gray-700">{t('printSheet.bubaly')}</p>
            <p>{t('printSheet.generated')} {formatDate(new Date().toISOString())}</p>
          </div>
        </header>
        {children}
        <footer className="mt-8 border-t border-gray-300 pt-3 text-center text-[10px] text-gray-400">
          {t('printSheet.confidentialHealthInformationGeneratedByBubaly')}
        </footer>
      </div>
    </div>
  );
}

/** Provider Info File — every doctor/dentist's contact details. */
export function ProviderInfoSheet({
  kind,
  member,
  providers,
  onClose,
}: {
  kind: RecordKind;
  member: Member | null;
  providers: Provider[];
  onClose: () => void;
}) {
  const t = useTranslations();
  const scopeLabel = member ? member.display_name : t('medicalRecords.wholeFamily');
  return (
    <SheetShell
      title={t(SHEET_KEYS[kind].providers)}
      subtitle={`${scopeLabel} · ${providers.length === 1 ? t('medicalRecords.providerCountOne') : t('medicalRecords.providerCountMany', { n: providers.length })}`}
      onClose={onClose}
    >
      {providers.length === 0 ? (
        <p className="py-8 text-center text-gray-500">{t('printSheet.noProvidersOnFile')}</p>
      ) : (
        <div className="space-y-5">
          {providers.map((p) => (
            <div key={p.id} className="rounded-lg border border-gray-300 p-4">
              <div className="flex items-baseline justify-between">
                <h3 className="text-lg font-bold">{p.name}</h3>
                {p.is_primary && (
                  <span className="rounded-full border border-gray-400 px-2 py-0.5 text-[10px] font-bold uppercase text-gray-600">{t('printSheet.primary')}</span>
                )}
              </div>
              {p.specialty && <p className="text-sm font-medium text-gray-600">{p.specialty}</p>}
              <div className="mt-2">
                <Row label={t('printSheet.practice')} value={p.practice_name} />
                <Row label={t('printSheet.phone')} value={p.phone} />
                <Row label={t('printSheet.fax')} value={p.fax} />
                <Row label={t('printSheet.email')} value={p.email} />
                <Row label={t('printSheet.address')} value={p.address} />
                <Row label={t('printSheet.notes')} value={p.notes} />
              </div>
            </div>
          ))}
        </div>
      )}
    </SheetShell>
  );
}

/** Check-In Sheet — everything needed to fill out an intake form. */
export function CheckInSheet({
  kind,
  member,
  profile,
  policy,
  providers,
  medications,
  onClose,
}: {
  kind: RecordKind;
  member: Member;
  profile: Profile | null;
  policy: Policy | null;
  providers: Provider[];
  medications: Medication[];
  onClose: () => void;
}) {
  const formatDate = formatDateWith(useFormat().fmtDate);
  const t = useTranslations();
  const clock = useFamilyClock();
  const age = ageFrom(member.birthday, clock.calendarToday());
  const primary = providers.find((p) => p.is_primary) ?? providers[0] ?? null;
  const medList = medications.length
    ? medications.map((m) => [m.name, m.dosage].filter(Boolean).join(' ')).join(', ')
    : profile?.current_medications || t('medicalRecords.noneReported');

  return (
    <SheetShell
      title={t(SHEET_KEYS[kind].checkIn)}
      subtitle={`${member.display_name}${age ? ` · ${t('medicalRecords.ageN', { age })}` : ''}`}
      onClose={onClose}
    >
      <SectionTitle>{t('printSheet.patient')}</SectionTitle>
      <Row label={t('printSheet.name')} value={member.display_name} />
      <Row label={t('printSheet.dateOfBirth')} value={member.birthday ? formatDate(member.birthday) : undefined} />
      <Row label={t('printSheet.age')} value={age || undefined} />
      <Row label={t('printSheet.bloodType')} value={profile?.blood_type} />

      <SectionTitle>{t('printSheet.insurance')}</SectionTitle>
      {policy ? (
        <>
          <Row label={t('printSheet.insurer')} value={policy.insurer} />
          <Row label={t('printSheet.plan')} value={[policy.plan_name, policy.plan_type].filter(Boolean).join(' · ') || undefined} />
          <Row label={t('printSheet.memberPolicy')} value={policy.policy_number} />
          <Row label={t('printSheet.group')} value={policy.group_number} />
          <Row label={t('printSheet.rxBin')} value={policy.rx_bin} />
          <Row label={t('printSheet.rxPcn')} value={policy.rx_pcn} />
          <Row label={t('printSheet.rxGroup')} value={policy.rx_group} />
          <Row label={t('printSheet.memberServices')} value={policy.customer_service_phone} />
        </>
      ) : (
        <p className="py-1.5 text-sm text-gray-500">{t(SHEET_KEYS[kind].noInsurance)}</p>
      )}

      <SectionTitle>{t('printSheet.primaryProvider')}</SectionTitle>
      {primary ? (
        <>
          <Row label={t('printSheet.name')} value={primary.name} />
          <Row label={t('printSheet.specialty')} value={primary.specialty} />
          <Row label={t('printSheet.practice')} value={primary.practice_name} />
          <Row label={t('printSheet.phone')} value={primary.phone} />
        </>
      ) : (
        <Row label={t('printSheet.primaryPhysician')} value={profile?.primary_physician ?? t('printSheet.notOnFile')} />
      )}

      <SectionTitle>{t('printSheet.medicalHistory')}</SectionTitle>
      <Row label={t('printSheet.allergies')} value={profile?.allergies || t('medicalRecords.noneReported')} />
      <Row label={t('printSheet.conditions')} value={profile?.conditions || t('medicalRecords.noneReported')} />
      <Row label={t('printSheet.currentMedications')} value={medList} />
      <Row label={t('printSheet.immunizations')} value={profile?.immunizations} />
      {kind === 'dental' && <Row label={t('printSheet.dentalNotes')} value={profile?.dental_notes} />}

      <SectionTitle>{t('printSheet.pharmacyEmergencyContact')}</SectionTitle>
      <Row label={t('printSheet.preferredPharmacy')} value={profile?.preferred_pharmacy} />
      <Row label={t('printSheet.pharmacyPhone')} value={profile?.pharmacy_phone} />
      <Row
        label={t('printSheet.emergencyContact')}
        value={
          profile?.emergency_contact_name
            ? [
                profile.emergency_contact_name,
                profile.emergency_contact_relation ? `(${profile.emergency_contact_relation})` : '',
                profile.emergency_contact_phone || '',
              ]
                .filter(Boolean)
                .join(' ')
            : undefined
        }
      />
      {profile?.notes && (
        <>
          <SectionTitle>{t('printSheet.additionalNotes')}</SectionTitle>
          <p className="whitespace-pre-wrap py-1.5 text-sm text-gray-900">{profile.notes}</p>
        </>
      )}
    </SheetShell>
  );
}
