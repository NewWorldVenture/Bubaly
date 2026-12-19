'use client';

// The medicine check-in, both sides:
//
//   the person checked on (or a parent, for a child or teen) sees requests,
//   turns sharing on for the one person who asked, turns it off any time, and
//   sees every check that was answered;
//
//   the asker asks a linked family for permission, then checks, and sees
//   "taken", "not yet", "not known yet" or "not shared".
//
// Only "taken today: yes or not yet" ever crosses. Never the medicine, the
// dose, the time or the reason, and the consent copy says so in those words.

import { useState } from 'react';
import { HeartPulse, ShieldCheck } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { useConfirm } from '@/components/ui/confirm';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import {
  askCareCheckinAction, grantCareCheckinAction, requestCareAccessAction, revokeCareCheckinAction,
  type CareAskingView, type CareGrantView, type CareLogView, type CareRequestView, type KinMemberOption,
  type KinViewer, type LinkedFamilyOption,
} from '@/lib/family-os/kin/actions';
import { CARE_ANSWER } from './labels';
import { useKinStep } from './use-kin-step';

export type CarePanelProps = {
  viewer: KinViewer;
  linked: LinkedFamilyOption[];
  decideFor: KinMemberOption[];
  requests: CareRequestView[];
  given: CareGrantView[];
  log: CareLogView[];
  asking: CareAskingView[];
};

function WhatIsShared() {
  const t = useTranslations();
  return (
    <Card className="border-brand/30">
      <CardHeader>
        <CardTitle>{t('linkedFamilies.careWhatTitle')}</CardTitle>
        <ShieldCheck className="h-5 w-5 shrink-0 text-brand-text" aria-hidden />
      </CardHeader>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        <li>{t('linkedFamilies.careWhatOnly')}</li>
        <li>{t('linkedFamilies.careWhatNever')}</li>
        <li>{t('linkedFamilies.careWhatWho')}</li>
        <li>{t('linkedFamilies.careWhatStop')}</li>
        <li>{t('linkedFamilies.careWhatLog')}</li>
      </ul>
    </Card>
  );
}

