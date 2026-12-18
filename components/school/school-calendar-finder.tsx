'use client';

// "Add a school calendar": the parent gives the school's website (or pastes a
// calendar link), Bubaly lists the calendars that page publishes, and the
// parent ticks which to subscribe to and which child each is for. The finding
// and the subscribing happen on the server (app/(app)/dashboard/school/
// calendar-actions.ts); this panel only asks and shows. Parents and adults see
// it — the same rule the actions enforce.
import { useEffect, useRef, useState } from 'react';
import { CalendarPlus, Check, Search } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { usePlural, useTranslations } from '@/components/i18n/locale-provider';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { isManager } from '@/lib/constants/roles';
import {
  findSchoolCalendarsAction, subscribeSchoolCalendarsAction,
  type FindSchoolCalendarsResult, type SubscribeSchoolCalendarsResult,
} from '@/app/(app)/dashboard/school/calendar-actions';

type Found = Extract<FindSchoolCalendarsResult, { status: 'found' }>['calendars'][number];
type Stage =
  | { kind: 'idle' }
  | { kind: 'found'; calendars: Found[] }
  | { kind: 'none' }
  | { kind: 'error'; message: string }
  | { kind: 'done'; result: Extract<SubscribeSchoolCalendarsResult, { ok: true }> };

export function SchoolCalendarFinder() {
  const { role, members } = useApp();
  if (!isManager(role)) return null;
  return <FinderPanel students={members.filter((m) => (m.role === 'child' || m.role === 'teen') && m.is_active !== false)} />;
}

