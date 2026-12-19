// Reader-facing names for the marketing bots' fixed values, every one from the
// catalogue so the console reads in the admin's language.

import type { BotKind, Cadence, OutputKind, RunError, RunStatus } from '@/lib/marketing-bots/types';
import type { ReviewTable } from '@/lib/marketing-bots/review';

type T = (key: string, params?: Record<string, string | number>) => string;

export function botLabels(t: T) {
  const kind: Record<BotKind, string> = {
    director: t('adminMarketingBots.kindDirector'),
    content: t('adminMarketingBots.kindContent'),
    seo: t('adminMarketingBots.kindSeo'),
    aeo: t('adminMarketingBots.kindAeo'),
    social: t('adminMarketingBots.kindSocial'),
    email: t('adminMarketingBots.kindEmail'),
    ads: t('adminMarketingBots.kindAds'),
    referral: t('adminMarketingBots.kindReferral'),
    analytics: t('adminMarketingBots.kindAnalytics'),
    custom: t('adminMarketingBots.kindCustom'),
  };
  const kindHelp: Record<BotKind, string> = {
    director: t('adminMarketingBots.kindDirectorHelp'),
    content: t('adminMarketingBots.kindContentHelp'),
    seo: t('adminMarketingBots.kindSeoHelp'),
    aeo: t('adminMarketingBots.kindAeoHelp'),
    social: t('adminMarketingBots.kindSocialHelp'),
    email: t('adminMarketingBots.kindEmailHelp'),
    ads: t('adminMarketingBots.kindAdsHelp'),
    referral: t('adminMarketingBots.kindReferralHelp'),
    analytics: t('adminMarketingBots.kindAnalyticsHelp'),
    custom: t('adminMarketingBots.kindCustomHelp'),
  };
  const cadence: Record<Cadence, string> = {
    manual: t('adminMarketingBots.cadenceManual'),
    daily: t('adminMarketingBots.cadenceDaily'),
    weekly: t('adminMarketingBots.cadenceWeekly'),
  };
  const output: Record<OutputKind, string> = {
    blog: t('adminMarketingBots.outputBlog'),
    landing: t('adminMarketingBots.outputLanding'),
    seo_brief: t('adminMarketingBots.outputSeoBrief'),
    aeo_brief: t('adminMarketingBots.outputAeoBrief'),
    social: t('adminMarketingBots.outputSocial'),
    email: t('adminMarketingBots.outputEmail'),
    ad: t('adminMarketingBots.outputAd'),
    report: t('adminMarketingBots.outputReport'),
  };
  const runError: Record<RunError, string> = {
    not_configured: t('adminMarketingBots.errorNotConfigured'),
    provider_error: t('adminMarketingBots.errorProvider'),
    empty_output: t('adminMarketingBots.errorEmpty'),
    save_failed: t('adminMarketingBots.errorSave'),
    grounding_failed: t('adminMarketingBots.errorGrounding'),
  };
  const runStatus: Record<RunStatus, string> = {
    ok: t('adminMarketingBots.statusOk'),
    failed: t('adminMarketingBots.statusFailed'),
    skipped: t('adminMarketingBots.statusSkipped'),
  };
  const table: Record<ReviewTable, string> = {
    content: t('adminMarketingBots.tableContent'),
    social: t('adminMarketingBots.tableSocial'),
    email: t('adminMarketingBots.tableEmail'),
    ad: t('adminMarketingBots.tableAd'),
  };
  const weekday = [
    t('adminMarketingBots.weekdaySun'),
    t('adminMarketingBots.weekdayMon'),
    t('adminMarketingBots.weekdayTue'),
    t('adminMarketingBots.weekdayWed'),
    t('adminMarketingBots.weekdayThu'),
    t('adminMarketingBots.weekdayFri'),
    t('adminMarketingBots.weekdaySat'),
  ];
  return { kind, kindHelp, cadence, output, runError, runStatus, table, weekday };
}

/** A stored instant as the UTC minute it happened, which is what the cron runs on. */
export function utcMinute(t: T, iso: string | null): string {
  if (!iso) return t('adminMarketingBots.never');
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return t('adminMarketingBots.never');
  return t('adminMarketingBots.utcTime', { time: d.toISOString().slice(0, 16).replace('T', ' ') });
}
