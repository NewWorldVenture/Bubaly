'use client';

import { useId, useState } from 'react';
import { PhoneForwarded, ShieldCheck, Users } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import {
  CARRIERS, CARRIER_LABEL_KEYS, CONDITION_LABEL_KEYS, DEVICES, DEVICE_LABEL_KEYS, DEVICE_NOTE_KEYS,
  forwardingModeFor, forwardingSteps, isCarrier, telHref, type Carrier,
} from '@/lib/guardian/forwarding';
import { formatPhone } from '@/lib/guardian/phone';
import { setMemberScreeningControlsAction, setMyKnownContactsPreferenceAction } from '@/app/(app)/guardian/actions';
import { useToast } from '@/components/ui/toast';
import { useTranslations } from '@/components/i18n/locale-provider';

/** How much a member decides for themselves: parents decide for teens and children. */
export type ScreeningStage = 'adult' | 'teen' | 'child';

export type ScreeningSelf = {
  stage: ScreeningStage;
  knownContactsReachDirectly: boolean;
  /** The member's bot number, E.164, or null while none is assigned. */
  guardianPhone: string | null;
};

export type ScreeningMember = {
  id: string;
  name: string;
  stage: ScreeningStage;
  knownContactsReachDirectly: boolean;
  teenUnknownCallersMayConnect: boolean;
};

/**
 * The rest of the family, for a manager. `failed` is a read that did not
 * complete: it renders as an error, never as a family with no one in it.
 */
export type ScreeningFamily = { status: 'ok'; members: ScreeningMember[] } | { status: 'failed' };

export function ScreeningPreferences({ self, family }: { self: ScreeningSelf; family: ScreeningFamily | null }) {
  const [knownReachDirectly, setKnownReachDirectly] = useState(self.knownContactsReachDirectly);
  return (
    <div className="space-y-4">
      <SelfPreference stage={self.stage} value={knownReachDirectly} onChange={setKnownReachDirectly} />
      {family && <FamilyControls family={family} />}
      <PhoneSetup guardianPhone={self.guardianPhone} knownReachDirectly={knownReachDirectly} />
    </div>
  );
}

function Switch({ checked, disabled, onToggle, labelledBy, describedBy }: {
  checked: boolean; disabled?: boolean; onToggle?: () => void; labelledBy: string; describedBy?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-border transition disabled:opacity-60 touch-hit-44',
        checked ? 'bg-brand' : 'bg-surface',
      )}
    >
      <span className={cn('inline-block h-4 w-4 rounded-full bg-white shadow transition', checked ? 'translate-x-6' : 'translate-x-1')} />
    </button>
  );
}

function SelfPreference({ stage, value, onChange }: { stage: ScreeningStage; value: boolean; onChange: (v: boolean) => void }) {
  const t = useTranslations();
  const { error: toastError, success: toastSuccess } = useToast();
  const [saving, setSaving] = useState(false);
  const uid = useId();
  const labelId = `${uid}label`;
  const descId = `${uid}desc`;
  const decidesForThemselves = stage === 'adult';

  async function toggle() {
    const next = !value;
    setSaving(true);
    onChange(next);
    const res = await setMyKnownContactsPreferenceAction(next);
    setSaving(false);
    if (res.ok) toastSuccess(t('guardianScreening.saved'));
    else { onChange(!next); toastError(res.error); }
  }

  return (
    <div className="rounded-2xl border border-border bg-surface/40 p-4 space-y-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <ShieldCheck className="h-4 w-4 text-brand-text" />
        {t('guardianScreening.title')}
      </h3>
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p id={labelId} className="text-sm font-medium">{t('guardianScreening.knownReachMeDirectly')}</p>
          <p id={descId} className="text-xs text-muted">
            {value ? t('guardianScreening.onDescription') : t('guardianScreening.offDescription')}
          </p>
        </div>
        <Switch
          checked={value}
          disabled={!decidesForThemselves || saving}
          onToggle={decidesForThemselves ? toggle : undefined}
          labelledBy={labelId}
          describedBy={descId}
        />
      </div>
      <p className="text-xs text-muted">{t('guardianScreening.appliesToCallsTextsEmail')}</p>
      {!decidesForThemselves && (
        <p className="text-xs text-amber-400">
          {stage === 'child' ? t('guardianScreening.aParentSetsThisChild') : t('guardianScreening.aParentSetsThis')}
        </p>
      )}
    </div>
  );
}

