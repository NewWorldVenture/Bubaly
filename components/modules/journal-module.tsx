'use client';

// Personal Journal — private reflection + growth. Dated entries with a mood, an
// AI/evergreen reflection prompt, and hands-free Voice Capture in the composer.
// 100% Supabase-wired via `journal_entries`, scoped to the signed-in member.
import { useEffect, useMemo, useState, useId } from 'react';
import {
  BookHeart, Plus, Trash2, Pencil, X, Sparkles, Mic, MicOff, Quote,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Textarea } from '@/components/ui/input';
import { SkeletonList, EmptyState, ErrorState } from '@/components/ui/states';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import { promptOfTheDay } from '@/lib/journal/prompts';
import { useSpeechRecognition } from '@/lib/hooks/use-speech-recognition';
import { appendTranscript } from '@/lib/voice/transcript';
import { useTranslations } from '@/components/i18n/locale-provider';

type Entry = Tables<'journal_entries'>;
type Mood = NonNullable<Entry['mood']>;

const MOODS: { id: Mood; emoji: string; labelKey: string }[] = [
  { id: 'great', emoji: '😄', labelKey: 'journalModule.mood.great' },
  { id: 'good', emoji: '🙂', labelKey: 'journalModule.mood.good' },
  { id: 'okay', emoji: '😐', labelKey: 'journalModule.mood.okay' },
  { id: 'low', emoji: '😔', labelKey: 'journalModule.mood.low' },
  { id: 'stressed', emoji: '😣', labelKey: 'journalModule.mood.stressed' },
];
const moodOf = (id: string | null) => MOODS.find((m) => m.id === id);

