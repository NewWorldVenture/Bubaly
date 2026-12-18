/**
 * Every outside service Bubaly runs on, what it is measured by, and how the
 * owner upgrades it.
 *
 * Pure data. The Services & Growth screen (/admin/growth), the warning banner
 * and the daily capacity cron all read this one list, so a limit changes in one
 * place. Prices are the providers' list prices as checked on 2026-12-18; the
 * provider's own checkout shows the real figure before anything is paid, and
 * nothing here ever charges a card by itself.
 *
 * Two kinds of upgrade:
 *  - `api`: Bubaly can change the plan through the provider's own API after the
 *    owner presses Upgrade and confirms the exact new size and monthly cost.
 *    Only the Supabase compute size works this way, and only once the Supabase
 *    organization is on a paid plan (Supabase refuses compute add-ons on Free).
 *  - `link`: the provider takes payment details or terms only on its own site,
 *    so the button opens the exact billing page in a new tab. After paying
 *    there the owner presses "I upgraded" and the limits here follow.
 */

export type ServiceId =
  | 'supabase_main'
  | 'supabase_bot'
  | 'vercel'
  | 'github'
  | 'openrouter'
  | 'oracle'
  | 'resend'
  | 'twilio'
  | 'stripe'
  | 'google_oauth';

/** How a reading accumulates, which decides how its trend is projected. */
export type MetricKind =
  /** Grows and stays (database size). Projected from its slope over time. */
  | 'cumulative'
  /** Resets on the first of the month (Actions minutes). Projected by pace. */
  | 'monthly'
  /** Resets every day (free AI requests, deployments). Today's value only. */
  | 'daily';

export type Unit = 'bytes' | 'count' | 'minutes' | 'requests';

export type PlanLimit = {
  /** Plan id as the owner would say it: free, pro, paid. */
  plan: string;
  /** The ceiling on this plan, in the metric's unit. null = no fixed ceiling. */
  limit: number | null;
};

export type MetricDef = {
  id: string;
  /** i18n key for the metric's short name. */
  labelKey: string;
  kind: MetricKind;
  unit: Unit;
  limits: PlanLimit[];
};

export type UpgradeStep = {
  /** The plan this step moves to. */
  toPlan: string;
  /** i18n key naming the new plan in the owner's words. */
  toPlanKey: string;
  /** Monthly list price in USD, or null when it is a one-time top-up or usage-based. */
  monthlyUsd: number | null;
  /** One-time price in USD (an OpenRouter credit top-up), when there is one. */
  oneTimeUsd?: number;
  /** i18n key for what the upgrade gets, in one short sentence. */
  gainKey: string;
};

export type ServiceDef = {
  id: ServiceId;
  /** Brand name; not translated. */
  name: string;
  /** i18n key for one line on what Bubaly uses it for. */
  roleKey: string;
  /** The plan Bubaly is on when nothing else says otherwise (as of 2026-12-18). */
  defaultPlan: string;
  metrics: MetricDef[];
  upgrade: {
    mode: 'api' | 'link';
    /** The provider's own billing page. Always https and on the provider's domain. */
    url: string;
    /** The next step up from each plan. A plan with no entry has no next step here. */
    next: Record<string, UpgradeStep>;
  };
  /** Server env vars that let the screen read live usage. Never NEXT_PUBLIC_. */
  envVars: string[];
};

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