function FinderPanel({ students }: { students: Array<{ id: string; display_name: string | null }> }) {
  const t = useTranslations();
  const plural = usePlural();
  const { error: toastError } = useToast();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const [address, setAddress] = useState('');
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState<'finding' | 'adding' | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [forChildren, setForChildren] = useState<Set<string>>(new Set());

  async function find(value: string) {
    if (!value.trim() || busy) return;
    setBusy('finding');
    try {
      const res = await findSchoolCalendarsAction({ url: value });
      if (!alive.current) return;
      if (!res.ok) { setStage({ kind: 'error', message: res.error }); return; }
      if (res.status === 'none') { setStage({ kind: 'none' }); return; }
      setStage({ kind: 'found', calendars: res.calendars });
      setPicked(new Set(res.calendars.map((c) => c.url)));
    } catch {
      if (alive.current) setStage({ kind: 'error', message: t('schoolCalendars.unreachable') });
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function subscribe(calendars: Found[]) {
    const chosen = calendars.filter((c) => picked.has(c.url));
    if (!chosen.length || busy) return;
    setBusy('adding');
    try {
      const res = await subscribeSchoolCalendarsAction({
        calendars: chosen.map((c) => ({ url: c.url, name: displayName(c) })),
        memberIds: [...forChildren],
      });
      if (!alive.current) return;
      if (!res.ok) { toastError(res.error); return; }
      setStage({ kind: 'done', result: res });
    } catch {
      if (alive.current) toastError(t('errors.thatChangeWasNotSaved'));
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  const kindLabel: Record<Found['kind'], string> = {
    ics: t('schoolCalendars.kindIcs'),
    google: t('schoolCalendars.kindGoogle'),
    outlook: t('schoolCalendars.kindOutlook'),
  };

  function displayName(c: Found): string {
    return c.name ?? c.label ?? t('schoolCalendars.defaultName');
  }

  function toggle(set: Set<string>, value: string, apply: (next: Set<string>) => void) {
    const next = new Set(set);
    if (next.has(value)) next.delete(value); else next.add(value);
    apply(next);
  }

  function reset() {
    setStage({ kind: 'idle' });
    setAddress('');
    setPasted('');
    setPicked(new Set());
    setForChildren(new Set());
  }

  return (
    <section aria-labelledby="school-calendar-finder-title" className="mt-5 rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-500/15 text-violet-400" aria-hidden>
          <CalendarPlus className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="school-calendar-finder-title" className="text-base font-semibold">{t('schoolCalendars.title')}</h2>
          <p className="mt-0.5 text-sm text-muted">{t('schoolCalendars.intro')}</p>
        </div>
      </div>

      {stage.kind === 'done' ? (
        <div className="mt-4 space-y-2" role="status">
          {stage.result.added.map((a, i) => (
            <p key={`${a.name}-${i}`} className="flex items-center gap-2 text-sm">
              <Check className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
              {a.already
                ? t('schoolCalendars.alreadyAdded', { name: a.name })
                : a.imported != null
                  ? plural('schoolCalendars.addedWithEvents', a.imported, { name: a.name })
                  : t('schoolCalendars.added', { name: a.name })}
            </p>
          ))}
          {stage.result.failed.map((f, i) => (
            <p key={`${f.name}-${i}`} className="text-sm text-danger">{t('schoolCalendars.couldNotAdd', { name: f.name, error: f.error })}</p>
          ))}
          <p className="text-xs text-muted">{t('schoolCalendars.whereTheyShow')}</p>
          <Button variant="outline" size="sm" onClick={reset}>{t('schoolCalendars.addAnother')}</Button>
        </div>
      ) : (
        <>
          <form className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); void find(address); }}>
            <div className="min-w-0 flex-1">
              <Field label={t('schoolCalendars.websiteLabel')} hint={t('schoolCalendars.websiteHint')}>
                {(id) => (
                  <Input id={id} type="text" inputMode="url" autoComplete="url" value={address}
                    onChange={(e) => setAddress(e.target.value)} placeholder={t('schoolCalendars.websitePlaceholder')} />
                )}
              </Field>
            </div>
            <Button type="submit" loading={busy === 'finding'} disabled={!address.trim() || busy !== null}>
              <Search className="h-4 w-4" aria-hidden /> {t('schoolCalendars.find')}
            </Button>
          </form>

          {stage.kind === 'error' && <p className="mt-3 text-sm text-danger" role="alert">{stage.message}</p>}

          {stage.kind === 'none' && (
            <div className="mt-4 space-y-3 rounded-xl border border-border bg-surface/40 p-3" role="status">
              <p className="text-sm">{t('schoolCalendars.noneFound')}</p>
              <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); void find(pasted); }}>
                <div className="min-w-0 flex-1">
                  <Field label={t('schoolCalendars.pasteLabel')} hint={t('schoolCalendars.pasteHint')}>
                    {(id) => (
                      <Input id={id} type="text" inputMode="url" value={pasted}
                        onChange={(e) => setPasted(e.target.value)} placeholder={t('schoolCalendars.pastePlaceholder')} />
                    )}
                  </Field>
                </div>
                <Button type="submit" variant="secondary" loading={busy === 'finding'} disabled={!pasted.trim() || busy !== null}>
                  {t('schoolCalendars.checkLink')}
                </Button>
              </form>
            </div>
          )}

          {stage.kind === 'found' && (
            <div className="mt-4 space-y-4">
              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">{plural('schoolCalendars.foundCount', stage.calendars.length)}</legend>
                {stage.calendars.map((c) => (
                  <label key={c.url} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border p-3 hover:bg-elevated">
                    <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-border" checked={picked.has(c.url)}
                      onChange={() => toggle(picked, c.url, setPicked)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{displayName(c)}</span>
                      <span className="block text-xs text-muted">
                        {c.upcoming == null ? t('schoolCalendars.couldNotCount') : plural('schoolCalendars.upcomingEvents', c.upcoming)}
                        {' · '}{kindLabel[c.kind]}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>

              {students.length > 0 && (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-semibold">{t('schoolCalendars.forWhichChild')}</legend>
                  <div className="flex flex-wrap gap-2">
                    {students.map((s) => (
                      <label key={s.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border px-3 text-sm hover:bg-elevated">
                        <input type="checkbox" className="h-4 w-4 rounded border-border" checked={forChildren.has(s.id)}
                          onChange={() => toggle(forChildren, s.id, setForChildren)} />
                        {s.display_name ?? t('schoolCalendars.unnamedChild')}
                      </label>
                    ))}
                  </div>
                  <p className="text-xs text-muted">{t('schoolCalendars.forWhichChildHint')}</p>
                </fieldset>
              )}

              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void subscribe(stage.calendars)} loading={busy === 'adding'} disabled={picked.size === 0 || busy !== null}>
                  {plural('schoolCalendars.subscribe', picked.size)}
                </Button>
                <Button variant="ghost" onClick={reset} disabled={busy !== null}>{t('schoolCalendars.startOver')}</Button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
