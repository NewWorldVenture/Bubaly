'use client';

import { useEffect, useRef, useState } from 'react';
import { Sparkles, Send, Wand2, RefreshCw } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';
import { TripConfirmationImport } from '@/components/vacations/trip-confirmation-import';
import { useTranslations } from '@/components/i18n/locale-provider';

type Msg = { role: 'user' | 'assistant'; content: string };

const QUICK = [
  'Build a day-by-day itinerary for this trip',
  'Suggest family-friendly restaurants near our hotel',
  'What rainy-day activities do you recommend?',
  'Help us stay within budget',
];

export function TripConcierge({ vacationId }: { vacationId: string }) {
  const t = useTranslations();
  const { familyId } = useApp();
  const { success, error: toastError } = useToast();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  // A failed history read is NOT "no conversation yet": sending then would start
  // a second conversation beside the one that failed to load, and the first
  // would look lost. So sending waits until the history is known.
  const [loadFailed, setLoadFailed] = useState(false);
  // Nor is a history still loading: a question sent before it answers would
  // carry no conversation id (so the route starts a second conversation) and
  // the history landing afterwards would replace it on screen.
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [building, setBuilding] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Switching trips must not show the previous trip's conversation when its
    // read lands second (MAIN-F-D09).
    let active = true;
    // And a trip with no conversation yet starts empty, not showing the last one.
    setConversationId(null);
    setMessages([]);
    setLoaded(false);
    (async () => {
      const sb = createClient();
      const { data: convo, error: convoError } = await sb.from('vacation_ai_conversations').select('id').eq('family_id', familyId).eq('vacation_id', vacationId).order('updated_at', { ascending: false }).limit(1).maybeSingle();
      if (!active) return;
      if (convoError) { setLoadFailed(true); return; }
      if (convo) {
        setConversationId(convo.id);
        const { data: msgs, error: msgsError } = await sb.from('vacation_ai_messages').select('role, content').eq('conversation_id', convo.id).order('created_at', { ascending: true });
        if (!active) return;
        if (msgsError) { setLoadFailed(true); return; }
        setMessages((msgs ?? []).filter((m) => m.role === 'user' || m.role === 'assistant') as Msg[]);
      }
      setLoaded(true);
    })();
    return () => { active = false; };
  }, [familyId, vacationId]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  // `typed`: the question came from the box, so a failure puts it back there
  // rather than losing what the family wrote.
  async function send(text: string, typed = false) {
    if (!text.trim() || !loaded || busy || loadFailed) return;
    setBusy(true);
    setMessages((m) => [...m, { role: 'user', content: text }]);
    setInput('');
    try {
      const res = await fetch('/api/vacations/ai', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'concierge', vacationId, conversationId, message: text }) });
      const data = await res.json();
      if (!res.ok) { toastError(data.error || 'Failed'); setMessages((m) => m.slice(0, -1)); if (typed) setInput((current) => current || text); }
      else { setConversationId(data.conversationId); setMessages((m) => [...m, { role: 'assistant', content: data.reply }]); }
    } catch { toastError(t('tripConcierge.networkError')); setMessages((m) => m.slice(0, -1)); if (typed) setInput((current) => current || text); }
    setBusy(false);
  }

  async function autoBuild(rebuild = false) {
    setBuilding(true);
    try {
      const res = await fetch('/api/vacations/ai', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'build', vacationId, ...(rebuild ? { rebuild: true } : {}) }) });
      const data = await res.json();
      // The route refuses to stack a second plan on a trip that has one (409);
      // a person decides. It says whether a rebuild would REPLACE anything:
      // only rows the builder stamped can be taken away, so a plan written by
      // hand or by an older build is added alongside, and the question says so
      // rather than promising a replacement that will not happen. A 409 to the
      // rebuild itself (another tab got there first) is an error, not a prompt.
      if (res.status === 409 && !rebuild && data.code === 'has_plan') {
        const question = data.replaces === true ? t('tripConcierge.rebuildExistingPlan') : t('tripConcierge.addAlongsideExistingPlan');
        if (confirm(question)) return await autoBuild(true);
        return;
      }
      if (!res.ok) toastError(data.error || 'Build failed');
      else success(t('trips.conciergeAdded', { activities: data.added.activities, items: data.added.items, budget: data.added.budget, packing: data.added.packing }));
    } catch { toastError(t('tripConcierge.networkError')); }
    finally { setBuilding(false); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Sparkles className="h-5 w-5 text-brand-text" /> {t('tripConcierge.aiVacationConcierge')}</h2>
        <Button size="sm" variant="secondary" onClick={() => void autoBuild()} loading={building}><Wand2 className="h-4 w-4" /> {t('tripConcierge.autoBuildTrip')}</Button>
      </div>

      <TripConfirmationImport vacationId={vacationId} />

      <div className="rounded-2xl border border-border bg-surface/40 p-4">
        {loadFailed ? (
          <p role="alert" className="py-6 text-center text-sm text-danger">{t('tripConcierge.couldNotLoadConversation')}</p>
        ) : messages.length === 0 ? (
          <div className="py-6 text-center">
            <Sparkles className="mx-auto h-8 w-8 text-brand-text/60" />
            <p className="mt-2 text-sm text-muted">{t('tripConcierge.yourPersonalTravelAgentAskAnything')}</p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {QUICK.map((q) => <button key={q} type="button" onClick={() => send(q)} disabled={!loaded} className="rounded-xl border border-border bg-elevated/40 p-3 text-left text-sm hover:border-brand/40 disabled:opacity-60">{q}</button>)}
            </div>
          </div>
        ) : (
          <div className="max-h-[55vh] space-y-3 overflow-y-auto">
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm ${m.role === 'user' ? 'bg-brand text-brand-fg' : 'bg-elevated text-fg'}`}>{m.content}</div>
              </div>
            ))}
            {busy && <div className="flex justify-start"><div className="rounded-2xl bg-elevated px-3.5 py-2.5 text-sm text-muted"><RefreshCw className="inline h-3.5 w-3.5 animate-spin" /> Thinking…</div></div>}
            <div ref={endRef} />
          </div>
        )}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); send(input, true); }} className="flex items-center gap-2">
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={t('tripConcierge.askYourConcierge')} disabled={busy || loadFailed || !loaded}
          className="h-11 flex-1 rounded-xl border border-border bg-surface/60 px-4 text-sm focus-ring" />
        <Button type="submit" size="icon" loading={busy} disabled={!input.trim() || loadFailed || !loaded} aria-label={t('a11y.send')}><Send className="h-4 w-4" aria-hidden /></Button>
      </form>
    </div>
  );
}