export const SERVICES: ServiceDef[] = [
  {
    id: 'supabase_main',
    name: 'Supabase · Bubaly',
    roleKey: 'serviceGrowth.role.supabaseMain',
    defaultPlan: 'free',
    metrics: [
      {
        id: 'db_size',
        labelKey: 'serviceGrowth.metric.dbSize',
        kind: 'cumulative',
        unit: 'bytes',
        // Free: 500 MB per project. Pro: 8 GB included, then disk grows by
        // itself at $0.125 per GB, so 8 GB is where extra cost starts.
        limits: [{ plan: 'free', limit: 500 * MB }, { plan: 'pro', limit: 8 * GB }],
      },
      {
        id: 'storage_size',
        labelKey: 'serviceGrowth.metric.fileStorage',
        kind: 'cumulative',
        unit: 'bytes',
        limits: [{ plan: 'free', limit: 1 * GB }, { plan: 'pro', limit: 100 * GB }],
      },
    ],
    upgrade: {
      mode: 'api',
      url: 'https://supabase.com/dashboard/org/_/billing?panel=subscriptionPlan',
      next: {
        free: {
          toPlan: 'pro',
          toPlanKey: 'serviceGrowth.plan.supabasePro',
          monthlyUsd: 25,
          gainKey: 'serviceGrowth.gain.supabasePro',
        },
      },
    },
    envVars: ['SUPABASE_MANAGEMENT_TOKEN', 'SUPABASE_ORG_SLUG'],
  },
  {
    id: 'supabase_bot',
    name: 'Supabase · bubaly-bot',
    roleKey: 'serviceGrowth.role.supabaseBot',
    defaultPlan: 'free',
    metrics: [
      {
        id: 'db_size',
        labelKey: 'serviceGrowth.metric.dbSize',
        kind: 'cumulative',
        unit: 'bytes',
        limits: [{ plan: 'free', limit: 500 * MB }, { plan: 'pro', limit: 8 * GB }],
      },
    ],
    upgrade: {
      mode: 'api',
      url: 'https://supabase.com/dashboard/org/_/billing?panel=subscriptionPlan',
      next: {
        free: {
          toPlan: 'pro',
          toPlanKey: 'serviceGrowth.plan.supabasePro',
          monthlyUsd: 25,
          gainKey: 'serviceGrowth.gain.supabasePro',
        },
      },
    },
    envVars: ['SUPABASE_MANAGEMENT_TOKEN', 'BUBALY_BOT_SUPABASE_REF'],
  },
  {
    id: 'vercel',
    name: 'Vercel',
    roleKey: 'serviceGrowth.role.vercel',
    defaultPlan: 'pro',
    metrics: [
      {
        id: 'deployments_today',
        labelKey: 'serviceGrowth.metric.deploymentsToday',
        kind: 'daily',
        unit: 'count',
        limits: [{ plan: 'hobby', limit: 100 }, { plan: 'pro', limit: 6000 }, { plan: 'pro_budget', limit: 6000 }],
      },
    ],
    upgrade: {
      mode: 'link',
      url: 'https://vercel.com/newworldventure/~/settings/billing',
      next: {
        hobby: {
          toPlan: 'pro',
          toPlanKey: 'serviceGrowth.plan.vercelPro',
          monthlyUsd: 20,
          gainKey: 'serviceGrowth.gain.vercelPro',
        },
        pro: {
          toPlan: 'pro_budget',
          toPlanKey: 'serviceGrowth.plan.vercelBudget',
          monthlyUsd: null,
          gainKey: 'serviceGrowth.gain.vercelBudget',
        },
      },
    },
    envVars: ['VERCEL_API_TOKEN', 'VERCEL_TEAM_ID'],
  },
  {
    id: 'github',
    name: 'GitHub',
    roleKey: 'serviceGrowth.role.github',
    defaultPlan: 'pro',
    metrics: [
      {
        id: 'actions_minutes',
        labelKey: 'serviceGrowth.metric.actionsMinutes',
        kind: 'monthly',
        unit: 'minutes',
        // With a budget, minutes past 3,000 are billed; 3,000 is still where cost starts.
        limits: [{ plan: 'free', limit: 2000 }, { plan: 'pro', limit: 3000 }, { plan: 'pro_budget', limit: 3000 }],
      },
    ],
    upgrade: {
      mode: 'link',
      url: 'https://github.com/settings/billing',
      next: {
        free: {
          toPlan: 'pro',
          toPlanKey: 'serviceGrowth.plan.githubPro',
          monthlyUsd: 4,
          gainKey: 'serviceGrowth.gain.githubPro',
        },
        pro: {
          toPlan: 'pro_budget',
          toPlanKey: 'serviceGrowth.plan.githubBudget',
          monthlyUsd: null,
          gainKey: 'serviceGrowth.gain.githubBudget',
        },
      },
    },
    envVars: ['GITHUB_BILLING_TOKEN', 'GITHUB_BILLING_USER'],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    roleKey: 'serviceGrowth.role.openrouter',
    defaultPlan: 'free',
    metrics: [
      {
        id: 'free_requests_today',
        labelKey: 'serviceGrowth.metric.freeAiRequests',
        kind: 'daily',
        unit: 'requests',
        limits: [{ plan: 'free', limit: 50 }, { plan: 'credits', limit: 1000 }],
      },
    ],
    upgrade: {
      mode: 'link',
      url: 'https://openrouter.ai/settings/credits',
      next: {
        free: {
          toPlan: 'credits',
          toPlanKey: 'serviceGrowth.plan.openrouterCredits',
          monthlyUsd: null,
          oneTimeUsd: 10,
          gainKey: 'serviceGrowth.gain.openrouterCredits',
        },
      },
    },
    envVars: ['OPENROUTER_API_KEY'],
  },
  {
    id: 'oracle',
    name: 'Oracle Cloud',
    roleKey: 'serviceGrowth.role.oracle',
    defaultPlan: 'free',
    metrics: [],
    upgrade: {
      mode: 'link',
      url: 'https://cloud.oracle.com/',
      next: {
        free: {
          toPlan: 'payg',
          toPlanKey: 'serviceGrowth.plan.oraclePayg',
          monthlyUsd: null,
          gainKey: 'serviceGrowth.gain.oraclePayg',
        },
      },
    },
    envVars: [],
  },
  {
    id: 'resend',
    name: 'Resend',
    roleKey: 'serviceGrowth.role.resend',
    defaultPlan: 'free',
    metrics: [],
    upgrade: {
      mode: 'link',
      url: 'https://resend.com/settings/billing',
      next: {
        free: {
          toPlan: 'pro',
          toPlanKey: 'serviceGrowth.plan.resendPro',
          monthlyUsd: 20,
          gainKey: 'serviceGrowth.gain.resendPro',
        },
      },
    },
    envVars: [],
  },
  {
    id: 'twilio',
    name: 'Twilio',
    roleKey: 'serviceGrowth.role.twilio',
    defaultPlan: 'trial',
    metrics: [],
    upgrade: {
      mode: 'link',
      url: 'https://console.twilio.com/us1/billing/manage-billing/billing-overview',
      next: {
        trial: {
          toPlan: 'paid',
          toPlanKey: 'serviceGrowth.plan.twilioPaid',
          monthlyUsd: null,
          gainKey: 'serviceGrowth.gain.twilioPaid',
        },
      },
    },
    envVars: [],
  },
  {
    id: 'stripe',
    name: 'Stripe',
    roleKey: 'serviceGrowth.role.stripe',
    defaultPlan: 'standard',
    metrics: [],
    upgrade: { mode: 'link', url: 'https://dashboard.stripe.com/settings/billing', next: {} },
    envVars: [],
  },
  {
    id: 'google_oauth',
    name: 'Google sign-in',
    roleKey: 'serviceGrowth.role.googleOauth',
    defaultPlan: 'testing',
    metrics: [],
    upgrade: {
      mode: 'link',
      url: 'https://console.cloud.google.com/auth/audience',
      next: {
        testing: {
          toPlan: 'published',
          toPlanKey: 'serviceGrowth.plan.googlePublished',
          monthlyUsd: null,
          gainKey: 'serviceGrowth.gain.googlePublished',
        },
      },
    },
    envVars: [],
  },
];

export function serviceById(id: string): ServiceDef | undefined {
  return SERVICES.find((s) => s.id === id);
}

/** The ceiling for one metric on one plan; null when the plan has no fixed ceiling or is unknown. */
export function limitFor(metric: MetricDef, plan: string): number | null {
  return metric.limits.find((l) => l.plan === plan)?.limit ?? null;
}

/** Every plan id a service knows, for validating an "I upgraded" press. */
export function knownPlans(service: ServiceDef): string[] {
  const plans = new Set<string>([service.defaultPlan]);
  for (const m of service.metrics) for (const l of m.limits) plans.add(l.plan);
  for (const [from, step] of Object.entries(service.upgrade.next)) {
    plans.add(from);
    plans.add(step.toPlan);
  }
  return [...plans];
}
