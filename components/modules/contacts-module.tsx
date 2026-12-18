'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import {
  Users, Plus, Phone, Mail, MapPin, Star, Trash2, Edit2,
  Search, User, Stethoscope, GraduationCap, Trophy, Home,
  AlertTriangle, HeartPulse, Smile, Briefcase, ChevronRight,
  X, Copy, ExternalLink, Loader2,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { useAction } from '@/lib/hooks/use-action';
import { createClient } from '@/lib/supabase/client';
import { readAllAsQuery } from '@/lib/supabase/read-all';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { isValidEmail, isValidPhone } from '@/lib/utils/validation';
import { contactPayload } from '@/lib/contacts/payload';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Textarea } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import { useFormat } from '@/components/i18n/use-format';
import { useTranslations } from '@/components/i18n/locale-provider';

type Contact = Tables<'family_contacts'>;

const CATEGORIES = [
  { id: 'emergency', labelKey: 'contacts.emergency', icon: AlertTriangle, color: 'text-danger', bg: 'bg-danger/10', badge: 'danger' },
  { id: 'family', labelKey: 'family.family', icon: Home, color: 'text-brand-text', bg: 'bg-brand/10', badge: 'brand' },
  { id: 'doctor', labelKey: 'contactsModule.categoryDoctor', icon: Stethoscope, color: 'text-success', bg: 'bg-success/10', badge: 'success' },
  { id: 'dentist', labelKey: 'contactsModule.categoryDentist', icon: Smile, color: 'text-success', bg: 'bg-success/10', badge: 'success' },
  { id: 'teacher', labelKey: 'school.teacher', icon: GraduationCap, color: 'text-accent', bg: 'bg-accent/10', badge: 'accent' },
  { id: 'coach', labelKey: 'sports.coach', icon: Trophy, color: 'text-warning', bg: 'bg-warning/10', badge: 'warning' },
  { id: 'babysitter', labelKey: 'contactsModule.categoryBabysitter', icon: HeartPulse, color: 'text-pink-400', bg: 'bg-pink-400/10', badge: 'neutral' },
  { id: 'neighbor', labelKey: 'contactsModule.categoryNeighbor', icon: Home, color: 'text-teal-400', bg: 'bg-teal-400/10', badge: 'neutral' },
  { id: 'work', labelKey: 'contactsModule.categoryWork', icon: Briefcase, color: 'text-blue-400', bg: 'bg-blue-400/10', badge: 'neutral' },
  { id: 'friend', labelKey: 'contactsModule.categoryFriend', icon: User, color: 'text-purple-400', bg: 'bg-purple-400/10', badge: 'neutral' },
  { id: 'other', labelKey: 'conciergeCalls.categoryOther', icon: User, color: 'text-muted', bg: 'bg-muted/10', badge: 'neutral' },
] as const;

function categoryMeta(id: string) {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];
}

