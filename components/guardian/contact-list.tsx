'use client';

import { useId, useState, useRef } from 'react';
import { useDismissOnEscape } from '@/lib/hooks/use-dismiss-on-escape';
import { Plus, Search, Pencil, Trash2, Phone, Mail, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import {
  TRUST_LEVELS, TRUST_LABEL_KEYS, TRUST_COLORS, TRUST_BG_COLORS, TRUST_ICONS,
  type TrustLevel,
} from '@/lib/guardian/trust';
import { upsertContactAction, deleteContactAction, updateContactTrustAction } from '@/app/(app)/guardian/actions';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { describeDbError } from '@/lib/supabase/errors';
import { formatPhone } from '@/lib/guardian/phone';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useDialogBehavior } from '@/lib/a11y/use-dialog-behavior';

type Contact = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  trust_level: TrustLevel;
  trust_override: boolean;
  notes: string | null;
  total_calls: number;
  total_sms: number;
  last_contact_at: string | null;
  spam_score: number;
  // The family member this caller is linked to (guardian_contacts.member_id),
  // if any. The editor shows and sends it, so an edit keeps the link.
  member_id: string | null;
};

type Member = { id: string; display_name: string };

export function ContactList({ contacts: initial, members }: { contacts: Contact[]; members: Member[] }) {
  const tr = useTranslations();
  const askConfirm = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();
  const [contacts, setContacts] = useState(initial);
  const [search, setSearch] = useState('');
  const [filterTrust, setFilterTrust] = useState<TrustLevel | 'all'>('all');
  const [editing, setEditing] = useState<Contact | 'new' | null>(null);
  const [saving, setSaving] = useState(false);

  const filtered = contacts.filter((c) => {
    const q = search.toLowerCase();
    // The row prints a number as "(555) 123-4567" and stores it as
    // "+15551234567", so a number typed the way it reads found nothing. A query
    // with no letters in it is compared digits to digits as well.
    const qDigits = /[a-z@]/.test(q) ? '' : q.replace(/\D/g, '');
    const phoneMatches = !!c.phone && (c.phone.includes(q) || (qDigits !== '' && c.phone.replace(/\D/g, '').includes(qDigits)));
    if (q && !c.name?.toLowerCase().includes(q) && !phoneMatches && !c.email?.toLowerCase().includes(q)) return false;
    if (filterTrust !== 'all' && c.trust_level !== filterTrust) return false;
    return true;
  });

  // Group by trust level
  const grouped = TRUST_LEVELS.reduce<Record<TrustLevel, Contact[]>>((acc, lvl) => {
    acc[lvl] = filtered.filter((c) => c.trust_level === lvl);
    return acc;
  }, {} as Record<TrustLevel, Contact[]>);

  async function handleSave(form: {
    name: string; phone: string; email: string; notes: string; trust_level: TrustLevel; member_id: string;
  }) {
    setSaving(true);
    // A server action REJECTS when the request never arrives (offline, a
    // deploy mid-tap). Uncaught, the button stayed on "Saving…" for good and
    // nothing said why.
    let res: Awaited<ReturnType<typeof upsertContactAction>>;
    try {
      res = await upsertContactAction({
        id: editing !== 'new' && editing ? editing.id : undefined,
        name: form.name,
        phone: form.phone,
        email: form.email,
        notes: form.notes,
        trust_level: form.trust_level,
        member_id: form.member_id || undefined,
      });
    } catch (err) {
      toastError(describeDbError(err, tr('guardian.couldNotSaveTheGuardianContact')));
      return;
    } finally {
      setSaving(false);
    }
    if (!res.ok) { toastError(res.error); return; }
    toastSuccess(editing === 'new' ? 'Contact added' : 'Contact updated');
    setEditing(null);
    // Refresh happens via server revalidation; optimistically update local state
    if (editing === 'new' && res.data) {
      setContacts(prev => [...prev, {
        id: res.data!.id,
        name: form.name,
        phone: form.phone || null,
        email: form.email || null,
        trust_level: form.trust_level,
        trust_override: true,
        notes: form.notes || null,
        total_calls: 0,
        total_sms: 0,
        last_contact_at: null,
        spam_score: 0,
        member_id: form.member_id || null,
      }]);
    } else if (editing && editing !== 'new') {
      setContacts(prev => prev.map(c => c.id === editing.id ? { ...c, ...form, member_id: form.member_id || null } : c));
    }
  }

  async function handleDelete(id: string, name: string) {
    // One tap on the bin used to delete the contact, and with it the trust
    // level that decides whether that caller reaches a child.
    if (!(await askConfirm({ title: tr('confirm.removeNamed', { name }), body: tr('confirm.cannotBeUndone') }))) return;
    let res: Awaited<ReturnType<typeof deleteContactAction>>;
    try {
      res = await deleteContactAction(id);
    } catch (err) {
      toastError(describeDbError(err, tr('guardian.couldNotDeleteTheGuardianContact')));
      return;
    }
    if (!res.ok) { toastError(res.error); return; }
    toastSuccess(tr('contactList.contactRemoved'));
    setContacts(prev => prev.filter(c => c.id !== id));
  }

  async function handleTrustChange(id: string, trust: TrustLevel) {
    let res: Awaited<ReturnType<typeof updateContactTrustAction>>;
    try {
      res = await updateContactTrustAction(id, trust);
    } catch (err) {
      toastError(describeDbError(err, tr('guardian.couldNotUpdateContactTrust')));
      return;
    }
    if (!res.ok) { toastError(res.error); return; }
    setContacts(prev => prev.map(c => c.id === id ? { ...c, trust_level: trust, trust_override: true } : c));
    toastSuccess(tr('contactList.trustUpdated'));
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr('contactList.searchContacts')}
            className="h-10 w-full rounded-xl border border-border bg-bg pl-9 pr-3 text-sm"
          />
        </div>
        <select
          aria-label={tr('contactList.trustLevel')}
          value={filterTrust}
          onChange={(e) => setFilterTrust(e.target.value as TrustLevel | 'all')}
          className="h-10 rounded-xl border border-border bg-bg px-3 text-sm"
        >
          <option value="all">{tr('contactList.allTrustLevels')}</option>
          {TRUST_LEVELS.map((lvl) => (
            <option key={lvl} value={lvl}>{TRUST_ICONS[lvl]} {tr(TRUST_LABEL_KEYS[lvl])}</option>
          ))}
        </select>
        <button
          onClick={() => setEditing('new')}
          className="flex h-10 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white hover:brightness-95 transition shrink-0 coarse:min-h-11"
        >
          <Plus className="h-4 w-4" /> {tr('contactList.addContact')}
        </button>
      </div>

      {/* Groups */}
      {TRUST_LEVELS.map((lvl) => {
        const group = filterTrust === 'all' ? grouped[lvl] : (lvl === filterTrust ? filtered : []);
        if (!group.length) return null;
        return (
          <div key={lvl} className="rounded-2xl border border-border bg-surface/40 overflow-hidden">
            <div className={cn('flex items-center gap-2 border-b border-border px-4 py-2.5', TRUST_BG_COLORS[lvl])}>
              <span className="text-base">{TRUST_ICONS[lvl]}</span>
              <span className={cn('text-sm font-semibold', TRUST_COLORS[lvl])}>{tr(TRUST_LABEL_KEYS[lvl])}</span>
              <span className="ml-auto text-xs text-muted">{group.length}</span>
            </div>
            <div className="divide-y divide-border">
              {group.map((c) => (
                <ContactRow
                  key={c.id}
                  contact={c}
                  onEdit={() => setEditing(c)}
                  onDelete={() => handleDelete(c.id, c.name ?? tr('contactList.unknownContact'))}
                  onTrustChange={(t) => handleTrustChange(c.id, t)}
                />
              ))}
            </div>
          </div>
        );
      })}

      {filtered.length === 0 && (
        <div className="rounded-2xl border border-border bg-surface/40 py-10 text-center text-sm text-muted">
          {tr('contactList.noContactsFound')}{' '}
          <button className="text-brand-text underline" onClick={() => setEditing('new')}>{tr('contactList.addOne')}</button>.
        </div>
      )}

      {/* Edit / Create modal */}
      {editing && (
        <ContactModal
          contact={editing === 'new' ? null : editing}
          members={members}
          saving={saving}
          onSave={handleSave}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function ContactRow({
  contact: c,
  onEdit,
  onDelete,
  onTrustChange,
}: {
  contact: Contact;
  onEdit: () => void;
  onDelete: () => void;
  onTrustChange: (t: TrustLevel) => void;
}) {
  const tr = useTranslations();
  const [showTrustPicker, setShowTrustPicker] = useState(false);
  const name = c.name ?? tr('contactList.unknownContact');
  useDismissOnEscape(showTrustPicker, () => setShowTrustPicker(false));

  return (
    <div className="flex items-center gap-3 px-4 py-3 hover:bg-surface/60 transition">
      {/* Avatar */}
      <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-elevated text-sm font-bold">
        {c.name ? c.name[0]?.toUpperCase() : '?'}
      </div>
      {/* Info */}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">{name}</p>
        <div className="flex gap-2 mt-0.5">
          {c.phone && <span className="text-xs text-muted flex items-center gap-1"><Phone className="h-3 w-3" />{formatPhone(c.phone)}</span>}
          {c.email && <span className="text-xs text-muted flex items-center gap-1"><Mail className="h-3 w-3" />{c.email}</span>}
        </div>
      </div>
      {/* Stats */}
      <div className="hidden sm:flex items-center gap-3 text-xs text-muted">
        <span>{c.total_calls} calls</span>
        <span>{c.total_sms} texts</span>
      </div>
      {/* Trust picker */}
      <div className="relative">
        <button
          onClick={() => setShowTrustPicker(!showTrustPicker)}
          className={cn('flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition', TRUST_BG_COLORS[c.trust_level], TRUST_COLORS[c.trust_level])}
        >
          {TRUST_ICONS[c.trust_level]} {tr(TRUST_LABEL_KEYS[c.trust_level])}
          <ChevronDown className="h-3 w-3" />
        </button>
        {showTrustPicker && (
          <>
            {/* Presentational: no content, no name, nothing to focus. It exists so a
                click anywhere dismisses the menu, and its keyboard equivalent is the
                Escape handler above — there is nothing here for a keyboard to land on. */}
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
            <div aria-hidden="true" className="fixed inset-0 z-10" onClick={() => setShowTrustPicker(false)} />
            <div className="absolute right-0 top-full z-20 mt-1 min-w-[180px] rounded-xl border border-border bg-bg shadow-xl py-1">
              {TRUST_LEVELS.map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => { onTrustChange(lvl); setShowTrustPicker(false); }}
                  className={cn('flex w-full items-center gap-2 px-3 py-2 text-xs hover:bg-surface transition', c.trust_level === lvl && 'bg-brand/10')}
                >
                  <span>{TRUST_ICONS[lvl]}</span>
                  <span className={TRUST_COLORS[lvl]}>{tr(TRUST_LABEL_KEYS[lvl])}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {/* Actions */}
      {/* Icon-only, so each says what it does and to whom (MAIN-F-D11): a
          screen reader otherwise announced two buttons per row that differed
          only in the icon, one of which deletes the contact. */}
      <button type="button" onClick={onEdit} aria-label={tr('contactList.editContact', { name })} title={tr('contactList.editContact', { name })} className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-fg transition"><Pencil className="h-4 w-4" /></button>
      <button type="button" onClick={onDelete} aria-label={tr('contactList.removeContact', { name })} title={tr('contactList.removeContact', { name })} className="rounded-lg p-1.5 text-muted hover:bg-red-500/10 hover:text-red-400 transition"><Trash2 className="h-4 w-4" /></button>
    </div>
  );
}

function ContactModal({
  contact,
  members,
  saving,
  onSave,
  onClose,
}: {
  contact: Contact | null;
  members: Member[];
  saving: boolean;
  onSave: (form: { name: string; phone: string; email: string; notes: string; trust_level: TrustLevel; member_id: string }) => void;
  onClose: () => void;
}) {
  // This declared `role="dialog" aria-modal="true"` and provided none of what
  // that promises: no Escape, no focus move-in, no focus trap, no focus
  // restore. The hook supplies all four, and is the same one the photo
  // lightbox uses.
  const a11yId = useId();
  const tr = useTranslations();
  // The markup below declares `aria-modal="true"`. This is what makes that true:
  // focus enters the dialog, Tab cycles inside it, Escape closes, and focus
  // returns to the control that opened it.
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogBehavior(dialogRef, true, { onClose });
  const [form, setForm] = useState({
    name: contact?.name ?? '',
    phone: contact?.phone ?? '',
    email: contact?.email ?? '',
    notes: contact?.notes ?? '',
    trust_level: (contact?.trust_level ?? 'known_contact') as TrustLevel,
    member_id: contact?.member_id ?? '',
  });

  function set(k: keyof typeof form, v: string) { setForm(p => ({ ...p, [k]: v })); }


  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="contact-editor-title"
        className="relative z-10 w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-2xl border border-border bg-bg p-5 space-y-4 shadow-2xl outline-none"
      >
        <h2 id="contact-editor-title" className="text-lg font-bold">{contact ? 'Edit Contact' : 'Add Contact'}</h2>
        <div className="space-y-3">
          <input value={form.name} onChange={e => set('name', e.target.value)} placeholder={tr('contactList.name')} autoCapitalize="words" autoComplete="name" className="h-10 w-full rounded-lg border border-border bg-elevated px-3 text-sm" />
          <input value={form.phone} onChange={e => set('phone', e.target.value)} placeholder={tr('contactList.phoneEG15551234567')} type="tel" inputMode="tel" autoComplete="tel" className="h-10 w-full rounded-lg border border-border bg-elevated px-3 text-sm" />
          <input value={form.email} onChange={e => set('email', e.target.value)} placeholder={tr('contactList.emailOptional')} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} className="h-10 w-full rounded-lg border border-border bg-elevated px-3 text-sm" />
          <div>
            <span id={`${a11yId}-f1`} className="mb-1 block text-xs font-medium text-muted">{tr('contactList.trustLevel')}</span>
            <div role="group" aria-labelledby={`${a11yId}-f1`} className="grid grid-cols-2 gap-1.5">
              {TRUST_LEVELS.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => set('trust_level', lvl)}
                  className={cn(
                    'flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition',
                    form.trust_level === lvl ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:border-brand/40',
                  )}
                >
                  {TRUST_ICONS[lvl]} {tr(TRUST_LABEL_KEYS[lvl])}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">{tr('contactList.familyMember')}</span>
            <select value={form.member_id} onChange={e => set('member_id', e.target.value)} className="h-10 w-full rounded-lg border border-border bg-elevated px-3 text-sm">
              <option value="">—</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
            </select>
          </label>
          <textarea value={form.notes} onChange={e => set('notes', e.target.value)} placeholder={tr('contactList.notesOptional')} className="w-full rounded-lg border border-border bg-elevated px-3 py-2 text-sm min-h-[60px]" />
        </div>
        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 rounded-xl border border-border py-2.5 text-sm font-medium hover:bg-surface transition">{tr('contactList.cancel')}</button>
          <button
            onClick={() => { if (form.name.trim()) onSave(form); }}
            disabled={saving || !form.name.trim()}
            className="flex-1 rounded-xl bg-brand py-2.5 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50 transition"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
