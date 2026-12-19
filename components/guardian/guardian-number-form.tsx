'use client';

import { useState } from 'react';
import { Phone, Check, X } from 'lucide-react';
import { assignGuardianPhoneAction } from '@/app/(app)/guardian/actions';
import { formatPhone } from '@/lib/guardian/phone';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { useTranslations } from '@/components/i18n/locale-provider';

export function GuardianNumberForm({
  memberId,
  initialPhone,
  twilioEnabled,
}: {
  memberId: string;
  initialPhone: string | null;
  twilioEnabled: boolean;
}) {
  const t = useTranslations();
  const { success: toastSuccess, error: toastError } = useToast();
  const confirm = useConfirm();
  const [phone, setPhone] = useState<string | null>(initialPhone);
  const [editing, setEditing] = useState(!initialPhone);
  const [draft, setDraft] = useState(initialPhone ?? '');
  const [saving, setSaving] = useState(false);

  // The number to send is passed in, not read from `draft` here: a caller that
  // has just called setDraft would otherwise send this render's stale value.
  async function save(next: string = draft) {
    setSaving(true);
    const res = await assignGuardianPhoneAction({ member_id: memberId, phone: next });
    setSaving(false);
    if (res.ok) {
      setPhone(res.data?.phone ?? null);
      setEditing(false);
      toastSuccess(res.data?.phone ? 'Guardian number saved' : 'Guardian number cleared');
    } else {
      toastError(res.error);
    }
  }

  async function remove() {
    if (!phone) return;
    const ok = await confirm({
      title: t('confirm.removeNamed', { name: formatPhone(phone) }),
      body: t('guardianNumber.removeConfirmBody'),
      confirmLabel: t('guardianNumber.removeThisNumber'),
    });
    if (!ok) return;
    setDraft('');
    await save('');
  }

  return (
    <div className="rounded-2xl border border-border bg-surface/40 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{t('guardianNumber.yourGuardianNumber')}</h3>
        {phone && !editing && (
          <button
            onClick={() => { setDraft(phone ?? ''); setEditing(true); }}
            className="text-xs font-medium text-brand-text hover:underline"
          >
            {t('guardianNumber.change')}
          </button>
        )}
      </div>

      {!twilioEnabled && (
        <p className="text-xs text-amber-400">
          Twilio isn&apos;t configured yet, so the number won&apos;t route live calls until it is — but you
          can still assign it here so it&apos;s ready to go.
        </p>
      )}

      {phone && !editing ? (
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-500/10 text-lg">📞</div>
          <div>
            <p className="text-lg font-bold text-emerald-400">{formatPhone(phone)}</p>
            <p className="text-xs text-muted">{t('guardianNumber.shareThisNumberBubalyAnswersFor')}</p>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted">
            {t('guardianNumber.enterTheTwilioPhoneNumberYou')}
          </p>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="(555) 123-4567"
                inputMode="tel"
                className="h-10 w-full rounded-lg border border-border bg-bg pl-9 pr-3 text-sm"
              />
            </div>
            <button
              onClick={() => save()}
              disabled={saving}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand text-white hover:brightness-95 disabled:opacity-50 transition coarse:min-h-11 coarse:min-w-11"
              aria-label={t('guardianNumber.saveGuardianNumber')}
            >
              <Check className="h-4 w-4" />
            </button>
            {phone && (
              <button
                onClick={() => { setEditing(false); setDraft(phone ?? ''); }}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border text-muted hover:bg-surface transition coarse:min-h-11 coarse:min-w-11"
                aria-label={t('guardianNumber.cancel')}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          {phone && (
            <button
              onClick={remove}
              disabled={saving}
              className="text-xs text-red-400 hover:underline disabled:opacity-50"
            >
              {t('guardianNumber.removeThisNumber')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