function RequestRow({ request, decideFor }: { request: CareRequestView; decideFor: KinMemberOption[] }) {
  const t = useTranslations();
  const { fmtTimeAgo } = useFormat();
  const confirm = useConfirm();
  const { pending, run } = useKinStep();
  const [subject, setSubject] = useState(decideFor[0]?.id ?? '');
  const subjectName = decideFor.find((m) => m.id === subject)?.name ?? '';

  const grant = async () => {
    if (!(await confirm({
      title: t('linkedFamilies.grantTitle', { asker: request.askerName, name: subjectName }),
      body: t('linkedFamilies.grantBody', { asker: request.askerName }),
      confirmLabel: t('linkedFamilies.turnOn'), destructive: false,
    }))) return;
    run(() => grantCareCheckinAction(request.id, subject), { success: t('linkedFamilies.grantOn', { asker: request.askerName }) });
  };

  return (
    <li className="space-y-3 rounded-xl border border-border p-3">
      <p className="text-sm">{t('linkedFamilies.requestLine', { asker: request.askerName, from: request.from, ref: request.subjectRef })}</p>
      <p className="text-xs text-muted" suppressHydrationWarning>{fmtTimeAgo(request.at)}</p>
      {decideFor.length === 0 ? <p className="text-xs text-muted">{t('linkedFamilies.onlyThePerson')}</p> : (
        <div className="flex flex-wrap items-end gap-2">
          {decideFor.length > 1 && (
            <Field label={t('linkedFamilies.whoIsItAbout')}>
              {(id, c) => (
                <Select {...c} id={id} value={subject} onChange={(e) => setSubject(e.target.value)}>
                  {decideFor.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              )}
            </Field>
          )}
          <Button type="button" size="sm" loading={pending} disabled={!subject} onClick={grant}>
            {t('linkedFamilies.turnOnFor', { asker: request.askerName })}
          </Button>
        </div>
      )}
      <p className="text-xs text-muted">{t('linkedFamilies.requestIgnore')}</p>
    </li>
  );
}

function GivenRow({ grant }: { grant: CareGrantView }) {
  const t = useTranslations();
  const { fmtDate } = useFormat();
  const confirm = useConfirm();
  const { pending, run } = useKinStep();
  const askers = grant.askerNames.length ? grant.askerNames.join(', ') : grant.from;
  const stop = async () => {
    if (!(await confirm({ title: t('linkedFamilies.stopTitle', { name: grant.subjectName }), body: t('linkedFamilies.stopBody', { askers }), confirmLabel: t('linkedFamilies.stopSharing') }))) return;
    run(() => revokeCareCheckinAction(grant.id), { success: t('linkedFamilies.sharingStopped') });
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
      <div className="min-w-0">
        <p className="text-sm">{t('linkedFamilies.grantLine', { askers, from: grant.from, name: grant.subjectName })}</p>
        <p className="text-xs text-muted">
          {grant.revokedAt ? t('linkedFamilies.stoppedOn', { when: fmtDate(grant.revokedAt) }) : t('linkedFamilies.sharingSince', { when: fmtDate(grant.since) })}
        </p>
      </div>
      {grant.revokedAt ? <Badge>{t('linkedFamilies.off')}</Badge>
        : grant.canRevoke ? <Button type="button" size="sm" variant="outline" disabled={pending} onClick={stop}>{t('linkedFamilies.stopSharing')}</Button>
          : <Badge tone="success">{t('linkedFamilies.on')}</Badge>}
    </li>
  );
}

function AskingSide({ linked, asking }: { linked: LinkedFamilyOption[]; asking: CareAskingView[] }) {
  const t = useTranslations();
  const { fmtTimeAgo } = useFormat();
  const { pending, run } = useKinStep();
  const [linkId, setLinkId] = useState(linked[0]?.linkId ?? '');
  const [ref, setRef] = useState('');

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{t('linkedFamilies.askTitle')}</CardTitle>
          <CardDescription>{t('linkedFamilies.askHint')}</CardDescription>
        </div>
        <HeartPulse className="h-5 w-5 shrink-0 text-muted" aria-hidden />
      </CardHeader>
      {asking.length > 0 && (
        <ul className="mb-4 space-y-2">
          {asking.map((a) => (
            <li key={`${a.linkId}:${a.subjectRef}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{t('linkedFamilies.askingLine', { ref: a.subjectRef, from: a.from })}</p>
                <p className="text-xs text-muted" suppressHydrationWarning>
                  {a.last
                    ? <><Badge tone={CARE_ANSWER[a.last.answer].tone}>{t(CARE_ANSWER[a.last.answer].key)}</Badge> {fmtTimeAgo(a.last.at)}</>
                    : t('linkedFamilies.waitingForYes', { ref: a.subjectRef })}
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" disabled={pending}
                onClick={() => run(() => askCareCheckinAction(a.linkId, a.subjectRef))}>
                {t('linkedFamilies.checkNow')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {linked.length === 0 ? <p className="text-sm text-muted">{t('linkedFamilies.linkFirst')}</p> : (
        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => requestCareAccessAction(linkId, ref.trim()), { success: t('linkedFamilies.askedForYes', { ref: ref.trim() }), onDone: () => setRef('') });
          }}
        >
          <Field label={t('linkedFamilies.whichFamily')}>
            {(id, c) => <Select {...c} id={id} value={linkId} onChange={(e) => setLinkId(e.target.value)}>{linked.map((l) => <option key={l.linkId} value={l.linkId}>{l.label}</option>)}</Select>}
          </Field>
          <Field label={t('linkedFamilies.whatYouCallThemPerson')} hint={t('linkedFamilies.whatYouCallThemPersonHint')}>
            {(id, c) => <Input {...c} id={id} value={ref} maxLength={40} onChange={(e) => setRef(e.target.value)} />}
          </Field>
          <Button type="submit" loading={pending} disabled={!linkId || !ref.trim()}>{t('linkedFamilies.askPermission')}</Button>
        </form>
      )}
    </Card>
  );
}

export function CarePanel({ viewer, linked, decideFor, requests, given, log, asking }: CarePanelProps) {
  const t = useTranslations();
  const { fmtDateTime } = useFormat();
  return (
    <div className="space-y-5">
      <WhatIsShared />

      {!viewer.isMinor && (
        <section aria-labelledby="care-requests" className="space-y-3">
          <h2 id="care-requests" className="text-base font-semibold">{t('linkedFamilies.requestsTitle')}</h2>
          {requests.length === 0 ? <p className="text-sm text-muted">{t('linkedFamilies.noRequests')}</p>
            : <ul className="space-y-3">{requests.map((r) => <RequestRow key={r.id} request={r} decideFor={decideFor} />)}</ul>}
        </section>
      )}

      <section aria-labelledby="care-given" className="space-y-3">
        <h2 id="care-given" className="text-base font-semibold">{t('linkedFamilies.givenTitle')}</h2>
        {given.length === 0 ? <p className="text-sm text-muted">{t('linkedFamilies.noGiven')}</p>
          : <ul className="space-y-2">{given.map((g) => <GivenRow key={g.id} grant={g} />)}</ul>}
      </section>

      <section aria-labelledby="care-log" className="space-y-3">
        <h2 id="care-log" className="text-base font-semibold">{t('linkedFamilies.logTitle')}</h2>
        {log.length === 0 ? <p className="text-sm text-muted">{t('linkedFamilies.noLog')}</p> : (
          <div className="overflow-x-auto rounded-2xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-elevated text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="p-2">{t('linkedFamilies.logWhen')}</th>
                  <th scope="col" className="p-2">{t('linkedFamilies.logWho')}</th>
                  <th scope="col" className="p-2">{t('linkedFamilies.logAbout')}</th>
                  <th scope="col" className="p-2">{t('linkedFamilies.logAnswer')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {log.map((r) => (
                  <tr key={r.id}>
                    <td className="p-2"><time dateTime={r.at}>{fmtDateTime(r.at)}</time></td>
                    <td className="p-2">{r.askerName || r.from}{r.askerName && r.from ? ` (${r.from})` : ''}</td>
                    <td className="p-2">{r.subjectName}</td>
                    <td className="p-2"><Badge tone={CARE_ANSWER[r.answer].tone}>{t(CARE_ANSWER[r.answer].key)}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {!viewer.isMinor && <AskingSide linked={linked} asking={asking} />}
    </div>
  );
}
