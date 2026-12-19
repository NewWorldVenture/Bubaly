'use client';

import { useState, useTransition } from 'react';

import { ActionError, useActionError } from '@/components/ui/action-error';
import {
  Shield, Plus, Phone, ExternalLink, Mail, Pencil, Trash2, FileText, Loader2,
} from 'lucide-react';
import { saveWarrantyAction, deleteWarrantyAction } from '@/app/(app)/dashboard/home/actions';
import { warrantyStatus } from '@/lib/home/maintenance';
import type { Tables } from '@/lib/database.types';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Field } from '@/components/home/field';
import { EmptyState } from '@/components/ui/states';
import { useConfirm } from '@/components/ui/confirm';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { safeWebLink } from '@/lib/utils/safe-link';

type Warranty = Tables<'home_warranties'>;
type Asset = Tables<'home_assets'>;

const TYPE_LABELS: Record<string, string> = {
  manufacturer: 'Manufacturer', extended: 'Extended', home_warranty: 'Home Warranty', service_plan: 'Service Plan',
};

/** `ownOnly`: the viewer reads only the warranties they added (the held 0514). */
export function WarrantiesClient({ warranties, assets, ownOnly = false }: { warranties: Warranty[]; assets: Asset[]; ownOnly?: boolean }) {
  const tr = useTranslations();
  const t = useTranslations();
  const { fmtMoney } = useFormat();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Warranty | null>(null);
  const [pending, start] = useTransition();
  const { message: actionError, run, clear } = useActionError();
  const confirm = useConfirm();

  const assetName = (id: string | null) => assets.find((a) => a.id === id)?.name ?? null;
  // The Status a family saves counts too: a cancelled warranty is not cover,
  // whatever its end date says, and one marked expired is expired.
  const STATUS_LABELS: Record<string, string> = {
    expired: t('warrantiesClient.expired'), claimed: t('warrantiesClient.claimed'), cancelled: t('warrantiesClient.cancelled'),
  };
  const STATUS_TONES: Record<string, 'danger' | 'brand' | 'neutral'> = { expired: 'danger', claimed: 'brand', cancelled: 'neutral' };
  const inForce = (w: Warranty) => w.status !== 'cancelled' && w.status !== 'expired' && warrantyStatus(w.expires_on).active;
  const active = warranties.filter(inForce).length;
  const expiringSoon = warranties.filter((w) => {
    const s = warrantyStatus(w.expires_on);
    return inForce(w) && s.daysLeft !== null && s.daysLeft <= 45;
  }).length;
  const expired = warranties.filter((w) => w.status === 'expired' || (w.status !== 'cancelled' && !warrantyStatus(w.expires_on).active)).length;

  // The dialog covers the page, so a complaint about a save is shown inside it
  // and one about a delete on the page. Opening or leaving the dialog starts
  // clean, so neither is shown for the other's action.
  function openNew() { clear(); setEditing(null); setOpen(true); }
  function openEdit(w: Warranty) { clear(); setEditing(w); setOpen(true); }
  function closeDialog() { clear(); setOpen(false); }

  async function remove(w: Warranty) {
    if (!(await confirm({ title: t('confirm.deleteNamed', { name: w.name }), body: t('confirm.cannotBeUndone'), confirmLabel: t('warrantiesClient.delete') }))) return;
    start(async () => { await run(() => deleteWarrantyAction(w.id)); });
  }

  function submit(fd: FormData) {
    start(async () => { if (await run(() => saveWarrantyAction(fd))) setOpen(false); });
  }

  return (
    <div className="space-y-4">
      {!open && <ActionError message={actionError} />}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t('warrantiesClient.warranties')}</h1>
          <p className="text-sm text-muted">{t('warrantiesClient.everyWarrantyInOnePlaceCoverage')}</p>
          {ownOnly && <p className="text-xs text-muted">{t('householdMoney.onlyWhatYouAdded')}</p>}
        </div>
        <Button onClick={openNew}><Plus className="h-4 w-4" /> {t('warrantiesClient.addWarranty')}</Button>
      </div>

      <div className="grid-stats">
        <div className="stat-card"><div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-success/10 text-success"><Shield className="h-5 w-5" /></div><div><p className="text-xl font-bold leading-none">{active}</p><p className="mt-1 text-xs text-muted">{t('warrantiesClient.active')}</p></div></div>
        <div className="stat-card"><div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-warning/10 text-warning"><Shield className="h-5 w-5" /></div><div><p className="text-xl font-bold leading-none">{expiringSoon}</p><p className="mt-1 text-xs text-muted">{t('warrantiesClient.expiring45d')}</p></div></div>
        <div className="stat-card"><div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-danger/10 text-danger"><Shield className="h-5 w-5" /></div><div><p className="text-xl font-bold leading-none">{expired}</p><p className="mt-1 text-xs text-muted">{t('warrantiesClient.expired')}</p></div></div>
      </div>

      {warranties.length === 0 ? (
        <EmptyState icon={Shield} title={t('warrantiesClient.noWarrantiesYet')} description={tr('warrantiesClient.addYourFirstWarrantySo')} action={<Button onClick={openNew}><Plus className="h-4 w-4" /> {t('warrantiesClient.addWarranty')}</Button>} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {warranties.map((w) => {
            const s = warrantyStatus(w.expires_on);
            const linked = assetName(w.asset_id);
            // Only a web address becomes a link; anything else is shown as typed.
            const claimLink = safeWebLink(w.claim_url);
            return (
              <Card key={w.id}>
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{w.name}</p>
                    <p className="text-xs text-muted">{w.provider ?? '—'}{linked ? ` · ${linked}` : ''}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                    {w.status && w.status !== 'active' && <Badge tone={STATUS_TONES[w.status] ?? 'neutral'}>{STATUS_LABELS[w.status] ?? w.status}</Badge>}
                    <Badge tone={s.tone}>{s.label}</Badge>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  <Badge tone="neutral">{TYPE_LABELS[w.warranty_type] ?? w.warranty_type}</Badge>
                  {w.policy_number && <Badge tone="brand">#{w.policy_number}</Badge>}
                  {w.cost != null && <Badge tone="neutral">{fmtMoney(Math.round(Number(w.cost) * 100))}{w.premium_period && w.premium_period !== 'one_time' ? `/${w.premium_period}` : ''}</Badge>}
                </div>
                {w.coverage && <p className="mt-2 text-sm text-muted">{w.coverage}</p>}

                {/* One-tap claim row */}
                <div className="mt-3 flex flex-wrap gap-2">
                  {w.claim_phone && <a href={`tel:${w.claim_phone}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-2.5 text-xs font-medium text-brand-fg coarse:min-h-11"><Phone className="h-3.5 w-3.5" />{' '}{tr('warrantiesClient.callToClaim')}</a>}
                  {claimLink && <a href={claimLink} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium hover:bg-elevated coarse:min-h-11"><ExternalLink className="h-3.5 w-3.5" />{' '}{tr('warrantiesClient.fileClaim')}</a>}
                  {w.claim_url && !claimLink && <span className="inline-flex min-h-8 items-center break-all rounded-lg border border-border px-2.5 text-xs text-muted">{w.claim_url}</span>}
                  {w.claim_email && <a href={`mailto:${w.claim_email}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium hover:bg-elevated coarse:min-h-11"><Mail className="h-3.5 w-3.5" />{' '}{tr('warrantiesClient.email')}</a>}
                  {w.document_id && <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs text-muted"><FileText className="h-3.5 w-3.5" />{' '}{tr('warrantiesClient.docAttached')}</span>}
                </div>

                <div className="mt-3 flex items-center gap-3 border-t border-border/50 pt-2 text-xs">
                  <button onClick={() => openEdit(w)} className="inline-flex items-center gap-1 text-muted hover:text-fg"><Pencil className="h-3.5 w-3.5" />{' '}{tr('warrantiesClient.edit')}</button>
                  <button onClick={() => remove(w)} className="inline-flex items-center gap-1 text-muted hover:text-danger"><Trash2 className="h-3.5 w-3.5" />{' '}{tr('warrantiesClient.delete')}</button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={open} onClose={closeDialog} title={editing ? tr('dialogTitle.editWarranty') : tr('dialogTitle.addWarranty')}>
        <form action={submit} className="space-y-3">
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <Field label={t('warrantiesClient.name')}><Input name="name" required defaultValue={editing?.name ?? ''} placeholder={t('warrantiesClient.lgFridgeExtendedWarranty')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('warrantiesClient.provider')}><Input name="provider" defaultValue={editing?.provider ?? ''} placeholder={t('warrantiesClient.lgAsurion')} /></Field>
            <Field label={t('warrantiesClient.type')}>
              <Select name="warranty_type" defaultValue={editing?.warranty_type ?? 'manufacturer'}>
                <option value="manufacturer">{t('warrantiesClient.manufacturer')}</option>
                <option value="extended">{t('warrantiesClient.extended')}</option>
                <option value="home_warranty">{t('warrantiesClient.homeWarranty')}</option>
                <option value="service_plan">{t('warrantiesClient.servicePlan')}</option>
              </Select>
            </Field>
          </div>
          <Field label={t('warrantiesClient.linkedAsset')}>
            <Select name="asset_id" defaultValue={editing?.asset_id ?? ''}>
              <option value="">{t('warrantiesClient.none')}</option>
              {assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('warrantiesClient.policyNumber')}><Input name="policy_number" defaultValue={editing?.policy_number ?? ''} /></Field>
            <Field label={t('warrantiesClient.status')}>
              <Select name="status" defaultValue={editing?.status ?? 'active'}>
                <option value="active">{t('warrantiesClient.active')}</option>
                <option value="expired">{t('warrantiesClient.expired')}</option>
                <option value="claimed">{t('warrantiesClient.claimed')}</option>
                <option value="cancelled">{t('warrantiesClient.cancelled')}</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('warrantiesClient.starts')}><Input type="date" name="starts_on" defaultValue={editing?.starts_on ?? ''} /></Field>
            <Field label={t('warrantiesClient.expires')}><Input type="date" name="expires_on" defaultValue={editing?.expires_on ?? ''} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('warrantiesClient.cost')}><Input type="number" inputMode="decimal" step="0.01" name="cost" defaultValue={editing?.cost ?? ''} /></Field>
            <Field label={t('warrantiesClient.billing')}>
              <Select name="premium_period" defaultValue={editing?.premium_period ?? 'one_time'}>
                <option value="one_time">One-time</option>
                <option value="monthly">{t('warrantiesClient.monthly')}</option>
                <option value="annual">{t('warrantiesClient.annual')}</option>
              </Select>
            </Field>
          </div>
          <Field label={t('warrantiesClient.coverage')}><Textarea name="coverage" rows={2} defaultValue={editing?.coverage ?? ''} placeholder={tr('warrantiesClient.whatsCoveredDeductibles')} /></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('warrantiesClient.claimPhone')}><Input name="claim_phone" defaultValue={editing?.claim_phone ?? ''} /></Field>
            <Field label={t('warrantiesClient.claimUrl')}><Input name="claim_url" defaultValue={editing?.claim_url ?? ''} /></Field>
            <Field label={t('warrantiesClient.claimEmail')}><Input name="claim_email" defaultValue={editing?.claim_email ?? ''} /></Field>
          </div>
          <ActionError message={actionError} />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={closeDialog}>{t('warrantiesClient.cancel')}</Button>
            <Button type="submit" loading={pending}>{editing ? 'Save' : 'Add warranty'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
