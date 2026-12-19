// /home, Bubaly Bot first. Signing in opens a conversation, not a dashboard:
// Bubaly greets the member, says in one line what needs them, and the composer
// is ready. Everything else is context around that conversation.
//
//  - Desktop (lg+): a centre column (max-w-3xl) with the hero and conversation,
//    then Needs your OK, Working on and Done for you. On xl+ a right rail holds
//    Today and the family; between lg and xl they sit in the column.
//  - Phone: chat first. Chips under the greeting open each section in a
//    bottom sheet, so nothing pushes the conversation down.
//
// Data: lib/bubaly-home/load.ts. Each section sits in its own WidgetBoundary,
// so one that meets an unexpected shape cannot take the conversation down.
import Link from 'next/link';
import { LayoutGrid } from 'lucide-react';
import { NeedsAttention } from '@/components/concierge/needs-attention';
import { WorkingOn } from '@/components/concierge/working-on';
import { CompletedByBubaly } from '@/components/concierge/completed-by-bubaly';
import { WidgetBoundary } from '@/components/ui/widget-boundary';
import { getTranslations } from '@/lib/i18n/server';
import type { BubalyHomeData } from '@/lib/bubaly-home/load';
import { BubalyHero } from './bubaly-hero';
import { FamilyBots } from './family-bots';
import { StatusChips, type StatusChipSection } from './status-chips';
import { TodayRail } from './today-rail';

export async function BubalyHome({ data }: { data: BubalyHomeData }) {
  const t = await getTranslations();
  const engineLabel = data.engine === 'personal'
    ? t('bubalyHome.engine.personal')
    : data.engine === 'family' ? t('bubalyHome.engine.family') : t('bubalyHome.engine.offline');

  // One builder per section, so the column, the rail and the phone's sheets
  // draw the same thing; `copy` keeps heading ids unique per copy.
  const needs = () => (
    <NeedsAttention
      items={data.needs.items}
      more={data.needs.more}
      headline={data.needs.headline}
      approvals={data.needs.approvals}
      moneyApprovalKinds={data.needs.moneyApprovalKinds}
      recommendationBodies={data.needs.recommendationBodies}
      canDecide={data.manager}
      seeAllHref="/dashboard/needs-you"
      unavailable={data.needs.unavailable}
      retryHref="/home"
    />
  );
  const working = () => <WorkingOn familyId={data.familyId} initial={data.working} historyHref="/dashboard/concierge/runs" />;
  const done = () => (
    <CompletedByBubaly items={data.completed.items} error={data.completed.error}
      historyHref="/dashboard/concierge/runs?state=done" retryHref="/home" />
  );
  const today = (copy: string) => (
    <TodayRail
      schedule={data.today.schedule}
      tasks={data.today.tasks}
      scheduleUnavailable={data.today.scheduleUnavailable}
      dueUnavailable={data.today.dueUnavailable}
      insightsUnavailable={data.today.insightsUnavailable}
      members={data.members}
      headingId={`bubaly-home-today-${copy}`}
    />
  );
  const family = (copy: string) => <FamilyBots members={data.members} canInvite={data.manager} headingId={`bubaly-home-family-${copy}`} />;

  const sections: StatusChipSection[] = [
    { key: 'needs', label: data.manager ? t('bubalyHome.chips.needsOk') : t('bubalyHome.chips.needsYou'), count: data.counts.needs, tone: 'attention',
      content: <WidgetBoundary label="home-needs-sheet">{needs()}</WidgetBoundary> },
    { key: 'today', label: t('bubalyHome.chips.today'), count: data.counts.today,
      content: <WidgetBoundary label="home-today-sheet">{today('sheet')}</WidgetBoundary> },
    { key: 'working', label: t('bubalyHome.chips.working'), count: data.counts.working,
      content: <WidgetBoundary label="home-working-sheet">{working()}</WidgetBoundary> },
    { key: 'done', label: t('bubalyHome.chips.done'), count: data.counts.done,
      content: <WidgetBoundary label="home-done-sheet">{done()}</WidgetBoundary> },
    { key: 'family', label: t('bubalyHome.chips.family'), count: null,
      content: <WidgetBoundary label="home-family-sheet">{family('sheet')}</WidgetBoundary> },
  ];

  return (
    <div className="relative pb-[calc(2rem+var(--safe-bottom))] lg:pb-16">
      <div className="mx-auto grid w-full max-w-6xl gap-10 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="mx-auto w-full min-w-0 max-w-3xl">
          <BubalyHero
            className="pt-2 sm:pt-6"
            greeting={data.greeting}
            statusLine={data.statusLine}
            engine={data.engine}
            engineLabel={engineLabel}
            memberName={data.memberFirstName || null}
            suggestions={data.suggestions}
            chips={<StatusChips sections={sections} label={t('bubalyHome.chips.label')} />}
          />

          <div className="mt-14 hidden space-y-12 lg:block">
            <WidgetBoundary label="home-needs">{needs()}</WidgetBoundary>
            <div className="grid gap-10 rounded-3xl border border-border bg-surface/30 p-6 md:grid-cols-2 xl:hidden">
              <WidgetBoundary label="home-today">{today('column')}</WidgetBoundary>
              <WidgetBoundary label="home-family">{family('column')}</WidgetBoundary>
            </div>
            <WidgetBoundary label="home-working">{working()}</WidgetBoundary>
            <WidgetBoundary label="home-done">{done()}</WidgetBoundary>
          </div>

          <p className="mt-12 text-center">
            <Link href="/home?view=classic" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-muted transition hover:text-brand-text focus-ring">
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden /> {t('bubalyHome.classicLink')}
            </Link>
          </p>
        </div>

        <aside className="hidden min-w-0 xl:block" aria-label={t('bubalyHome.railLabel')}>
          <div className="sticky top-24 space-y-10 rounded-3xl border border-border bg-surface/30 p-5 backdrop-blur-sm">
            <WidgetBoundary label="home-today-rail">{today('rail')}</WidgetBoundary>
            <WidgetBoundary label="home-family-rail">{family('rail')}</WidgetBoundary>
          </div>
        </aside>
      </div>
    </div>
  );
}
