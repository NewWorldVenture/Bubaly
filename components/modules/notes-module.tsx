'use client';

// Enhanced notes: color coding, checklists, categories, grid/list view, search
import { useMemo, useState, useId, useEffect, useRef } from 'react';
import {
  StickyNote, Plus, Trash2, Pin, PinOff, Search, X, Copy, List, LayoutGrid,
  CheckSquare, Square, Palette, Clock, FileText, Sparkles, User,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import {
  deleteNoteAction, duplicateNoteAction, saveNoteAction, setNotePinnedAction,
} from '@/app/(app)/dashboard/notes/actions';
import { describeDbError } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Textarea } from '@/components/ui/input';
import { SkeletonList, EmptyState, ErrorState } from '@/components/ui/states';
import { useFormat } from '@/components/i18n/use-format';
import { cn } from '@/lib/utils/cn';
import { stopAnd } from '@/lib/ui/a11y';
import { formatInsightsForNote, type NotesInsights } from '@/lib/notes/ai';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useConfirm } from '@/components/ui/confirm';

type Note = Tables<'notes'>;

const NOTE_COLORS = [
  { id: 'default', bg: 'bg-surface/40', ring: 'border-border' },
  { id: 'violet', bg: 'bg-violet-500/10', ring: 'border-violet-500/40' },
  { id: 'blue', bg: 'bg-blue-500/10', ring: 'border-blue-500/40' },
  { id: 'teal', bg: 'bg-teal-500/10', ring: 'border-teal-500/40' },
  { id: 'green', bg: 'bg-green-500/10', ring: 'border-green-500/40' },
  { id: 'yellow', bg: 'bg-yellow-400/10', ring: 'border-yellow-400/40' },
  { id: 'orange', bg: 'bg-orange-500/10', ring: 'border-orange-500/40' },
  { id: 'red', bg: 'bg-red-500/10', ring: 'border-red-500/40' },
  { id: 'pink', bg: 'bg-pink-500/10', ring: 'border-pink-500/40' },
] as const;

const COLOR_SWATCHES = [
  { id: 'default', labelKey: 'shared.colorName.none', swatch: 'bg-elevated border border-border' },
  { id: 'violet', labelKey: 'shared.colorName.violet', swatch: 'bg-violet-500' },
  { id: 'blue', labelKey: 'shared.colorName.blue', swatch: 'bg-blue-500' },
  { id: 'teal', labelKey: 'shared.colorName.teal', swatch: 'bg-teal-500' },
  { id: 'green', labelKey: 'shared.colorName.green', swatch: 'bg-green-500' },
  { id: 'yellow', labelKey: 'shared.colorName.yellow', swatch: 'bg-yellow-400' },
  { id: 'orange', labelKey: 'shared.colorName.orange', swatch: 'bg-orange-500' },
  { id: 'red', labelKey: 'shared.colorName.red', swatch: 'bg-red-500' },
  { id: 'pink', labelKey: 'shared.colorName.pink', swatch: 'bg-pink-500' },
] as const;

const QUICK_CATEGORIES = [
  { id: 'all', label: 'All Notes', icon: FileText },
  { id: 'pinned', label: 'Pinned', icon: Pin },
];

function noteColor(id: string | null | undefined) {
  return NOTE_COLORS.find((c) => c.id === id) ?? NOTE_COLORS[0];
}

function isChecklist(body: string) {
  return body.split('\n').some((l) => /^\[[ x]\]/i.test(l.trim()));
}