function initials(name: string) {
  return name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

// Each background carries the initials colour it passes WCAG AA (4.5:1) with.
// The initials used the theme's `fg`, which is near-white in the dark theme, and
// on seven of these backgrounds that measured 1.9–3.3:1. The two purples are a
// shade darker than they were so that white clears 4.5:1 on them.
const AVATAR_COLORS: readonly { background: string; color: string }[] = [
  { background: '#6a4be8', color: '#ffffff' }, { background: '#f4996e', color: '#171c2a' },
  { background: '#22c55e', color: '#171c2a' }, { background: '#3b82f6', color: '#171c2a' },
  { background: '#f59e0b', color: '#171c2a' }, { background: '#ec4899', color: '#171c2a' },
  { background: '#14b8a6', color: '#171c2a' }, { background: '#ef4444', color: '#171c2a' },
  { background: '#7c3aed', color: '#ffffff' }, { background: '#06b6d4', color: '#171c2a' },
];

function avatarStyle(name: string) {
  const idx = name.split('').reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_COLORS.length;
  return AVATAR_COLORS[idx];
}

/** More contacts than a household keeps; a read past it is a failed read, never a silent prefix. */
const CONTACTS_MAX = 20_000;

export function ContactsModule() {
  const t = useTranslations();
  const format = useFormat();
  const { familyId, userId } = useApp();
  const { success, error: toastError } = useToast();
  const { run, isPending } = useAction({ onError: (e) => toastError(describeDbError(e)) });

  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Contact | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  // Read whole, a page at a time. One unbounded select stopped at PostgREST's
  // db-max-rows (1,000) without a word — and a single phone or vCard import
  // can bring in 2,000 — so the contacts past it were missing from the list,
  // the "All (N)" count, the category tabs and search, which then said "No
  // contacts found" for someone the family has. Past the ceiling the read
  // fails and the screen says so, rather than showing a prefix as the book.
  const { data: contacts, loading, error, refresh } = useRealtimeQuery<Contact>({
    table: 'family_contacts', familyId, deps: [familyId],
    fetcher: (sb) => readAllAsQuery<Contact>((from, to) =>
      sb.from('family_contacts').select('*').eq('family_id', familyId)
        .order('is_emergency', { ascending: false })
        .order('name', { ascending: true })
        .order('id').range(from, to), { max: CONTACTS_MAX }),
  });

  // A realtime refresh can update or remove a contact while its detail panel
  // is open. Keep the selection, but display the row supplied by this read
  // rather than a captured snapshot. Authorized last-synced rows still work.
  const selected = contacts.find((contact) => contact.id === selectedId) ?? null;
  const setSelected = (contact: Contact | null) => setSelectedId(contact?.id ?? null);

  const filtered = useMemo(() => {
    let rows = contacts;
    if (activeCategory !== 'all') rows = rows.filter((c) => c.category === activeCategory);
    if (search) rows = rows.filter((c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.phone?.includes(search) ||
      c.email?.toLowerCase().includes(search.toLowerCase()) ||
      c.relationship?.toLowerCase().includes(search.toLowerCase()) ||
      c.organization?.toLowerCase().includes(search.toLowerCase())
    );
    return rows;
  }, [contacts, activeCategory, search]);

  const emergencyContacts = contacts.filter((c) => c.is_emergency);

  function deleteContact(id: string) {
    return run(`delete:${id}`, async () => {
      // Under RLS a refused row comes back with no error and zero rows, which this used to report as deleted. Audit C1-S9-85.
      const { data: removed, error: err } = await createClient().from('family_contacts').delete().eq('id', id).select('id');
      if (err) throw err;
      if (wroteNoRows(removed)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
      success(t('contactsModule.contactDeleted'));
      void refresh();
      if (selected?.id === id) setSelected(null);
    });
  }

  // Awaited and caught: the write is refused when the page lacks clipboard
  // permission, and `navigator.clipboard` is undefined outside a secure context.
  // Either way the user is told, as they are told when the copy worked.
  async function copyPhone(phone: string) {
    try {
      await navigator.clipboard.writeText(phone);
      success(t('contactsModule.phoneNumberCopied'));
    } catch {
      toastError(t('contactsModule.couldNotCopyPhoneNumber'));
    }
  }

  function callPhone(phone: string) {
    window.open(`tel:${phone.replace(/[^+\d]/g, '')}`);
  }

  function openMaps(address: string) {
    // noopener: the map tab gets no handle back to this one (window.opener).
    window.open(`https://maps.google.com?q=${encodeURIComponent(address)}`, '_blank', 'noopener,noreferrer');
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={error} onRetry={refresh} />;

  return (
    <div className="module-page">
      <PageHeader
        title={t('contacts.familyContacts')}
        description={t('contactsModule.yourFamilySPeopleDoctors')}
        action={
          <div className="flex items-center gap-2">
            <AiInsight kind="contacts" iconOnly />
            <div className="flex items-center gap-2 rounded-xl border border-border bg-surface/60 px-3 py-2 focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 focus-within:ring-offset-bg">
              <Search className="h-4 w-4 text-muted" />
              <input value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder={t('contacts.searchContacts')}
                className="w-36 bg-transparent text-sm placeholder:text-muted outline-none sm:w-48" />
              {search && <button onClick={() => setSearch('')} aria-label={t('reminders.clearSearch')}><X className="h-3.5 w-3.5 text-muted" /></button>}
            </div>
            <Button onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> {t('contacts.addContact')}</Button>
          </div>
        }
      />

      {/* Emergency contacts strip */}
      {emergencyContacts.length > 0 && (
        <div className="rounded-2xl border border-danger/30 bg-danger/5 p-4">
          <p className="mb-3 flex items-center gap-2 text-sm font-bold text-danger">
            <AlertTriangle className="h-4 w-4" /> {t('contacts.emergencyContacts')}
          </p>
          <div className="flex flex-wrap gap-3">
            {emergencyContacts.map((c) => (
              <button key={c.id} onClick={() => setSelected(c)}
                className="flex items-center gap-3 rounded-xl border border-danger/20 bg-danger/5 px-3 py-2 text-left hover:bg-danger/10 transition">
                <div className="flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold text-fg"
                  style={avatarStyle(c.name)}>
                  {initials(c.name)}
                </div>
                <div>
                  <p className="text-sm font-semibold">{c.name}</p>
                  {c.phone && <p className="text-xs text-danger">{c.phone}</p>}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-6 lg:flex-row">
        {/* Left: list */}
        <div className="flex-1 min-w-0">
          {/* Category filter tabs. They filter one list rather than switch
              panels, so each is a toggle that says whether it is on
              (aria-pressed), as the files hub's folder filters do. */}
          <div className="tab-bar mb-4">
            <button onClick={() => setActiveCategory('all')} aria-pressed={activeCategory === 'all'}
              className={cn('tab-item', activeCategory === 'all' ? 'tab-item-active' : 'tab-item-inactive')}>
              {t('contacts.all')}{contacts.length})
            </button>
            {CATEGORIES.filter((c) => contacts.some((contact) => contact.category === c.id)).map((cat) => (
              <button key={cat.id} onClick={() => setActiveCategory(cat.id)} aria-pressed={activeCategory === cat.id}
                className={cn('tab-item', activeCategory === cat.id ? 'tab-item-active' : 'tab-item-inactive')}>
                <cat.icon className="h-3.5 w-3.5" /> {t(cat.labelKey)}
              </button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <EmptyState icon={Users} title={t('contacts.noContactsFound')}
              description={t(search ? 'contactsModule.emptySearch' : 'contactsModule.emptyContacts')}
              action={<Button onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> {t('contacts.addFirstContact')}</Button>} />
          ) : (
            <div className="overflow-hidden rounded-2xl border border-border">
              {filtered.map((contact, idx) => {
                const cat = categoryMeta(contact.category);
                const isSelected = selected?.id === contact.id;
                return (
                  <div key={contact.id}
                    role="presentation"
                    onClick={() => setSelected(isSelected ? null : contact)}
                    className={cn(
                      'flex cursor-pointer items-center gap-4 border-b border-border/50 px-4 py-3 transition last:border-0',
                      isSelected ? 'bg-brand/10' : 'hover:bg-elevated/30',
                    )}>
                    {/* The row's onClick stays for the mouse (the badge and the
                        chevron sit outside this button). The control is this
                        button, not role="button" on the row: the row holds a call
                        button and a mailto link, and role="button" has
                        presentational children — assistive technology may drop the
                        semantics of both. The row had become role="button" again
                        and a second button had been nested inside this one; axe
                        reported both as nested-interactive, so both are gone. It carries aria-expanded because the row
                        toggles the detail panel rather than navigating, and
                        stopPropagation because without it the row's handler would
                        fire second and toggle straight back. */}
                    <button type="button" aria-expanded={isSelected}
                      onClick={(e) => { e.stopPropagation(); setSelected(isSelected ? null : contact); }}
                      className="focus-ring flex min-w-0 flex-1 items-center gap-4 rounded-lg text-left">
                    {/* Avatar */}
                    <div className="relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-sm font-bold text-fg"
                      style={avatarStyle(contact.name)}>
                      {initials(contact.name)}
                      {contact.is_emergency && (
                        <div className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-danger text-[8px] text-danger-fg">!</div>
                      )}
                    </div>

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-semibold text-sm">{contact.name}</p>
                        {contact.is_emergency && <Badge tone="danger" className="hidden sm:inline-flex">{t('contacts.emergency')}</Badge>}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted">
                        {contact.relationship && <span>{contact.relationship}</span>}
                        {contact.organization && <span>· {contact.organization}</span>}
                      </div>
                    </div>
                    </button>

                    {/* Category badge */}
                    <Badge tone={cat.badge as 'neutral'}>{t(cat.labelKey)}</Badge>

                    {/* Quick actions */}
                    <div className="flex items-center gap-1.5">
                      {contact.phone && (
                        <button onClick={(e) => { e.stopPropagation(); callPhone(contact.phone!); }}
                          aria-label={t('contactsModule.callContact', { name: contact.name })}
                          className="hidden rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-success sm:flex">
                          <Phone className="h-4 w-4" />
                        </button>
                      )}
                      {contact.email && (
                        <a href={`mailto:${contact.email}`} onClick={(e) => e.stopPropagation()}
                          aria-label={t('contactsModule.emailContact', { name: contact.name })}
                          className="hidden rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-brand-text sm:flex">
                          <Mail className="h-4 w-4" />
                        </a>
                      )}
                      <ChevronRight className={cn('h-4 w-4 text-muted/50 transition', isSelected && 'rotate-90')} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: detail panel */}
        {selected && (
          <div className="w-full lg:w-80 xl:w-96">
            <div className="sticky top-4 rounded-2xl border border-border bg-surface/40 p-5">
              {/* Header */}
              <div className="mb-5 flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl text-lg font-bold text-fg"
                    style={avatarStyle(selected.name)}>
                    {initials(selected.name)}
                  </div>
                  <div>
                    <p className="text-base font-bold">{selected.name}</p>
                    <p className="text-sm text-muted">{selected.relationship}</p>
                    {selected.organization && <p className="text-xs text-muted">{selected.organization}</p>}
                  </div>
                </div>
                <div className="flex gap-1">
                  <button onClick={() => setEditing(selected)} aria-label={t('contacts.edit')} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-fg transition">
                    <Edit2 className="h-4 w-4" />
                  </button>
                  <button onClick={() => setSelected(null)} aria-label={t('home.close')} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-fg transition">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Category + emergency */}
              <div className="mb-4 flex flex-wrap gap-2">
                {(() => { const cat = categoryMeta(selected.category); return (
                  <span className={cn('flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium', cat.bg, cat.color)}>
                    <cat.icon className="h-3.5 w-3.5" /> {t(cat.labelKey)}
                  </span>
                ); })()}
                <Link href={`/dashboard/contacts/${selected.id}`}
                  className="flex items-center gap-1 rounded-lg bg-brand/10 px-2.5 py-1 text-xs font-semibold text-brand-text hover:bg-brand/20 transition">
                  {t('contacts.relationshipTimeline')}
                </Link>
                {selected.is_emergency && (
                  <span className="flex items-center gap-1 rounded-lg bg-danger/10 px-2.5 py-1 text-xs font-medium text-danger">
                    <AlertTriangle className="h-3.5 w-3.5" /> {t('contacts.emergency')}
                  </span>
                )}
              </div>

              {/* Contact details */}
              <div className="space-y-3">
                {selected.phone && (
                  <div className="flex items-center justify-between rounded-xl bg-elevated/50 px-3 py-2.5">
                    <div className="flex items-center gap-2 text-sm">
                      <Phone className="h-4 w-4 text-success" />
                      <span>{selected.phone}</span>
                    </div>
                    <div className="flex gap-1">
                      <button onClick={() => void copyPhone(selected.phone!)} aria-label={t('family.copy')}
                        className="rounded p-1 text-muted hover:text-fg"><Copy className="h-3.5 w-3.5" /></button>
                      <button onClick={() => callPhone(selected.phone!)} aria-label={t('contactsModule.callContact', { name: selected.name })}
                        className="rounded p-1 text-muted hover:text-success"><Phone className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                )}
                {selected.phone_alt && (
                  <div className="flex items-center gap-2 rounded-xl bg-elevated/50 px-3 py-2.5 text-sm">
                    <Phone className="h-4 w-4 text-muted" />
                    <span className="text-muted">{selected.phone_alt} {t('contactsModule.alternatePhoneSuffix')}</span>
                  </div>
                )}
                {selected.email && (
                  <div className="flex items-center justify-between rounded-xl bg-elevated/50 px-3 py-2.5">
                    <div className="flex items-center gap-2 text-sm">
                      <Mail className="h-4 w-4 text-brand-text" />
                      <span className="truncate">{selected.email}</span>
                    </div>
                    <a href={`mailto:${selected.email}`} aria-label={t('contactsModule.emailContact', { name: selected.name })}
                      className="rounded p-1 text-muted hover:text-brand-text"><ExternalLink className="h-3.5 w-3.5" /></a>
                  </div>
                )}
                {selected.address && (
                  <div className="flex items-start justify-between rounded-xl bg-elevated/50 px-3 py-2.5">
                    <div className="flex items-start gap-2 text-sm">
                      <MapPin className="mt-0.5 h-4 w-4 flex-shrink-0 text-accent" />
                      <span className="text-muted">{selected.address}</span>
                    </div>
                    <button onClick={() => openMaps(selected.address!)} aria-label={t('findPhoneView.openInMaps')}
                      className="rounded p-1 text-muted hover:text-accent"><ExternalLink className="h-3.5 w-3.5" /></button>
                  </div>
                )}
                {selected.specialty && (
                  <div className="flex items-center gap-2 rounded-xl bg-elevated/50 px-3 py-2.5 text-sm">
                    <Stethoscope className="h-4 w-4 text-muted" />
                    <span className="text-muted">{selected.specialty}</span>
                  </div>
                )}
                {selected.birthday_month && selected.birthday_day && (
                  <div className="flex items-center gap-2 rounded-xl bg-elevated/50 px-3 py-2.5 text-sm">
                    <Star className="h-4 w-4 text-warning" />
                    <span className="text-muted">{t('family.birthday')}: {format.fmtDate(`2000-${String(selected.birthday_month).padStart(2, '0')}-${String(selected.birthday_day).padStart(2, '0')}`, 'MMMM d')}</span>
                  </div>
                )}
                {selected.notes && (
                  <div className="rounded-xl bg-elevated/50 px-3 py-2.5">
                    <p className="mb-1 text-xs font-medium text-muted">{t('contacts.notes')}</p>
                    <p className="text-sm">{selected.notes}</p>
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="mt-5 grid grid-cols-2 gap-2">
                {selected.phone && (
                  <Button variant="outline" size="sm" onClick={() => callPhone(selected.phone!)}>
                    <Phone className="h-4 w-4" /> {t('contacts.call')}
                  </Button>
                )}
                {selected.email && (
                  <a href={`mailto:${selected.email}`}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium hover:bg-elevated transition">
                    <Mail className="h-4 w-4" /> {t('contacts.email')}
                  </a>
                )}
                <Button variant="ghost" size="sm" onClick={() => setEditing(selected)}>
                  <Edit2 className="h-4 w-4" /> {t('contacts.edit')}
                </Button>
                <Button variant="ghost" size="sm" disabled={isPending(`delete:${selected.id}`)} onClick={() => { if (confirm(t('contactsModule.deleteThisContact'))) deleteContact(selected.id); }}>
                  <Trash2 className="h-4 w-4 text-danger" />
                  <span className="text-danger">{t(isPending(`delete:${selected.id}`) ? 'vacationDisruption.working' : 'crm.delete')}</span>
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {(addOpen || editing) && (
        <ContactModal
          contact={editing}
          familyId={familyId}
          userId={userId}
          onClose={() => { setAddOpen(false); setEditing(null); }}
          onSaved={() => { setAddOpen(false); setEditing(null); void refresh(); }}
        />
      )}
    </div>
  );
}

function ContactModal({ contact, familyId, userId, onClose, onSaved }: {
  contact: Contact | null; familyId: string; userId: string;
  onClose: () => void; onSaved: () => void;
}) {
  const t = useTranslations();
  const format = useFormat();
  const { success, error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  // Refuses a second submit while one is in flight. The submit stays
  // focusable (aria-disabled) while saving, so this, not `disabled`, is what
  // stops a repeated Enter (A11Y-001).
  const submitting = useRef(false);
  const months = useMemo(() => {
    // Month names from DATES, which the shared formatter renders as written.
    return Array.from({ length: 12 }, (_, month) => format.fmtDate(`2000-${String(month + 1).padStart(2, '0')}-01`, 'MMMM'));
  }, [format]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting.current) return;
    const form = new FormData(e.currentTarget);
    const payload = contactPayload(form);
    // ── Validation ──
    if (!payload.name) return toastError(t('contactsModule.nameIsRequired'));
    if (payload.name.length > 120) return toastError(t('contactsModule.nameTooLong', { max: 120 }));
    if (payload.email && !isValidEmail(payload.email)) return toastError(t('contactsModule.emailInvalid'));
    if (payload.phone && !isValidPhone(payload.phone)) return toastError(t('contactsModule.enterAValidPhoneNumber'));
    if (payload.phone_alt && !isValidPhone(payload.phone_alt)) return toastError(t('contactsModule.theAlternatePhoneNumberLooks'));
    if (payload.birthday_day != null && (payload.birthday_day < 1 || payload.birthday_day > 31)) return toastError(t('contactsModule.birthdayDayMustBeBetween'));

    submitting.current = true;
    setLoading(true);
    try {
      const supabase = createClient();
      // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-85.
      const { data: saved, error } = contact
        ? await supabase.from('family_contacts').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', contact.id).select('id')
        : await supabase.from('family_contacts').insert({ ...payload, family_id: familyId, created_by: userId }).select('id');
      if (error) { toastError(describeDbError(error)); return; }
      if (wroteNoRows(saved)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
      success(t(contact ? 'contactsModule.contactUpdated' : 'contactsModule.contactAdded'));
      onSaved();
    } catch (err) {
      toastError(describeDbError(err));
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={t(contact ? 'contactsModule.editContact' : 'contactsModule.newContact')}>
      <form onSubmit={onSubmit} className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('contacts.fullName')} required>
            {(id) => <Input id={id} name="name" defaultValue={contact?.name ?? ''} placeholder={t('contacts.janeSmith')} autoFocus />}
          </Field>
          <Field label={t('contacts.relationship')}>
            {(id) => <Input id={id} name="relationship" defaultValue={contact?.relationship ?? ''} placeholder={t('contactsModule.momSDoctorEmmaS')} />}
          </Field>
        </div>

        {/* A fieldset, not Field: Field's <label htmlFor> names one control,
            and here there are eleven radios. The legend names the group. */}
        <fieldset>
          <legend className="mb-1.5 block text-sm font-medium text-fg">{t('contacts.category')}</legend>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {CATEGORIES.map((cat) => (
              <label key={cat.id} className="relative cursor-pointer">
                <input type="radio" name="category" value={cat.id} defaultChecked={contact ? contact.category === cat.id : cat.id === 'other'}
                  className="peer sr-only" />
                <div className={cn(
                  'flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-medium transition',
                  'border-border hover:bg-elevated peer-checked:border-brand/60 peer-checked:bg-brand/10 peer-checked:text-brand-text',
                )}>
                  <cat.icon className="h-3.5 w-3.5" /> {t(cat.labelKey)}
                </div>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('contacts.phone')}>
            {(id) => <Input id={id} name="phone" type="tel" defaultValue={contact?.phone ?? ''} placeholder="+1 (555) 000-0000" />}
          </Field>
          <Field label={t('contacts.alternatePhone')}>
            {(id) => <Input id={id} name="phone_alt" type="tel" defaultValue={contact?.phone_alt ?? ''} placeholder="+1 (555) 000-0001" />}
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('contacts.email')}>
            {(id) => <Input id={id} name="email" type="email" defaultValue={contact?.email ?? ''} placeholder="jane@example.com" />}
          </Field>
          <Field label={t('contacts.organization')}>
            {(id) => <Input id={id} name="organization" defaultValue={contact?.organization ?? ''} placeholder={t('contacts.riversideElementaryKaiser')} />}
          </Field>
        </div>

        <Field label={t('contacts.specialtyRole')}>
          {(id) => <Input id={id} name="specialty" defaultValue={contact?.specialty ?? ''} placeholder={t('contacts.pediatricianMathTeacherSoccerCoach')} />}
        </Field>

        <Field label={t('contacts.address')}>
          {(id) => <Input id={id} name="address" defaultValue={contact?.address ?? ''} placeholder={t('contacts.123MainStSpringfieldCa')} />}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('contacts.birthdayMonth')}>
            {(id) => (
              <select id={id} name="birthday_month" defaultValue={contact?.birthday_month ?? ''}
                className="w-full rounded-xl border border-border bg-surface/60 px-3 py-2.5 text-sm focus:border-brand focus:outline-none">
                <option value="">{t('contacts.month')}</option>
                {months.map((month, i) => (
                  <option key={i} value={i + 1}>{month}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t('contacts.birthdayDay')}>
            {(id) => <Input id={id} name="birthday_day" type="number" min={1} max={31} defaultValue={contact?.birthday_day ?? ''} placeholder={t('contactsModule.day')} />}
          </Field>
        </div>

        <Field label={t('contacts.notes')}>
          {(id) => <Textarea id={id} name="notes" defaultValue={contact?.notes ?? ''} placeholder={t('contacts.insuranceInfoPickupPersonSpecialInstructions')} className="min-h-[80px]" />}
        </Field>

        <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-3 hover:bg-elevated/30 transition">
          <input type="checkbox" name="is_emergency" defaultChecked={contact?.is_emergency ?? false} className="h-4 w-4 accent-danger" />
          <div>
            <p className="text-sm font-medium">{t('contacts.emergencyContact')}</p>
            <p className="text-xs text-muted">{t('contacts.appearsInTheEmergencyContactsStrip')}</p>
          </div>
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('contacts.cancel')}</Button>
          {/* aria-disabled, not the shared Button's `loading` (which sets
              `disabled`): a natively disabled submit drops the keyboard focus
              that pressed it to <body>, outside this dialog. */}
          <Button
            type="submit"
            aria-disabled={loading || undefined}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:shadow-none"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {t(contact ? 'family.saveChanges' : 'contacts.addContact')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