function FamilyControls({ family }: { family: ScreeningFamily }) {
  const t = useTranslations();
  return (
    <div className="rounded-2xl border border-border bg-surface/40 p-4 space-y-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <Users className="h-4 w-4 text-brand-text" />
        {t('guardianScreening.familyTitle')}
      </h3>
      {family.status === 'failed' ? (
        <p className="text-xs text-red-400">{t('guardianScreening.couldNotLoadFamily')}</p>
      ) : family.members.length === 0 ? (
        <p className="text-xs text-muted">{t('guardianScreening.noOtherMembers')}</p>
      ) : (
        <ul className="divide-y divide-border">
          {family.members.map((m) => <MemberControls key={m.id} member={m} />)}
        </ul>
      )}
    </div>
  );
}

function MemberControls({ member }: { member: ScreeningMember }) {
  const t = useTranslations();
  const { error: toastError, success: toastSuccess } = useToast();
  const [known, setKnown] = useState(member.knownContactsReachDirectly);
  const [teenUnknown, setTeenUnknown] = useState(member.teenUnknownCallersMayConnect);
  const [saving, setSaving] = useState(false);
  const uid = useId();
  const parentDecides = member.stage !== 'adult';

  async function save(change: { knownContactsReachDirectly?: boolean; teenUnknownCallersMayConnect?: boolean }, undo: () => void) {
    setSaving(true);
    const res = await setMemberScreeningControlsAction({ memberId: member.id, ...change });
    setSaving(false);
    if (res.ok) toastSuccess(t('guardianScreening.saved'));
    else { undo(); toastError(res.error); }
  }

  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <p className="text-sm font-medium">{member.name}</p>
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <p id={`${uid}known`} className="text-xs font-medium">{t('guardianScreening.knownReachThemDirectly', { name: member.name })}</p>
          <p className="text-[11px] text-muted">
            {known ? t('guardianScreening.onDescriptionOther') : t('guardianScreening.offDescriptionOther')}
          </p>
        </div>
        <Switch
          checked={known}
          disabled={!parentDecides || saving}
          labelledBy={`${uid}known`}
          onToggle={parentDecides ? () => {
            const next = !known;
            setKnown(next);
            void save({ knownContactsReachDirectly: next }, () => setKnown(!next));
          } : undefined}
        />
      </div>
      {member.stage === 'adult' && (
        <p className="text-[11px] text-muted">{t('guardianScreening.theyChooseThis', { name: member.name })}</p>
      )}
      {member.stage === 'teen' && (
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <p id={`${uid}teen`} className="text-xs font-medium">{t('guardianScreening.teenUnknownMayConnect', { name: member.name })}</p>
            <p className="text-[11px] text-muted">{t('guardianScreening.teenUnknownMayConnectHint')}</p>
          </div>
          <Switch
            checked={teenUnknown}
            disabled={saving}
            labelledBy={`${uid}teen`}
            onToggle={() => {
              const next = !teenUnknown;
              setTeenUnknown(next);
              void save({ teenUnknownCallersMayConnect: next }, () => setTeenUnknown(!next));
            }}
          />
        </div>
      )}
      {member.stage === 'child' && (
        <p className="text-[11px] text-muted">{t('guardianScreening.childNeverUnknown')}</p>
      )}
    </li>
  );
}