function renderChecklist(body: string) {
  return body.split('\n').map((line, i) => {
    const checked = /^\[x\]/i.test(line.trim());
    const unchecked = /^\[ \]/.test(line.trim());
    if (checked || unchecked) {
      const text = line.trim().replace(/^\[[ x]\]\s*/i, '');
      return (
        <div key={i} className="flex items-start gap-2 py-0.5 text-sm">
          {checked
            ? <CheckSquare className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-success" />
            : <Square className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-muted" />}
          <span className={cn(checked && 'line-through text-muted')}>{text}</span>
        </div>
      );
    }
    return <p key={i} className="text-sm leading-relaxed">{line || ' '}</p>;
  });
}

export function NotesModule() {
  const { fmtRelative } = useFormat();
  const t = useTranslations();
  const askConfirm = useConfirm();
  const { familyId } = useApp();
  const { success, error: toastError } = useToast();
  const [activeCategory, setActiveCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [editing, setEditing] = useState<Note | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [viewing, setViewing] = useState<Note | null>(null);

  const { data, loading, error, refresh } = useRealtimeQuery<Note>({
    table: 'notes',
    familyId,
    deps: [familyId],
    fetcher: (supabase) =>
      supabase.from('notes').select('*').eq('family_id', familyId)
        .order('is_pinned', { ascending: false })
        .order('updated_at', { ascending: false }),
  });

  const filtered = useMemo(() => {
    let rows = data;
    if (activeCategory === 'pinned') rows = rows.filter((n) => n.is_pinned);
    if (search) rows = rows.filter((n) =>
      n.title?.toLowerCase().includes(search.toLowerCase()) ||
      n.body?.toLowerCase().includes(search.toLowerCase())
    );
    return rows;
  }, [data, activeCategory, search]);

  const pinned = filtered.filter((n) => n.is_pinned);
  const rest = filtered.filter((n) => !n.is_pinned);

  async function remove(id: string) {
    const res = await deleteNoteAction(id);
    if (!res.ok) return toastError(res.error);
    success(t('notesModule.noteDeleted'));
    void refresh();
    if (viewing?.id === id) setViewing(null);
  }

  async function togglePin(note: Note) {
    // The VALUE, not a toggle of what this tab last rendered.
    const next = !note.is_pinned;
    const res = await setNotePinnedAction(note.id, next);
    if (!res.ok) return toastError(res.error);
    void refresh();
    if (viewing?.id === note.id) setViewing({ ...note, is_pinned: next });
  }

  async function duplicate(note: Note) {
    // Only the id: the copy is made from the note as the database has it.
    const res = await duplicateNoteAction(note.id);
    if (!res.ok) return toastError(res.error);
    success(t('notesModule.noteDuplicated'));
    void refresh();
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={error} onRetry={refresh} />;

  return (
    <div className="module-page">
      <PageHeader
        title={t('notes.notes')}
        description={t('notesModule.sharedFamilyNotesChecklistsIdeas')}
        action={
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-border bg-surface/60 px-3 py-2 focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 focus-within:ring-offset-bg">
              <Search className="h-3.5 w-3.5 text-muted" />
              <input value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder={t('notes.searchNotes')}
                className="w-28 bg-transparent text-sm placeholder:text-muted outline-none sm:w-40" />
              {search && <button aria-label={t('a11y.clearSearch')} onClick={() => setSearch('')}><X className="h-3.5 w-3.5 text-muted" /></button>}
            </div>
            <button aria-label={t(view === 'grid' ? 'a11y.listView' : 'a11y.gridView')} onClick={() => setView(v => v === 'grid' ? 'list' : 'grid')}
              className="rounded-xl border border-border p-2 text-muted hover:bg-elevated hover:text-fg transition">
              {view === 'grid' ? <List className="h-4 w-4" /> : <LayoutGrid className="h-4 w-4" />}
            </button>
            <AiInsight kind="notes" iconOnly />
            <Button onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> {t('notes.newNote')}</Button>
          </div>
        }
      />

      {/* Category tabs */}
      <div className="tab-bar">
        {QUICK_CATEGORIES.map((cat) => (
          <button key={cat.id} onClick={() => setActiveCategory(cat.id)}
            className={cn('tab-item', activeCategory === cat.id ? 'tab-item-active' : 'tab-item-inactive')}>
            <cat.icon className="h-3.5 w-3.5" />
            {cat.label}
            <span className="ml-1 text-xs font-normal">
              {cat.id === 'all' ? data.length : data.filter((n) => n.is_pinned).length}
            </span>
          </button>
        ))}
      </div>

      {filtered.length === 0 && data.length > 0 ? (
        // The family HAS notes; the search or the Pinned tab matched none of
        // them. "No notes yet" with an offer to write the first one was untrue.
        <EmptyState icon={Search} title={t('notes.noMatchingNotes')}
          description={t('notes.noMatchingNotesHint')} />
      ) : filtered.length === 0 ? (
        <EmptyState icon={StickyNote} title={t('notes.noNotesYet')}
          description={t('notesModule.createNotesChecklistsMeetingMinutes')}
          action={<Button onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> {t('notes.newNote')}</Button>} />
      ) : (
        <div className="space-y-5">
          {pinned.length > 0 && (
            <div>
              <h2 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-muted">
                <Pin className="h-3 w-3" /> {t('notes.pinned')}
              </h2>
              <NoteGroup notes={pinned} view={view} onOpen={setViewing} onTogglePin={togglePin} onDelete={remove} onDuplicate={duplicate} />
            </div>
          )}
          {rest.length > 0 && (
            <div>
              {pinned.length > 0 && <h2 className="mb-2.5 text-xs font-bold uppercase tracking-widest text-muted">{t('notes.notes')}</h2>}
              <NoteGroup notes={rest} view={view} onOpen={setViewing} onTogglePin={togglePin} onDelete={remove} onDuplicate={duplicate} />
            </div>
          )}
        </div>
      )}

      {/* Note viewer */}
      {viewing && (
        <Modal open onClose={() => setViewing(null)} title="">
          <div className="max-h-[70vh] overflow-y-auto -m-1">
            <div className="flex items-center justify-between mb-4">
              <div className="flex gap-1">
                <button aria-label={t(viewing.is_pinned ? 'a11y.unpin' : 'a11y.pin')} onClick={() => togglePin(viewing)} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-brand-text transition">
                  {viewing.is_pinned ? <PinOff className="h-4 w-4 text-brand-text" /> : <Pin className="h-4 w-4" />}
                </button>
                <button aria-label={t('a11y.copy')} onClick={() => duplicate(viewing)} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-fg transition">
                  <Copy className="h-4 w-4" />
                </button>
                <button onClick={() => { setEditing(viewing); setViewing(null); }}
                  className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted hover:bg-elevated hover:text-fg transition">
                  {t('notes.edit')}
                </button>
              </div>
              <button aria-label={t('a11y.delete')} onClick={async () => { if (await askConfirm({ title: t('notesModule.deleteThisNote'), body: t('confirm.cannotBeUndone') })) remove(viewing.id); }}
                className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-danger transition">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {viewing.title && <h2 className="mb-3 text-xl font-bold">{viewing.title}</h2>}
            {viewing.body && isChecklist(viewing.body)
              ? <div className="space-y-0.5">{renderChecklist(viewing.body)}</div>
              : <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted">{viewing.body}</p>}
            <p suppressHydrationWarning className="mt-6 text-xs text-muted">{t('notes.updated')} {fmtRelative(viewing.updated_at)}</p>
          </div>
        </Modal>
      )}

      {(addOpen || editing) && (
        <NoteModal
          note={editing}
          onClose={() => { setAddOpen(false); setEditing(null); }}
          onSaved={() => { void refresh(); }}
        />
      )}
    </div>
  );
}

function NoteGroup({ notes, view, onOpen, onTogglePin, onDelete, onDuplicate }: {
  notes: Note[]; view: 'grid' | 'list';
  onOpen: (n: Note) => void;
  onTogglePin: (n: Note) => void;
  onDelete: (id: string) => void;
  onDuplicate: (n: Note) => void;
}) {
  const { fmtRelative } = useFormat();
  const t = useTranslations();
  const askConfirm = useConfirm();
  if (view === 'list') {
    return (
      <div className="overflow-hidden rounded-2xl border border-border divide-y divide-border/50">
        {notes.map((note) => {
          const checklist = note.body && isChecklist(note.body);
          const checkCount = checklist ? note.body!.split('\n').filter((l) => /^\[x\]/i.test(l.trim())).length : 0;
          const totalCheck = checklist ? note.body!.split('\n').filter((l) => /^\[[ x]\]/i.test(l.trim())).length : 0;
          return (
            <div key={note.id} onClick={() => onOpen(note)}
              className="group flex cursor-pointer items-center gap-4 px-4 py-3 hover:bg-elevated/30 transition">
              {/* The row's onClick is a mouse convenience and stays. This button is
                  the control: a real <button> rather than role="button" on the row,
                  because the row holds the pin, copy and delete buttons and a role
                  with presentational children would tell assistive technology to
                  ignore them. It wraps the content region that was already the
                  visual target, so its accessible name is the note's title and
                  preview and nothing moves. */}
              <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(note); }}
                className="focus-ring flex-1 min-w-0 rounded text-left">
                <div className="flex items-center gap-2">
                  {checklist && <CheckSquare className="h-3.5 w-3.5 flex-shrink-0 text-success" />}
                  {/* A real button, so the keyboard can open the note; its click bubbles to the row (MAIN-F-D06). */}
                  <button type="button" className="block min-w-0 max-w-full truncate text-left text-sm font-semibold">{note.title ?? t('notes.untitled')}</button>
                  {note.is_pinned && <Pin className="h-3 w-3 flex-shrink-0 text-brand-text" />}
                </div>
                <p className="truncate text-xs text-muted">{note.body?.replace(/^\[[ x]\]\s*/gim, '').slice(0, 80)}</p>
              </button>
              {checklist && <span className="text-xs text-success">{checkCount}/{totalCheck}</span>}
              <span suppressHydrationWarning className="hidden text-xs text-muted sm:block">{fmtRelative(note.updated_at)}</span>
              <div className="flex gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 coarse:opacity-100 transition" onClick={(e) => e.stopPropagation()}>
                <button aria-label={t(note.is_pinned ? 'a11y.unpin' : 'a11y.pin')} onClick={() => onTogglePin(note)} className="rounded p-1.5 text-muted hover:text-brand-text">
                  {note.is_pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                </button>
                <button aria-label={t('a11y.copy')} onClick={() => onDuplicate(note)} className="rounded p-1.5 text-muted hover:text-fg"><Copy className="h-3.5 w-3.5" /></button>
                <button aria-label={t('a11y.delete')} onClick={async () => { if (await askConfirm({ title: t('notesModule.deleteThisNote'), body: t('confirm.cannotBeUndone') })) onDelete(note.id); }} className="rounded p-1.5 text-muted hover:text-danger">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {notes.map((note) => {
        // NOTHING EVER SETS THIS. `public.notes` (0002_tables.sql:357) has no
        // `color` column and no migration adds one, so this cast reads
        // `undefined` on every note and `noteColor` falls back to 'default'.
        // The cast is why the type checker never said so. The picker below is
        // therefore decorative: a family picks yellow, saves, and gets grey.
        // Wiring it up needs a migration, which is a decision, not a cleanup —
        // recorded in docs/SPEC_GAP_LEDGER.md §7 rather than half-fixed here.
        const color = noteColor((note as Record<string, unknown>).color as string);
        const checklist = note.body && isChecklist(note.body);
        const checkCount = checklist ? note.body!.split('\n').filter((l) => /^\[x\]/i.test(l.trim())).length : 0;
        const totalCheck = checklist ? note.body!.split('\n').filter((l) => /^\[[ x]\]/i.test(l.trim())).length : 0;
        return (
          // No role, tabIndex or key handler on the card: the button inside is
          // the keyboard control, as the comment below says. A merge had kept
          // both, so the card announced itself as one button and told assistive
          // technology to ignore the pin and delete buttons inside it (P-39).
          <div key={note.id} role="presentation" onClick={() => onOpen(note)}
            className={cn(
              'group relative flex min-h-[140px] cursor-pointer flex-col rounded-2xl border-2 p-4 transition hover:-translate-y-0.5 focus-ring',
              color.bg, color.ring,
            )}>
            {note.is_pinned && <Pin className="absolute right-3 top-3 h-3.5 w-3.5 text-brand-text" />}
            {/* Same reasoning as the list row: the card's footer holds the pin and
                delete buttons, so the card itself must not take role="button". The
                button wraps the title and the body preview — the region that was
                already the click target — so a titleless note is still named by its
                body text and no card gains a label it did not show before. */}
            <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(note); }}
              className="focus-ring flex flex-1 flex-col rounded text-left">
            {note.title && <p className="mb-2 pr-5 text-sm font-bold leading-tight">{note.title}</p>}
            {checklist ? (
              <div className="flex-1 space-y-0.5 overflow-hidden">
                {note.body!.split('\n').slice(0, 5).map((line, i) => {
                  const checked = /^\[x\]/i.test(line.trim());
                  const unchecked = /^\[ \]/.test(line.trim());
                  if (!checked && !unchecked) return null;
                  return (
                    <div key={i} className="flex items-center gap-1.5 text-xs">
                      {checked
                        ? <CheckSquare className="h-3 w-3 text-success flex-shrink-0" />
                        : <Square className="h-3 w-3 text-muted flex-shrink-0" />}
                      <span className={cn('truncate', checked && 'line-through text-muted')}>
                        {line.trim().replace(/^\[[ x]\]\s*/i, '')}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="flex-1 line-clamp-5 text-xs leading-relaxed text-muted">{note.body}</p>
            )}
            </button>
            <div className="mt-3 flex items-center justify-between border-t border-border/30 pt-2">
              <div suppressHydrationWarning className="flex items-center gap-1.5 text-[10px] text-muted">
                {checklist && <span className="text-success">{checkCount}/{totalCheck}</span>}
                <Clock className="h-2.5 w-2.5" />
                {fmtRelative(note.updated_at)}
              </div>
              <div className="flex gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 coarse:opacity-100 transition" onClick={(e) => e.stopPropagation()}>
                <button aria-label={t(note.is_pinned ? 'a11y.unpin' : 'a11y.pin')} onClick={() => onTogglePin(note)} className="rounded p-1.5 text-muted hover:text-brand-text">
                  {note.is_pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                </button>
                <button aria-label={t('a11y.delete')} onClick={async () => { if (await askConfirm({ title: t('notesModule.deleteThisNote'), body: t('confirm.cannotBeUndone') })) onDelete(note.id); }} className="rounded p-1.5 text-muted hover:text-danger">
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function NoteModal({ note, onClose, onSaved }: {
  note: Note | null;
  onClose: () => void; onSaved: () => void;
}) {
  const t = useTranslations();
  const a11yId = useId();
  const { success, error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  function close() {
    active.current = false;
    onClose();
  }
  // Local only, and it stays local: there is no `notes.color` column for the
  // save below to write it to. See the note on `noteColor` above.
  const [selectedColor, setSelectedColor] = useState((note as Record<string, unknown> | null)?.color as string ?? 'default');
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [bodyValue, setBodyValue] = useState(note?.body ?? '');
  // What the note held when this editor OPENED — captured once, so a newer copy
  // of the note arriving while the editor is open does not quietly become the
  // version this save is allowed to replace.
  const [base] = useState(() => (note ? { title: note.title ?? null, body: note.body ?? '' } : null));
  const [aiLoading, setAiLoading] = useState(false);
  const [insights, setInsights] = useState<NotesInsights | null>(null);

  function insertChecklistItem() {
    setBodyValue((v) => v + (v && !v.endsWith('\n') ? '\n' : '') + '[ ] ');
  }

  async function runAiAssist() {
    const content = bodyValue.trim();
    if (!content) return toastError('Write something first, then let AI help.');
    setAiLoading(true);
    setInsights(null);
    try {
      const res = await fetch('/api/ai/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      // A gateway's timeout page is not JSON. Left to throw, the parser's own
      // sentence ("Unexpected token '<' …") was what the family read.
      const json = (await res.json().catch(() => ({}))) as { insights?: NotesInsights; error?: string };
      if (!res.ok || !json.insights) throw new Error(json.error || t('notesModule.aiAssistFailed'));
      setInsights(json.insights);
    } catch (err) {
      toastError(describeDbError(err, t('notesModule.aiAssistFailed')));
    } finally {
      setAiLoading(false);
    }
  }

  function applyInsights() {
    if (!insights) return;
    setBodyValue((v) => (v.trimEnd() + formatInsightsForNote(insights)).trimStart());
    setInsights(null);
    success(t('notesModule.aiSummaryAddedToNote'));
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const title = String(form.get('title') ?? '').trim() || null;
    const body = bodyValue.trim() || null;
    if (!body && !title) return toastError(t('notesModule.noteMustHaveContent'));
    setLoading(true);
    try {
      const res = await saveNoteAction(note?.id ?? null, { title, body: body ?? '', ...(base ? { base } : {}) });
      if (!res.ok) {
        if (active.current) toastError(res.error);
        return;
      }
      if (active.current) {
        close();
        success(t(note ? 'notesModule.noteSaved' : 'notesModule.noteCreated'));
      }
      // A save already requested may commit after Cancel; still refresh it,
      // without letting that closed instance dismiss a newly opened draft.
      onSaved();
    } catch (err) {
      if (active.current) toastError(describeDbError(err, t('actions.couldNotSaveThatNote')));
    } finally {
      if (active.current) setLoading(false);
    }
  }

  const currentColor = NOTE_COLORS.find((c) => c.id === selectedColor) ?? NOTE_COLORS[0];

  return (
    <Modal open onClose={close} title={note ? t('dialogTitle.editNote') : t('dialogTitle.newNote')}>
      <form onSubmit={onSubmit} className="space-y-4">
        {/* Color picker */}
        <div className="flex items-center gap-2">
          <div role="group" aria-label={t('notes.colorLabel')} className={cn('flex flex-1 flex-wrap gap-1.5 rounded-xl p-2', currentColor.bg)}>
            {COLOR_SWATCHES.map((c) => (
              <button key={c.id} type="button" onClick={() => setSelectedColor(c.id)} aria-label={t(c.labelKey)} aria-pressed={selectedColor === c.id}
                className={cn(
                  'h-5 w-5 rounded-full transition hover:scale-110 coarse:min-h-11 coarse:min-w-11',
                  c.swatch,
                  selectedColor === c.id && 'ring-2 ring-white ring-offset-1 scale-110',
                )} />
            ))}
          </div>
        </div>

        <Field label={t('notes.titleOptional')}>
          {(id) => (
            <Input id={id} name="title" defaultValue={note?.title ?? ''}
              placeholder={t('notes.noteTitle')} autoFocus={!note} />
          )}
        </Field>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor={`${a11yId}-content`} className="text-sm font-medium">{t('notes.content')}</label>
            <div className="flex items-center gap-1">
              <button type="button" onClick={insertChecklistItem}
                className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted hover:bg-elevated hover:text-fg transition">
                <CheckSquare className="h-3 w-3" /> {t('notes.addChecklistItem')}
              </button>
              <button type="button" onClick={runAiAssist} disabled={aiLoading}
                className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-text hover:bg-brand/10 transition disabled:opacity-50">
                <Sparkles className={cn('h-3 w-3', aiLoading && 'animate-pulse')} />
                {aiLoading ? 'Thinking…' : 'AI Assist'}
              </button>
            </div>
          </div>
          <Textarea
            id={`${a11yId}-content`}
            value={bodyValue}
            onChange={(e) => setBodyValue(e.target.value)}
            placeholder={t('notes.contentPlaceholder')}
            className="min-h-[200px] font-mono text-sm"
            autoFocus={!!note} />

          {insights && (
            <div className="mt-3 rounded-xl border border-brand/30 bg-brand/5 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-brand-text">
                  <Sparkles className="h-3.5 w-3.5" /> {t('notes.aiSummary')}
                </span>
                <button type="button" aria-label={t('a11y.close')} onClick={() => setInsights(null)} className="text-muted hover:text-fg">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {insights.summary && <p className="text-sm leading-relaxed">{insights.summary}</p>}
              {insights.actionItems.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {insights.actionItems.map((item, i) => (
                    <li key={i} className="flex items-start gap-1.5 text-xs text-muted">
                      <Square className="mt-0.5 h-3 w-3 flex-shrink-0" /> {item}
                    </li>
                  ))}
                </ul>
              )}
              {insights.tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {insights.tags.map((tag) => (
                    <span key={tag} className="rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-medium text-brand-text">#{tag}</span>
                  ))}
                </div>
              )}
              <div className="mt-3 flex justify-end">
                <button type="button" onClick={applyInsights}
                  className="rounded-lg bg-brand px-3 py-1 text-xs font-semibold text-white hover:brightness-95 transition">
                  {t('notes.addToNote')}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={close}>{t('notes.cancel')}</Button>
          <Button type="submit" loading={loading}>{note ? 'Save' : 'Create Note'}</Button>
        </div>
      </form>
    </Modal>
  );
}
