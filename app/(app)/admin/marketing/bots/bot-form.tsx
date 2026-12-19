import { getTranslations } from '@/lib/i18n/server';
import { SubmitButton } from '@/components/ui/submit-button';
import { BOT_TEMPLATES } from '@/lib/marketing-bots/templates';
import {
  AD_PLATFORMS,
  BOT_KINDS,
  CADENCES,
  DEFAULT_FREE_MODEL,
  MAX_OUTPUTS_PER_RUN,
  OUTPUT_KINDS,
  SOCIAL_PLATFORMS,
  type BotConfig,
} from '@/lib/marketing-bots/types';
import { botLabels } from './labels';

const inputCls = 'h-10 w-full rounded-xl border border-border bg-surface/60 px-3 text-sm focus-ring';
const areaCls = 'w-full rounded-xl border border-border bg-surface/60 px-3 py-2 text-sm focus-ring';
const labelCls = 'block space-y-1 text-sm';

/**
 * The create and edit form for a marketing bot. A new bot picks its kind here;
 * an existing bot keeps its kind (its history and drafts are that kind's).
 */
export async function BotForm({
  action,
  bot,
}: {
  action: (formData: FormData) => Promise<void>;
  bot: BotConfig | null;
}) {
  const t = await getTranslations();
  const L = botLabels(t);
  const kind = bot?.kind ?? 'content';
  const platforms = new Set(bot?.platforms ?? BOT_TEMPLATES[kind].defaultPlatforms);
  const showSocial = !bot || bot.kind === 'social' || bot.kind === 'referral';
  const showAds = !bot || bot.kind === 'ads';
  const showOutput = !bot || bot.kind === 'custom';

  return (
    <form action={action} className="space-y-4">
      {bot && <input type="hidden" name="id" value={bot.id} />}

      {bot ? (
        <p className="text-sm text-muted">{t('adminMarketingBots.kindIs', { kind: L.kind[bot.kind] })} {L.kindHelp[bot.kind]}</p>
      ) : (
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">{t('adminMarketingBots.fieldKind')}</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {BOT_KINDS.map((k) => (
              <label key={k} className="flex cursor-pointer gap-2 rounded-xl border border-border bg-surface/40 p-3 text-sm has-[:checked]:border-brand">
                <input type="radio" name="kind" value={k} defaultChecked={k === kind} className="mt-1 accent-[var(--brand)]" />
                <span>
                  <span className="block font-medium">{L.kind[k]}</span>
                  <span className="block text-xs text-muted">{L.kindHelp[k]}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <label className={labelCls}>
        <span className="font-medium">{t('adminMarketingBots.fieldName')}</span>
        <input name="name" required maxLength={80} defaultValue={bot?.name ?? ''} placeholder={t('adminMarketingBots.fieldNamePlaceholder')} className={inputCls} />
      </label>
      <label className={labelCls}>
        <span className="font-medium">{t('adminMarketingBots.fieldGoal')}</span>
        <textarea name="goal" rows={3} maxLength={1200} defaultValue={bot?.goal ?? ''} placeholder={t('adminMarketingBots.fieldGoalPlaceholder')} className={areaCls} />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={labelCls}>
          <span className="font-medium">{t('adminMarketingBots.fieldAudience')}</span>
          <input name="audience" maxLength={400} defaultValue={bot?.audience ?? ''} placeholder={t('adminMarketingBots.fieldAudiencePlaceholder')} className={inputCls} />
        </label>
        <label className={labelCls}>
          <span className="font-medium">{t('adminMarketingBots.fieldTone')}</span>
          <input name="tone" maxLength={200} defaultValue={bot?.tone ?? ''} placeholder={t('adminMarketingBots.fieldTonePlaceholder')} className={inputCls} />
        </label>
      </div>

      {showSocial && (
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">{t('adminMarketingBots.fieldSocialPlatforms')}</legend>
          <div className="flex flex-wrap gap-3">
            {SOCIAL_PLATFORMS.map((p) => (
              <label key={p} className="flex items-center gap-1.5 text-sm capitalize">
                <input type="checkbox" name="platforms" value={p} defaultChecked={platforms.has(p)} className="h-4 w-4 accent-[var(--brand)]" />
                {p}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted">{t('adminMarketingBots.fieldSocialPlatformsHelp')}</p>
        </fieldset>
      )}

      {showAds && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('adminMarketingBots.fieldAdPlatforms')}</legend>
          <div className="flex flex-wrap gap-3">
            {AD_PLATFORMS.map((p) => (
              <label key={p} className="flex items-center gap-1.5 text-sm capitalize">
                <input type="checkbox" name="platforms" value={p} defaultChecked={platforms.has(p)} className="h-4 w-4 accent-[var(--brand)]" />
                {p}
              </label>
            ))}
          </div>
          <label className={labelCls}>
            <span className="font-medium">{t('adminMarketingBots.fieldAdCap')}</span>
            <input name="ad_budget_cap" type="number" min={0} max={5000} step={1} defaultValue={bot ? Math.floor(bot.adBudgetCapCents / 100) : 20} className={inputCls} />
          </label>
          <p className="text-xs text-muted">{t('adminMarketingBots.fieldAdCapHelp')}</p>
        </fieldset>
      )}

      {showOutput && (
        <label className={labelCls}>
          <span className="font-medium">{t('adminMarketingBots.fieldOutput')}</span>
          <select name="output_kind" defaultValue={bot?.outputKind ?? 'blog'} className={inputCls}>
            {OUTPUT_KINDS.map((o) => <option key={o} value={o}>{L.output[o]}</option>)}
          </select>
          <span className="block text-xs text-muted">{t('adminMarketingBots.fieldOutputHelp')}</span>
        </label>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className={labelCls}>
          <span className="font-medium">{t('adminMarketingBots.fieldCadence')}</span>
          <select name="cadence" defaultValue={bot?.cadence ?? ''} className={inputCls}>
            {!bot && <option value="">{t('adminMarketingBots.cadenceDefault')}</option>}
            {CADENCES.map((c) => <option key={c} value={c}>{L.cadence[c]}</option>)}
          </select>
        </label>
        <label className={labelCls}>
          <span className="font-medium">{t('adminMarketingBots.fieldWeekday')}</span>
          <select name="weekday" defaultValue={String(bot?.weekday ?? 1)} className={inputCls}>
            {L.weekday.map((d, i) => <option key={d} value={i}>{d}</option>)}
          </select>
        </label>
        <label className={labelCls}>
          <span className="font-medium">{t('adminMarketingBots.fieldOutputs')}</span>
          <input name="outputs_per_run" type="number" min={1} max={MAX_OUTPUTS_PER_RUN} defaultValue={bot?.outputsPerRun ?? 3} className={inputCls} />
        </label>
      </div>
      <p className="text-xs text-muted">{t('adminMarketingBots.fieldCadenceHelp')}</p>

      <label className={labelCls}>
        <span className="font-medium">{t('adminMarketingBots.fieldModel')}</span>
        <input name="model" maxLength={120} defaultValue={bot?.model ?? DEFAULT_FREE_MODEL} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*/[A-Za-z0-9][A-Za-z0-9._:\-]*:free" className={`${inputCls} font-mono`} />
        <span className="block text-xs text-muted">{t('adminMarketingBots.fieldModelHelp')}</span>
      </label>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="active" defaultChecked={bot?.active ?? true} className="h-4 w-4 accent-[var(--brand)]" />
        {t('adminMarketingBots.fieldActive')}
      </label>

      <SubmitButton className="rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:brightness-95" pendingLabel={t('adminMarketingBots.saving')}>
        {bot ? t('adminMarketingBots.save') : t('adminMarketingBots.create')}
      </SubmitButton>
    </form>
  );
}