function PhoneSetup({ guardianPhone, knownReachDirectly }: { guardianPhone: string | null; knownReachDirectly: boolean }) {
  const t = useTranslations();
  const [carrier, setCarrier] = useState<Carrier | ''>('');
  const uid = useId();
  const carrierId = `${uid}carrier`;
  const mode = forwardingModeFor(knownReachDirectly);
  const steps = carrier && guardianPhone ? forwardingSteps(carrier, guardianPhone, mode) : null;

  return (
    <div className="rounded-2xl border border-border bg-surface/40 p-4 space-y-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <PhoneForwarded className="h-4 w-4 text-brand-text" />
        {t('guardianScreening.setUpYourPhone')}
      </h3>
      <p className="text-xs text-muted">
        {knownReachDirectly ? t('guardianScreening.setupIntroOn') : t('guardianScreening.setupIntroOff')}
      </p>

      {!guardianPhone ? (
        <p className="text-xs text-amber-400">{t('guardianScreening.noBotNumberYet')}</p>
      ) : (
        <>
          <p className="text-xs text-muted">
            {t('guardianScreening.yourBotNumber', { number: formatPhone(guardianPhone) })}
          </p>
          <div>
            <label htmlFor={carrierId} className="mb-1.5 block text-xs font-medium">{t('guardianScreening.yourCarrier')}</label>
            <select
              id={carrierId}
              value={carrier}
              onChange={(e) => setCarrier(isCarrier(e.target.value) ? e.target.value : '')}
              className="h-10 w-full rounded-lg border border-border bg-bg px-3 text-sm"
            >
              <option value="">{t('guardianScreening.chooseCarrier')}</option>
              {CARRIERS.map((c) => <option key={c} value={c}>{t(CARRIER_LABEL_KEYS[c])}</option>)}
            </select>
          </div>

          {carrier && !steps && (
            <p className="text-xs text-amber-400">{t('guardianScreening.usNumbersOnly')}</p>
          )}

          {steps && !steps.supported && (
            <p className="text-xs text-amber-400">{t('guardianScreening.boostNoConditional')}</p>
          )}

          {steps && steps.supported && (
            <div className="space-y-2">
              <p className="text-xs font-medium">{t('guardianScreening.tapEachCode')}</p>
              <ol className="space-y-1.5">
                {steps.dial.map((d) => (
                  <li key={d.code} className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2">
                    <span className="text-xs text-muted">{t(CONDITION_LABEL_KEYS[d.condition])}</span>
                    <a href={telHref(d.code)} className="font-mono text-sm font-semibold text-brand-text hover:underline">{d.code}</a>
                  </li>
                ))}
              </ol>
              {steps.uncovered.includes('unreachable') && (
                <p className="text-[11px] text-muted">{t('guardianScreening.verizonNoUnreachable')}</p>
              )}
            </div>
          )}

          {steps && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium">{t('guardianScreening.toUndo')}</p>
              <div className="flex flex-wrap gap-2">
                {steps.cancel.map((c) => (
                  <a key={c.code} href={telHref(c.code)} className="rounded-lg border border-border px-2.5 py-1 font-mono text-xs hover:border-brand/40">{c.code}</a>
                ))}
              </div>
              <p className="text-[11px] text-muted">{t('guardianScreening.switchingUndoFirst')}</p>
            </div>
          )}
        </>
      )}

      <div className="space-y-2 border-t border-border pt-3">
        {DEVICES.map((device) => (
          <div key={device} className="space-y-1">
            <p className="text-xs font-medium">{t(DEVICE_LABEL_KEYS[device])}</p>
            <ul className="list-disc space-y-0.5 pl-4">
              {DEVICE_NOTE_KEYS[device].map((key) => <li key={key} className="text-[11px] text-muted">{t(key)}</li>)}
            </ul>
          </div>
        ))}
        <p className="text-[11px] text-muted">{t('guardianScreening.testIt')}</p>
        <p className="text-[11px] text-muted">{t('guardianScreening.callsOnly')}</p>
      </div>
    </div>
  );
}