export function JournalModule() {
  const { fmtDate } = useFormat();
  const t = useTranslations();
  const { familyId, userId, selfMember } = useApp();
  const memberId = selfMember?.id ?? null;
  const { success, error: toastError } = useToast();
  const [composer, setComposer] = useState<{ entry: Entry | null; prompt: string | null } | null>(null);

  const { data, loading, error, refresh } = useRealtimeQuery<Entry>({
    table: 'journal_entries',
    familyId,
    deps: [familyId, memberId],
    fetcher: (supabase) =>
      supabase.from('journal_entries').select('*').eq('family_id', familyId)
        .eq('member_id', memberId ?? '').order('entry_date', { ascending: false }).order('created_at', { ascending: false }),
  });

  async function remove(id: string) {
    const supabase = createClient();
    // RLS filters a DELETE rather than refusing it, so without `.select('id')`
    // a row this member may not remove returns `error: null` and the module
    // reports success over a record that is still there.
    // 0437: a journal is the one thing nobody else writes, so a blocked delete
    // here is the expected outcome for anyone but its author.
    const { data, error: delErr } = await supabase.from('journal_entries').delete()
      .eq('id', id).eq('family_id', familyId).select('id');
    if (delErr) return toastError(describeDbError(delErr));
    if (wroteNoRows(data)) return toastError(t('errors.thatChangeWasNotSaved'));
    success(t('journalModule.entryDeleted'));
    void refresh();
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={error} onRetry={refresh} />;

  return (
    <div className="module-page">
      <PageHeader
        title={t('journal.journal')}
        description={t('journalModule.aPrivateSpaceToReflect')}
        action={<Button onClick={() => setComposer({ entry: null, prompt: null })}><Plus className="h-4 w-4" /> {t('journal.newEntry')}</Button>}
      />

      <PromptCard onWrite={(prompt) => setComposer({ entry: null, prompt })} />

      {data.length === 0 ? (
        <EmptyState icon={BookHeart} title={t('journal.yourJournalIsEmpty')}
          description={t('journalModule.reflectionBuildsSelfAwarenessStart')}
          action={<Button onClick={() => setComposer({ entry: null, prompt: null })}><Plus className="h-4 w-4" /> {t('journal.writeYourFirstEntry')}</Button>} />
      ) : (
        <div className="space-y-3">
          {data.map((e) => {
            const m = moodOf(e.mood);
            return (
              <div key={e.id} className="group rounded-2xl border border-border bg-surface/40 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {m && <span className="text-lg" title={t(m.labelKey)}>{m.emoji}</span>}
                    <div>
                      <p className="text-sm font-semibold">{e.title || fmtDate(e.entry_date)}</p>
                      <p className="text-[11px] text-muted">{fmtDate(e.entry_date)}</p>
                    </div>
                  </div>
                  <div className="flex gap-0.5 opacity-100 sm:opacity-0 transition sm:group-hover:opacity-100 focus-within:opacity-100 coarse:opacity-100">
                    <button aria-label={t('a11y.edit')} onClick={() => setComposer({ entry: e, prompt: e.prompt })} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-fg"><Pencil className="h-3.5 w-3.5" /></button>
                    <button aria-label={t('a11y.delete')} onClick={() => { if (confirm(t('journalModule.deleteThisEntry'))) remove(e.id); }} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-danger"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                </div>
                {e.prompt && (
                  <p className="mt-2 flex items-start gap-1.5 text-xs italic text-muted">
                    <Quote className="mt-0.5 h-3 w-3 flex-shrink-0" /> {e.prompt}
                  </p>
                )}
                {e.body && <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{e.body}</p>}
              </div>
            );
          })}
        </div>
      )}

      {composer && (
        <EntryModal entry={composer.entry} initialPrompt={composer.prompt}
          familyId={familyId} userId={userId} memberId={memberId}
          onClose={() => setComposer(null)}
          onSaved={() => { setComposer(null); void refresh(); }} />
      )}
    </div>
  );
}

function PromptCard({ onWrite }: { onWrite: (prompt: string) => void }) {
  const t = useTranslations();
  const { error: toastError, toast } = useToast();
  const { timeZone } = useFamilyClock();
  const [prompt, setPrompt] = useState(() => promptOfTheDay(new Date(), timeZone));
  const [loading, setLoading] = useState(false);

  async function personalize() {
    setLoading(true);
    try {
      const res = await fetch('/api/ai/journal', { method: 'POST' });
      const json = (await res.json()) as { prompt?: string; error?: string; source?: 'ai' | 'evergreen' };
      if (!res.ok || !json.prompt) throw new Error(json.error || t('journalModule.couldNotGetAPrompt'));
      setPrompt(json.prompt);
      // The route answers the prompt of the day when it could not personalise
      // one (no AI, a failed read, an empty reply). Said, so the button is not
      // a spinner that changes nothing.
      if (json.source === 'evergreen') toast(t('journalModule.personalizingIsUnavailableRightNow'), 'info');
    } catch (err) {
      toastError(describeDbError(err, t('journalModule.couldNotGetAPrompt')));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mb-5 rounded-2xl border border-brand/20 bg-gradient-to-br from-brand/10 to-violet-500/5 p-5">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-brand-text">
        <Sparkles className="h-3.5 w-3.5" /> {t('journal.todayAposSReflection')}
      </div>
      <p className="mt-2 text-base font-semibold leading-relaxed">{prompt}</p>
      <div className="mt-3 flex items-center gap-2">
        <Button onClick={() => onWrite(prompt)}><Pencil className="h-4 w-4" /> {t('journal.writeAboutThis')}</Button>
        <Button variant="ghost" onClick={personalize} loading={loading}>
          <Sparkles className="h-4 w-4" /> {t('journal.personalize')}
        </Button>
      </div>
    </div>
  );
}

function EntryModal({ entry, initialPrompt, familyId, userId, memberId, onClose, onSaved }: {
  entry: Entry | null; initialPrompt: string | null;
  familyId: string; userId: string; memberId: string | null;
  onClose: () => void; onSaved: () => void;
}) {
  const a11yId = useId();
  const t = useTranslations();
  const clock = useFamilyClock();
  const { success, error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const [mood, setMood] = useState<Mood | null>(entry?.mood ?? null);
  const [body, setBody] = useState(entry?.body ?? '');
  const speech = useSpeechRecognition();

  // Fold finalized speech into the body as it arrives.
  const lastTranscript = useMemo(() => speech.transcript, [speech.transcript]);
  function toggleMic() {
    if (speech.listening) {
      speech.stop();
      if (lastTranscript) { setBody((b) => appendTranscript(b, lastTranscript)); speech.reset(); }
    } else {
      speech.reset();
      speech.start();
    }
  }

  // The browser ends a recognition by itself after a pause, with no tap on
  // Stop. What it heard was shown only while listening, so those words left the
  // screen and were dropped by the next "Speak". Fold them in when it ends.
  const { listening, transcript: heard, reset: resetSpeech } = speech;
  useEffect(() => {
    if (listening || !heard) return;
    setBody((b) => appendTranscript(b, heard));
    resetSpeech();
  }, [listening, heard, resetSpeech]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Saved while the microphone is still on: the words heard so far are part
    // of the entry. `setBody` alone only reaches the NEXT render, so the save
    // below wrote the typed text without them (or refused an entry that was
    // only dictated as empty).
    let draft = body;
    if (speech.transcript) {
      draft = appendTranscript(body, speech.transcript);
      setBody(draft);
      if (speech.listening) speech.stop();
      speech.reset();
    }
    const form = new FormData(e.currentTarget);
    const title = String(form.get('title') ?? '').trim() || null;
    const finalBody = draft.trim();
    if (!finalBody && !title) return toastError(t('journalModule.writeSomethingFirst'));
    setLoading(true);
    const supabase = createClient();
    const patch = { title, body: finalBody, mood, prompt: initialPrompt };
    // RLS FILTERS an UPDATE rather than refusing it, so a row the caller may
    // not rewrite comes back `error: null` with nothing changed. See
    // 0437 makes a journal nobody
    // else's, and tests/a-filtered-delete-is-not-a-deletion.test.ts: the `family_id`
    // predicate bounds the write to one household and `.select('id')` makes
    // the empty result an answer. An INSERT needs neither — RLS refuses one
    // with an error instead of filtering it away.
    const { data, error: saveErr } = entry
      ? await supabase.from('journal_entries').update(patch).eq('id', entry.id).eq('family_id', familyId).select('id')
      // Dated on the FAMILY's day. Left to the column default (`current_date`,
      // the database session's day: UTC) an entry written at 6pm in California
      // was filed under tomorrow, and the edit form cannot change it.
      : await supabase.from('journal_entries').insert({ family_id: familyId, member_id: memberId, created_by: userId, entry_date: clock.todayKey(), ...patch }).select('id');
    setLoading(false);
    if (saveErr) return toastError(describeDbError(saveErr));
    if (wroteNoRows(data)) return toastError(t('errors.thatChangeWasNotSaved'));
    success(entry ? t('journalModule.entrySaved') : t('journalModule.entryAdded'));
    onSaved();
  }

  return (
    <Modal open onClose={onClose} title={entry ? t('dialogTitle.editEntry') : t('dialogTitle.newEntry')}>
      <form onSubmit={onSubmit} className="space-y-4">
        {initialPrompt && (
          <p className="flex items-start gap-1.5 rounded-xl bg-surface/60 p-3 text-sm italic text-muted">
            <Quote className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-brand-text" /> {initialPrompt}
          </p>
        )}

        <div>
          <span id={`${a11yId}-f1`} className="mb-1.5 block text-sm font-medium">{t('journal.howAreYouFeeling')}</span>
          <div role="group" aria-labelledby={`${a11yId}-f1`} className="flex gap-2">
            {MOODS.map((m) => (
              <button key={m.id} type="button" onClick={() => setMood(mood === m.id ? null : m.id)}
                className={cn('flex flex-1 flex-col items-center gap-1 rounded-xl border-2 py-2 text-xs transition',
                  mood === m.id ? 'border-brand bg-brand/10' : 'border-border text-muted hover:border-brand/40')}>
                <span className="text-xl">{m.emoji}</span>{t(m.labelKey)}
              </button>
            ))}
          </div>
        </div>

        <Field label={t('journal.titleOptional')}>
          {(id) => <Input id={id} name="title" defaultValue={entry?.title ?? ''} placeholder={t('journal.aLineToRememberThisBy')} />}
        </Field>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor={`${a11yId}-entry`} className="text-sm font-medium">{t('journal.yourEntry')}</label>
            {speech.supported && (
              <button type="button" onClick={toggleMic}
                className={cn('flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition',
                  speech.listening ? 'bg-rose-500/10 text-rose-500' : 'text-brand-text hover:bg-brand/10')}>
                {speech.listening ? <><MicOff className="h-3 w-3" /> {t('journal.stop')}</> : <><Mic className="h-3 w-3" /> {t('journal.speak')}</>}
              </button>
            )}
          </div>
          <Textarea id={`${a11yId}-entry`} value={body} onChange={(e) => setBody(e.target.value)}
            placeholder={t('journal.letItOutWriteFreelyNo')} className="min-h-[200px]" autoFocus />
          {speech.listening && <p className="mt-1 text-xs text-rose-500">Listening… {speech.transcript}</p>}
          {speech.error && <p className="mt-1 text-xs text-danger">{speech.error}</p>}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('journal.cancel')}</Button>
          <Button type="submit" loading={loading}>{entry ? 'Save' : 'Add Entry'}</Button>
        </div>
      </form>
    </Modal>
  );
}
