'use client';

import { useState, useTransition } from 'react';
import { Power, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@/components/ui/toast';
import { FEATURE_CATALOG, FEATURE_SECTIONS, type FeatureTier, type FeatureDef } from '@/lib/constants/feature-catalog';
import { setFeatureTierAction, resetFeatureTiersAction } from './actions';
import { useTranslations } from '@/components/i18n/locale-provider';

/**
 * There is one plan and every family gets every feature (owner's rule), so a
 * feature is only ever On or Off here — there is no Basic or Plus to choose.
 * Off stores 'off'. On stores the catalog default (or 'free' when the catalog
 * default is itself Off), which the one-plan entitlement treats as available
 * to every family.
 */
function onTier(feature: FeatureDef): FeatureTier {
  return feature.defaultTier === 'off' ? 'free' : feature.defaultTier;
}

export function TierFeaturesClient({ resolved }: { resolved: Record<string, FeatureTier> }) {
  const t = useTranslations();
  const { success, error } = useToast();
  const [state, setState] = useState<Record<string, FeatureTier>>(resolved);
  const [pending, startTransition] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  function choose(key: string, tier: FeatureTier) {
    if (state[key] === tier) return;
    const prev = state[key];
    setState((s) => ({ ...s, [key]: tier }));
    setBusyKey(key);
    startTransition(async () => {
      const res = await setFeatureTierAction(key, tier);
      setBusyKey(null);
      if (!res.ok) {
        setState((s) => ({ ...s, [key]: prev }));
        error(t('tierFeaturesClient.couldNotUpdateAdminOnly'));
      } else {
        success(t('tierFeatures.savedPricingUpdated'));
      }
    });
  }

  function resetAll() {
    if (!confirm(t('tierFeaturesClient.resetEveryFeatureBackTo'))) return;
    startTransition(async () => {
      const res = await resetFeatureTiersAction();
      if (res.ok) { window.location.reload(); } else { error(t('tierFeaturesClient.couldNotReset')); }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted">
          {t('adminTierFeaturesTierFeaturesClient.setTheMinimumTierForEach')} <strong className="text-fg">Off</strong> {t('adminTierFeaturesTierFeaturesClient.hidesItEverywhereChangesFlowLive')}
        </p>
        <button onClick={resetAll} disabled={pending}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:text-fg">
          <RotateCcw className="h-3.5 w-3.5" /> {t('adminTierFeaturesTierFeaturesClient.resetToDefaults')}
        </button>
      </div>

      {FEATURE_SECTIONS.map((section) => {
        const items = FEATURE_CATALOG.filter((f) => f.section === section);
        if (items.length === 0) return null;
        return (
          <div key={section} className="rounded-2xl border border-border bg-surface/30 p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted">{section}</h2>
            <div className="space-y-2">
              {items.map((f) => (
                <div key={f.key} className="flex flex-col gap-2 rounded-xl border border-border bg-surface/50 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-fg">{f.label}</p>
                    {f.href && <p className="text-xs text-muted">{f.href}</p>}
                  </div>
                  {(() => {
                    const isOn = state[f.key] !== 'off';
                    return (
                      <button type="button" role="switch" aria-checked={isOn} aria-label={f.label}
                        onClick={() => choose(f.key, isOn ? 'off' : onTier(f))} disabled={pending && busyKey === f.key}
                        className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                          isOn ? 'bg-emerald-700 text-white' : 'border border-border bg-bg text-muted hover:text-fg')}>
                        <Power className="h-3.5 w-3.5" /> {isOn ? t('familyOsControls.on') : t('familyOsControls.off')}
                      </button>
                    );
                  })()}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
