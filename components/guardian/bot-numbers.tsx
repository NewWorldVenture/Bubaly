'use client';

import { useId, useState } from 'react';
import { PhoneCall } from 'lucide-react';
import { getBotNumberAction, releaseBotNumberAction } from '@/app/(app)/guardian/actions';
import { formatPhone } from '@/lib/guardian/phone';
import { useConfirm } from '@/components/ui/confirm';
import { useToast } from '@/components/ui/toast';
import { useTranslations } from '@/components/i18n/locale-provider';

export type BotNumberMember = {
  id: string;
  name: string;
  /** The member's bot number, E.164, or null while none is assigned. */
  phone: string | null;
  /** True when Bubaly bought that number (it can be released); false when it was typed in. */
  bought: boolean;
};

/**
 * A manager's card for real bot numbers. With purchases switched off it is one
 * line saying the numbers are demo numbers; a number Bubaly already bought can
 * still be released, because releasing stops spending.
 */
export function BotNumbers({ members, purchasesEnabled, releasesEnabled }: {
  members: BotNumberMember[];
  purchasesEnabled: boolean;
  releasesEnabled: boolean;
}) {
  const t = useTranslations();
  const releasable = releasesEnabled && members.some((m) => m.bought && m.phone);

  return (
    <div className="rounded-2xl border border-border bg-surface/40 p-4 space-y-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <PhoneCall className="h-4 w-4 text-brand-text" />
        {t('guardianBotNumber.title')}
      </h3>
      {purchasesEnabled
        ? <p className="text-xs text-muted">{t('guardianBotNumber.cost')}</p>
        : <p className="text-xs text-amber-400">{t('guardianBotNumber.demoLine')}</p>}
      {(purchasesEnabled || releasable) && members.length > 0 && (
        <ul className="divide-y divide-border">
          {members.map((m) => (
            <BotNumberRow key={m.id} member={m} purchasesEnabled={purchasesEnabled} releasesEnabled={releasesEnabled} />
          ))}
        </ul>
      )}
    </div>
  );
}

function BotNumberRow({ member, purchasesEnabled, releasesEnabled }: {
  member: BotNumberMember; purchasesEnabled: boolean; releasesEnabled: boolean;
}) {
  const t = useTranslations();
  const confirm = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();
  const [phone, setPhone] = useState(member.phone);
  const [bought, setBought] = useState(member.bought);
  const [areaCode, setAreaCode] = useState('');
  const [busy, setBusy] = useState(false);
  const areaId = `${useId()}area`;

  async function getNumber() {
    setBusy(true);
    const res = await getBotNumberAction({ memberId: member.id, areaCode: areaCode.trim() || undefined });
    setBusy(false);
    if (!res.ok) { toastError(res.error); return; }
    const number = res.data?.phone ?? null;
    setPhone(number);
    setBought(true);
    toastSuccess(t('guardianBotNumber.got', { name: member.name, number: number ? formatPhone(number) : '' }));
  }

  async function release() {
    if (!phone) return;
    const ok = await confirm({
      title: t('guardianBotNumber.releaseTitle', { number: formatPhone(phone) }),
      body: t('guardianBotNumber.releaseBody', { name: member.name }),
      confirmLabel: t('guardianBotNumber.confirmRelease'),
      cancelLabel: t('guardianBotNumber.keep'),
    });
    if (!ok) return;
    setBusy(true);
    const res = await releaseBotNumberAction({ memberId: member.id });
    setBusy(false);
    if (!res.ok) { toastError(res.error); return; }
    setPhone(null);
    setBought(false);
    toastSuccess(t('guardianBotNumber.released'));
  }

  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">{member.name}</p>
        <p className="text-xs text-muted">{phone ? formatPhone(phone) : t('guardianBotNumber.noNumberYet')}</p>
      </div>

      {phone && bought && releasesEnabled && (
        <button
          type="button"
          onClick={release}
          disabled={busy}
          className="text-xs text-red-400 hover:underline disabled:opacity-50"
        >
          {t('guardianBotNumber.release')}
        </button>
      )}

      {phone && !bought && purchasesEnabled && (
        <p className="text-[11px] text-muted">{t('guardianBotNumber.typedInByHand')}</p>
      )}

      {!phone && purchasesEnabled && (
        <div className="flex items-center gap-2">
          <label htmlFor={areaId} className="sr-only">{t('guardianBotNumber.areaCode')}</label>
          <input
            id={areaId}
            value={areaCode}
            onChange={(e) => setAreaCode(e.target.value.replace(/\D/g, '').slice(0, 3))}
            placeholder={t('guardianBotNumber.areaCode')}
            inputMode="numeric"
            className="h-9 w-40 rounded-lg border border-border bg-bg px-3 text-sm"
          />
          <button
            type="button"
            onClick={getNumber}
            disabled={busy}
            className="h-9 rounded-lg bg-brand px-3 text-xs font-semibold text-white hover:brightness-95 disabled:opacity-50 transition coarse:min-h-11"
          >
            {busy ? t('guardianBotNumber.getting') : t('guardianBotNumber.getRealNumber')}
          </button>
        </div>
      )}
    </li>
  );
}
