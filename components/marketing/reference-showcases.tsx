import Link from 'next/link';
import { getTranslations } from '@/lib/i18n/server';
import {
  ArrowLeftRight,
  ArrowRight,
  Bell,
  Bot,
  CalendarDays,
  Check,
  CheckCircle2,
  CheckSquare2,
  ChevronRight,
  Circle,
  Cloud,
  FileText,
  GraduationCap,
  Heart,
  HeartPulse,
  Home,
  HousePlus,
  Inbox,
  Link2,
  Mail,
  MapPin,
  MessagesSquare,
  Network,
  PartyPopper,
  PhoneCall,
  PlayCircle,
  Plus,
  ScanLine,
  ShieldCheck,
  ShoppingBasket,
  Smartphone,
  Sparkles,
  Tablet,
  Ticket,
  UserRoundCheck,
  UtensilsCrossed,
  Users,
  UsersRound,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { getPublicStats } from '@/lib/marketing/stats';
import { familiesNote } from '@/lib/marketing/format';
import { DEFAULT_TILES, type TileSize, type TileWidget } from '@/lib/display/tiles';
import { COMPETITORS } from '@/lib/migrate/competitors';
import { SampleBadge } from '@/components/marketing/visual-mocks';

const tones = {
  violet: 'border-violet-500/20 bg-violet-500/10 text-violet-400',
  green: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400',
  orange: 'border-orange-500/20 bg-orange-500/10 text-orange-400',
  blue: 'border-blue-500/20 bg-blue-500/10 text-blue-400',
  pink: 'border-pink-500/20 bg-pink-500/10 text-pink-400',
} as const;

type Tone = keyof typeof tones;

function ReferencePage({ children }: { children: React.ReactNode }) {
  return (
    <div className="soft-grid-bg min-h-dvh overflow-hidden text-fg transition-colors duration-300">
      {children}
    </div>
  );
}

function GradientText({ children }: { children: React.ReactNode }) {
  return (
    <span className="bg-gradient-to-r from-[#4c8df6] via-[#7755f6] to-[#a847e7] bg-clip-text text-transparent">
      {children}
    </span>
  );
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex h-[30px] items-center gap-2 rounded-full border border-white/[0.07] bg-white/[0.035] px-3 text-[11px] font-medium text-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,.025)]">
      <Sparkles className="h-3.5 w-3.5 text-violet-400" />
      {children}
    </span>
  );
}

function TopicIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: Tone }) {
  return (
    <span className={cn('mx-auto grid h-14 w-14 place-items-center rounded-full border bg-white/[0.035] shadow-[inset_0_1px_0_rgba(255,255,255,.04),0_12px_32px_rgba(0,0,0,.22)]', tones[tone])}>
      <Icon className="h-7 w-7" strokeWidth={2.2} />
    </span>
  );
}

function SquareIcon({ icon: Icon, tone = 'violet', className }: { icon: LucideIcon; tone?: Tone; className?: string }) {
  return (
    <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg border', tones[tone], className)}>
      <Icon className="h-[19px] w-[19px]" strokeWidth={2} />
    </span>
  );
}

function PrimaryButton({ href = '/signup', children }: { href?: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex h-12 items-center justify-center gap-3 rounded-xl bg-gradient-to-r from-[#435df0] to-[#7834e9] px-6 text-[13px] font-semibold text-brand-fg shadow-[0_10px_32px_rgba(91,61,236,.24)] transition hover:brightness-110">
      {children}
    </Link>
  );
}

function OutlineButton({ href = '/how-it-works', children }: { href?: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex h-12 items-center justify-center gap-3 rounded-xl border border-white/25 bg-white/[0.015] px-6 text-[13px] font-semibold transition hover:bg-white/[0.05]">
      <PlayCircle className="h-[18px] w-[18px]" />
      {children}
    </Link>
  );
}

function TinyAvatar({ index = 0, className }: { index?: number; className?: string }) {
  const palette = [
    'from-[#d39a72] via-[#f2c49f] to-[#5a2c23]',
    'from-[#f0c18f] via-[#9e603f] to-[#271714]',
    'from-[#f4c4a0] via-[#df936d] to-[#603329]',
    'from-[#d7a47c] via-[#f1c5a2] to-[#4b2b25]',
    'from-[#c98760] via-[#e6ab82] to-[#34211d]',
  ];
  return (
    <span className={cn('relative inline-block shrink-0 overflow-hidden rounded-full border border-white/45 bg-gradient-to-b', palette[index % palette.length], className)}>
      <span className="absolute left-1/2 top-[18%] h-[42%] w-[43%] -translate-x-1/2 rounded-full bg-[#f2bd94]" />
      <span className="absolute -bottom-[20%] left-1/2 h-[58%] w-[75%] -translate-x-1/2 rounded-[50%] bg-[#dce5e1]" />
      <span className="absolute left-1/2 top-[12%] h-[22%] w-[53%] -translate-x-1/2 rounded-t-full bg-[#38251f]" />
    </span>
  );
}

function FeatureCard({
  id,
  icon,
  tone,
  title,
  description,
  children,
  row = 1,
  className,
}: {
  id?: string;
  icon: LucideIcon;
  tone: Tone;
  title: string;
  description: string;
  children: React.ReactNode;
  row?: 1 | 2 | 3;
  className?: string;
}) {
  // Each row of the grid has its own fixed height so the mocks line up; the
  // third row (Kitchen Mode, Switch to Bubaly) is the shortest.
  const ROW_HEIGHT = { 1: 'h-[374px]', 2: 'h-[350px]', 3: 'h-[330px]' } as const;
  return (
    <article id={id} className={cn('dark flex scroll-mt-24 flex-col rounded-[14px] border border-white/[0.09] bg-[#08111c]/90 p-[13px] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.025),0_20px_50px_rgba(0,0,0,.2)]', ROW_HEIGHT[row], className)}>
      <div className="flex items-center gap-2.5">
        <SquareIcon icon={icon} tone={tone} />
        <h3 className="text-[13px] font-semibold tracking-[-0.01em]">{title}</h3>
      </div>
      <p className="mt-3 min-h-[76px] text-[12px] leading-[18px] text-white/75">{description}</p>
      <div className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-[12px] border border-white/[0.08] bg-gradient-to-br from-white/[0.05] to-white/[0.018] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,.02)]">
        {children}
      </div>
    </article>
  );
}

// Catalogue KEYS, not copy. The `\n` that used to sit inside each label is
// gone with them: a line break belongs to English's word lengths, and German
// "Aufgaben verwalten" breaks in a different place than "Manage Tasks". The
// heading wraps on its own now (`whitespace-pre-line` became `text-balance`).
const FEATURE_TOPICS = [
  [CalendarDays, 'featureTopics.organizeSchedules', 'violet'],
  [CheckSquare2, 'featureTopics.manageTasks', 'green'],
  [UtensilsCrossed, 'featureTopics.planMeals', 'orange'],
  [GraduationCap, 'featureTopics.stayOnTopOfSchool', 'blue'],
  [Heart, 'featureTopics.healthWellness', 'pink'],
  [Home, 'featureTopics.homeManagement', 'blue'],
  [Bot, 'featuresPage.topicBot', 'violet'],
] as const;

export async function FeaturesReferencePage() {
  const t = await getTranslations();
  return (
    <ReferencePage>
      <div className="mx-auto w-full max-w-[1024px] px-5 pb-2 pt-[26px] sm:px-7">
        <section className="text-center">
          <Eyebrow>{t('referenceShowcases.eyebrow')}</Eyebrow>
          <h1 className="mt-3 text-balance text-[38px] font-extrabold leading-[1.06] tracking-[-0.035em] sm:text-[48px]">
            {t('featuresPage.titleLead')}{' '}
            <GradientText>{t('featuresPage.titleAccent')}</GradientText>
          </h1>
          <p className="mx-auto mt-3.5 max-w-[590px] text-balance text-[15px] leading-6 text-white/72">
            {t('featuresPage.subtitle')}
          </p>
        </section>

        <section className="mx-auto mt-7 grid max-w-[842px] grid-cols-2 gap-y-7 sm:grid-cols-4 lg:grid-cols-7">
          {FEATURE_TOPICS.map(([Icon, title, tone]) => (
            <div key={title} className="text-center">
              <TopicIcon icon={Icon} tone={tone} />
              <h2 className="mt-2.5 text-balance text-[15px] font-semibold leading-[21px]">{t(title)}</h2>
            </div>
          ))}
        </section>

        {/* Outcome first: the six cards the homepage rail deep-links to lead,
            and everything else on the grid is there as supporting proof. */}
        <section className="mt-4 border-t border-white/[0.07] pt-[14px] text-center">
          <h2 className="text-[27px] font-bold tracking-[-0.025em]">{t('featuresPage.byOutcome')}</h2>
          <p className="mt-1.5 text-[13px] text-white/65">{t('featuresPage.supportingProof')}</p>
        </section>

        <section className="mt-[18px] grid gap-[14px] px-0 sm:grid-cols-2 lg:grid-cols-4 lg:px-[14px]">
          <FeatureCard
            id="smart-calendar"
            icon={CalendarDays}
            tone="violet"
            title={t('featureCards.smartCalendar')}
            description={t('featureCards.smartCalendarBody')}
          >
            <MiniCalendar />
          </FeatureCard>
          <FeatureCard
            id="tasks-chores"
            icon={CheckSquare2}
            tone="green"
            title={t('featureCards.tasksChores')}
            description={t('featureCards.tasksChoresBody')}
          >
            <TaskList />
          </FeatureCard>
          <FeatureCard
            id="meal-planning"
            icon={UtensilsCrossed}
            tone="orange"
            title={t('featureCards.mealPlanning')}
            description={t('featureCards.mealPlanningBody')}
          >
            <MealPlan />
          </FeatureCard>
          <FeatureCard
            icon={ShoppingBasket}
            tone="green"
            title={t('featureCards.groceryLists')}
            description={t('featureCards.groceryListsBody')}
          >
            <GroceryList />
          </FeatureCard>
          <FeatureCard
            id="school-hub"
            icon={GraduationCap}
            tone="blue"
            title={t('featureCards.schoolHub')}
            description={t('featureCards.schoolHubBody')}
            row={2}
          >
            <SchoolList />
          </FeatureCard>
          <FeatureCard
            id="health-medications"
            icon={HeartPulse}
            tone="pink"
            title={t('featureCards.healthMedications')}
            description={t('featureCards.healthMedicationsBody')}
            row={2}
          >
            <HealthList />
          </FeatureCard>
          <FeatureCard
            id="home-management"
            icon={HousePlus}
            tone="green"
            title={t('featureCards.homeManagement')}
            description={t('featureCards.homeManagementBody')}
            row={2}
          >
            <HomeList />
          </FeatureCard>
          <FeatureCard
            icon={Bot}
            tone="violet"
            title={t('featureCards.aiFamilyAssistant')}
            description={t('featureCards.aiFamilyAssistantBody')}
            row={2}
          >
            <AssistantChat />
          </FeatureCard>
          <FeatureCard
            id="kitchen-mode"
            icon={Tablet}
            tone="orange"
            title={t('featureCards.kitchenMode')}
            description={t('featureCards.kitchenModeBody')}
            row={3}
            className="lg:col-span-2"
          >
            <KitchenTiles />
          </FeatureCard>
          <FeatureCard
            id="switching"
            icon={ArrowLeftRight}
            tone="blue"
            title={t('featureCards.switching')}
            description={t('featureCards.switchingBody')}
            row={3}
            className="lg:col-span-2"
          >
            <SwitchingList />
          </FeatureCard>
        </section>

        <MoreTodayPanel />
        <ComingSoonPanel />

        <section className="dark mx-0 mt-[18px] grid h-auto min-h-[105px] items-center gap-5 rounded-[13px] border border-white/[0.09] bg-[radial-gradient(circle_at_55%_0%,rgba(82,63,232,.15),transparent_46%),linear-gradient(110deg,rgba(89,48,189,.13),rgba(8,17,28,.9))] px-7 py-5 text-white sm:mx-[14px] lg:flex lg:h-[109px] lg:py-3">
          <div className="flex items-center gap-5 lg:min-w-0 lg:flex-1">
            <Sparkles className="hidden h-10 w-10 shrink-0 text-violet-400 sm:block" strokeWidth={1.7} />
            <div>
              <h2 className="text-[19px] font-semibold tracking-[-0.02em]">{t('referenceShowcases.oneAppEveryPartOf')}</h2>
              <p className="mt-1 text-[13px] leading-5 text-white/68">{t('referenceShowcases.fromDailyRoutinesToLifes')}<br className="hidden xl:block" />{' '}{t('referenceShowcases.soYouCanFocusOn')}</p>
            </div>
          </div>
          <PrimaryButton>{t('referenceShowcases.getStartedFree')}</PrimaryButton>
          <OutlineButton>{t('referenceShowcases.seeHowItWorks')}</OutlineButton>
        </section>

        <TrustStrip />
      </div>
    </ReferencePage>
  );
}

async function MiniCalendar() {
  const t = await getTranslations();
  const days = ['28', '29', '30', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '1'];
  return (
    <div className="relative h-full text-[8px] text-white/65">
      <div className="flex items-center justify-between text-[10px] text-white/85"><span>{t('referenceShowcases.may2024')}</span><span className="text-white/45">⌄　×</span></div>
      <div className="mt-3 grid grid-cols-7 gap-y-2 text-center text-[6px] text-white/55">{['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((day) => <span key={day}>{day}</span>)}</div>
      <div className="mt-1.5 grid grid-cols-7 gap-y-2 text-center">
        {days.map((day, index) => <span key={`${day}-${index}`} className={cn(index < 3 && 'text-white/30', index === 11 && 'mx-auto grid h-5 w-5 place-items-center rounded-full bg-violet-600 text-white')}>{day}</span>)}
      </div>
      <div className="absolute left-[43px] top-[66px] w-[112px] rounded-md border border-blue-400/30 bg-blue-600/25 px-2 py-1 text-[8px] leading-[10px] text-white">{t('referenceShowcases.schoolDropOff')}<br /><span className="text-white/55">8:00 AM</span></div>
      <div className="absolute left-[43px] top-[95px] w-[112px] rounded-md border border-violet-400/30 bg-violet-600/25 px-2 py-1 text-[8px] leading-[10px] text-white">{t('referenceShowcases.soccerPractice')}<br /><span className="text-white/55">4:00 PM</span></div>
      <div className="absolute left-[43px] top-[124px] w-[112px] rounded-md border border-fuchsia-400/30 bg-fuchsia-600/20 px-2 py-1 text-[8px] leading-[10px] text-white">{t('referenceShowcases.pianoLesson')}<br /><span className="text-white/55">5:30 PM</span></div>
      <div className="absolute left-[43px] top-[153px] w-[112px] rounded-md border border-rose-400/30 bg-rose-600/20 px-2 py-1 text-[8px] leading-[10px] text-white">{t('referenceShowcases.familyDinner')}<br /><span className="text-white/55">7:00 PM</span></div>
    </div>
  );
}

async function TaskList() {
  const t = await getTranslations();
  const rows = [[t('referenceShowcases.takeOutTheTrash'), t('referenceShowcases.liam')], [t('referenceShowcases.waterPlants'), 'Emma'], [t('referenceShowcases.setTheTable'), t('referenceShowcases.olivia')], [t('referenceShowcases.loadDishwasher'), t('referenceShowcases.noah')]];
  return (
    <div>
      <p className="mb-2.5 text-[10px] font-semibold">{t('referenceShowcases.todaysChores')}</p>
      <div className="space-y-2.5">
        {rows.map(([task, name], index) => (
          <div key={task} className="flex items-center gap-2">
            <TinyAvatar index={index} className="h-[22px] w-[22px]" />
            <div className="min-w-0 flex-1"><p className="truncate text-[9px]">{task}</p><p className="text-[7px] text-white/45">{name}</p></div>
            {index < 2 ? <Check className="h-[18px] w-[18px] rounded-full bg-emerald-400/80 p-1 text-white" /> : <Circle className="h-[18px] w-[18px] text-white/40" />}
          </div>
        ))}
      </div>
    </div>
  );
}

async function MealPlan() {
  const t = await getTranslations();
  const meals = [['Mon', t('referenceShowcases.garlicButterSalmon'), t('referenceShowcases.withAsparagus')], ['Tue', t('referenceShowcases.chickenTacos'), t('referenceShowcases.withRice')], ['Wed', t('referenceShowcases.spaghettiBolognese'), t('referenceShowcases.withSalad')], ['Thu', t('referenceShowcases.teriyakiChicken'), t('referenceShowcases.withVeggies')]];
  return (
    <div className="-m-3 flex h-[calc(100%+24px)] flex-col">
      <p className="px-3 pt-3 text-[10px] font-semibold">{t('referenceShowcases.thisWeeksPlan')}</p>
      <div className="flex-1 space-y-4 px-3 pt-3">
        {meals.map(([day, meal, side]) => <div key={day} className="grid grid-cols-[27px_1fr] text-[9px] leading-[12px]"><span className="text-white/55">{day}</span><span>{meal}<br /><span className="text-white/72">{side}</span></span></div>)}
      </div>
      <div className="border-t border-white/[0.07] px-3 py-2 text-center text-[9px] text-violet-300">{t('referenceShowcases.viewFullPlan')}</div>
    </div>
  );
}

async function GroceryList() {
  const t = await getTranslations();
  const items = [t('referenceShowcases.milk'), t('referenceShowcases.eggs'), t('referenceShowcases.chickenBreast'), t('referenceShowcases.broccoli'), t('referenceShowcases.avocados'), t('referenceShowcases.wholeWheatBread')];
  return (
    <div className="-m-3 flex h-[calc(100%+24px)] flex-col p-3">
      <p className="mb-2.5 text-[10px] font-semibold">{t('referenceShowcases.myGroceryList')}</p>
      <div className="flex-1 space-y-2.5">{items.map((item) => <p key={item} className="flex items-center gap-2 text-[9px]"><Circle className="h-[13px] w-[13px] text-white/55" />{item}</p>)}</div>
      <div className="rounded-lg border border-white/10 px-2 py-1.5 text-[9px] text-white/55"><Plus className="mr-1 inline h-3 w-3" />{' '}{t('referenceShowcases.addItem')}</div>
    </div>
  );
}

async function SchoolList() {
  const t = await getTranslations();
  const items = [[t('referenceShowcases.mathHomework'), t('referenceShowcases.dueTomorrow')], [t('referenceShowcases.scienceProject'), t('referenceShowcases.dueMay10')], [t('referenceShowcases.fieldTrip'), t('referenceShowcases.may16')]];
  return <ListPanel title={t('referenceShowcases.upcoming')} footer={t('referenceShowcases.viewAllAssignments')}>{items.map(([item, date], i) => <div key={item} className="flex items-center gap-2.5"><span className={cn('grid h-6 w-6 place-items-center rounded-md', ['bg-pink-500/55', 'bg-indigo-500/55', 'bg-blue-500/55'][i])}><FileText className="h-3.5 w-3.5" /></span><div><p className="text-[9px]">{item}</p><p className="text-[7px] text-white/45">{date}</p></div></div>)}</ListPanel>;
}

async function HealthList() {
  const t = await getTranslations();
  const items = [[t('referenceShowcases.liamAllergyMedication'), '8:00 AM'], [t('referenceShowcases.oliviaVitaminD'), '12:00 PM'], [t('referenceShowcases.dentistAppointment'), '3:30 PM']];
  return <ListPanel title={t('referenceShowcases.todaysReminders')} footer={t('referenceShowcases.viewAll')}>{items.map(([item, date], i) => <div key={item} className="flex items-center gap-2.5"><TinyAvatar index={i + 1} className="h-6 w-6" /><div><p className="text-[9px]">{item}</p><p className="text-[7px] text-white/45">{date}</p></div></div>)}</ListPanel>;
}

async function HomeList() {
  const t = await getTranslations();
  const items = [[t('referenceShowcases.hvacFilterChange'), t('referenceShowcases.may5')], [t('referenceShowcases.garageDoorService'), t('referenceShowcases.may20')], [t('referenceShowcases.waterHeaterFlush'), t('referenceShowcases.june2')]];
  return <ListPanel title={t('referenceShowcases.upcoming')} footer={t('referenceShowcases.viewAll')}>{items.map(([item, date], i) => <div key={item} className="flex items-center gap-2.5"><span className="grid h-6 w-6 place-items-center rounded-md bg-white/[0.045]">{i === 0 ? <Wrench className="h-3.5 w-3.5 text-white/60" /> : <HousePlus className="h-3.5 w-3.5 text-white/60" />}</span><div><p className="text-[9px]">{item}</p><p className="text-[7px] text-white/45">{date}</p></div></div>)}</ListPanel>;
}

// The default Kitchen Mode layout, drawn from lib/display/tiles.ts so the card
// cannot show a widget /display does not ship. Labels are the same catalogue
// keys the homepage band uses.
const TILE_LABEL_KEY: Partial<Record<TileWidget, string>> = {
  featured: 'kitchenMode.tileFeatured',
  schedule: 'kitchenMode.tileSchedule',
  timers: 'kitchenMode.tileTimers',
  weather: 'kitchenMode.tileWeather',
  meals: 'kitchenMode.tileMeals',
  chores: 'kitchenMode.tileChores',
  grocery: 'kitchenMode.tileGrocery',
  calendar: 'kitchenMode.tileCalendar',
  members: 'kitchenMode.tileMembers',
};

const TILE_SPAN: Record<TileSize, string> = {
  hero: 'col-span-2 row-span-2',
  md: 'col-span-1 row-span-2',
  lg: 'col-span-2 row-span-2',
  sm: 'col-span-1 row-span-1',
  wide: 'col-span-3 row-span-2',
};

async function KitchenTiles() {
  const t = await getTranslations();
  return (
    <div className="-m-3 flex h-[calc(100%+24px)] flex-col p-3">
      <p className="mb-2.5 text-[10px] font-semibold">{t('kitchenMode.exampleCaption')}</p>
      <div className="grid flex-1 grid-cols-4 grid-rows-5 gap-1" aria-hidden>
        {DEFAULT_TILES.map((tile) => (
          <div
            key={tile.id}
            className={cn(
              'flex items-end rounded-md border border-white/[0.08] px-1.5 py-1 text-[7px] leading-[9px] text-white/75',
              tile.widget === 'featured' ? 'bg-gradient-to-br from-violet-500/40 to-blue-500/25' : 'bg-white/[0.045]',
              TILE_SPAN[tile.size],
            )}
          >
            {TILE_LABEL_KEY[tile.widget] ? t(TILE_LABEL_KEY[tile.widget] as string) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

// The apps a family can import from, read from lib/migrate/competitors.ts —
// the same list the migrate wizard offers, so the card cannot name an import
// the product does not do.
async function SwitchingList() {
  const t = await getTranslations();
  const steps = ['switching.step1', 'switching.step2', 'switching.step3'];
  return (
    <div className="-m-3 flex h-[calc(100%+24px)] flex-col p-3">
      <p className="mb-2.5 text-[10px] font-semibold">{t('switching.importTitle')}</p>
      <ul className="flex flex-wrap gap-1.5">
        {COMPETITORS.map((c) => (
          <li key={c.key} className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.045] px-2 py-1 text-[9px]">
            <Check className="h-3 w-3 text-emerald-400" aria-hidden />
            {c.name}
          </li>
        ))}
      </ul>
      <ol className="mt-auto space-y-1.5 border-t border-white/[0.07] pt-2.5 text-[9px] leading-[12px] text-white/75">
        {steps.map((key, i) => (
          <li key={key} className="flex items-center gap-2">
            <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-violet-600/60 text-[8px] font-bold text-white">{i + 1}</span>
            {t(key)}
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[8px] leading-[11px] text-white/50">{t('switching.privacyLine')}</p>
    </div>
  );
}

function ListPanel({ title, footer, children }: { title: string; footer: string; children: React.ReactNode }) {
  return <div className="-m-3 flex h-[calc(100%+24px)] flex-col p-3"><p className="mb-3 text-[10px] font-semibold">{title}</p><div className="flex-1 space-y-3">{children}</div><div className="rounded-lg border border-white/[0.06] py-2 text-center text-[9px] text-violet-300">{footer}</div></div>;
}

async function AssistantChat() {
  const t = await getTranslations();
  return (
    <div className="-m-3 flex h-[calc(100%+24px)] flex-col p-3 text-[8px] leading-[11px]">
      <div className="ml-auto rounded-lg bg-violet-600 px-2.5 py-2">{t('referenceShowcases.whatsHappeningThisWeek')}</div>
      <div className="mt-2 mr-3 rounded-lg border border-white/[0.06] bg-white/[0.04] px-2.5 py-2">{t('referenceShowcases.youHave6EventsThis')}<br />{t('referenceShowcases.twoChoresDueAnd1Appointment')}</div>
      <div className="mt-2 ml-auto rounded-lg bg-violet-600 px-2.5 py-2">{t('referenceShowcases.planDinnersForTheWeek')}</div>
      <div className="mt-2 mr-3 rounded-lg border border-white/[0.06] bg-white/[0.04] px-2.5 py-2">{t('referenceShowcases.heresYourMealPlan')}<br />{t('referenceShowcases.basedOnYourPreferences')}</div>
      <span className="mx-auto mt-auto h-8 w-8 shrink-0 rounded-full border border-blue-300 bg-[radial-gradient(circle,#fff_0,#48baf7_12%,#8a45e8_42%,#07101b_72%)] shadow-[0_0_15px_rgba(114,80,255,.75)]" />
    </div>
  );
}

async function TrustStrip() {
  const { families } = await getPublicStats();
  const t = await getTranslations();
  // The wrapped variants keep this showcase's deliberate line breaks, which the
  // section renders with `whitespace-pre-line`; the unwrapped keys belong to the
  // primitives TrustStrip, which wraps naturally.
  const items = [
    [ShieldCheck, t('trustStrip.privateByDesign'), t('trustStrip.familyScopedAccessControlsWrapped')],
    [Smartphone, t('trustStrip.responsiveByDesign'), t('trustStrip.webIosAndAndroidLayoutsWrapped')],
    [Cloud, t('trustStrip.sharedUpdates'), t('trustStrip.familyChangesStayInSyncWrapped')],
    [Heart, t('trustStrip.familyCommunity'), familiesNote(t, families)],
  ] as const;
  return (
    <section className="mx-0 mt-[18px] grid gap-6 border-t border-white/[0.06] px-7 py-6 sm:mx-[14px] sm:grid-cols-2 lg:grid-cols-4">
      {items.map(([Icon, title, body]) => <div key={title} className="flex items-center gap-3.5"><Icon className="h-7 w-7 shrink-0 text-violet-400" strokeWidth={1.8} /><div><h3 className="text-[12px] font-semibold">{title}</h3><p className="mt-1 whitespace-pre-line text-[12px] leading-[17px] text-white/62">{body}</p></div></div>)}
    </section>
  );
}

// What else works today, beyond the cards above. Every tile here is live;
// anything still being built goes in COMING_SOON below and carries the badge.
const MORE_TODAY: readonly [LucideIcon, Tone, string, string][] = [
  [Users, 'violet', 'featuresPage.specialistsTitle', 'featuresPage.specialistsBody'],
  [Inbox, 'blue', 'featuresPage.inboxTitle', 'featuresPage.inboxBody'],
  [ScanLine, 'orange', 'featuresPage.snapTitle', 'featuresPage.snapBody'],
  [ShieldCheck, 'green', 'featuresPage.approvalsTitle', 'featuresPage.approvalsBody'],
  [UserRoundCheck, 'pink', 'featuresPage.caregiversTitle', 'featuresPage.caregiversBody'],
  [Network, 'blue', 'featuresPage.treeTitle', 'featuresPage.treeBody'],
  [HeartPulse, 'pink', 'featuresPage.careTitle', 'featuresPage.careBody'],
  [Wallet, 'green', 'featuresPage.moneyTripsTitle', 'featuresPage.moneyTripsBody'],
];

const COMING_SOON: readonly [LucideIcon, string, string][] = [
  [UsersRound, 'featuresPage.soonMemberBotsTitle', 'featuresPage.soonMemberBotsBody'],
  [PhoneCall, 'featuresPage.soonPhoneTitle', 'featuresPage.soonPhoneBody'],
  [MessagesSquare, 'featuresPage.soonChatTitle', 'featuresPage.soonChatBody'],
  [Link2, 'featuresPage.soonLinkedTitle', 'featuresPage.soonLinkedBody'],
  [Ticket, 'featuresPage.soonGuestPassTitle', 'featuresPage.soonGuestPassBody'],
  [PartyPopper, 'featuresPage.soonPartyTitle', 'featuresPage.soonPartyBody'],
];

async function MoreTodayPanel() {
  const t = await getTranslations();
  return (
    <section className="mt-[18px] px-0 lg:px-[14px]">
      <div className="text-center">
        <h2 className="text-balance text-[23px] font-bold tracking-[-0.025em]">{t('featuresPage.moreTitle')}</h2>
        <p className="mt-1.5 text-balance text-[13px] text-white/65">{t('featuresPage.moreBody')}</p>
      </div>
      <ul className="mt-4 grid grid-cols-1 gap-[14px] sm:grid-cols-2 lg:grid-cols-4">
        {MORE_TODAY.map(([Icon, tone, title, body]) => (
          <li key={title} className="dark rounded-[14px] border border-white/[0.09] bg-[#08111c]/90 p-[13px] text-white">
            <div className="flex items-center gap-2.5">
              <SquareIcon icon={Icon} tone={tone} />
              <h3 className="text-[13px] font-semibold tracking-[-0.01em]">{t(title)}</h3>
            </div>
            <p className="mt-2.5 text-[12px] leading-[18px] text-white/75">{t(body)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function ComingSoonPanel() {
  const t = await getTranslations();
  const soon = t('officeHome.status.soon');
  return (
    <section className="mt-[18px] px-0 lg:px-[14px]">
      <div className="text-center">
        <h2 className="text-balance text-[23px] font-bold tracking-[-0.025em]">{t('featuresPage.soonTitle')}</h2>
        <p className="mt-1.5 text-balance text-[13px] text-white/65">{t('featuresPage.soonBody')}</p>
      </div>
      <ul className="mt-4 grid grid-cols-1 gap-[14px] sm:grid-cols-2 lg:grid-cols-3">
        {COMING_SOON.map(([Icon, title, body]) => (
          <li key={title} className="dark rounded-[14px] border border-dashed border-white/[0.12] bg-[#08111c]/70 p-[13px] text-white">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <SquareIcon icon={Icon} tone="violet" />
                <h3 className="text-[13px] font-semibold tracking-[-0.01em]">{t(title)}</h3>
              </div>
              <SampleBadge>{soon}</SampleBadge>
            </div>
            <p className="mt-2.5 text-[12px] leading-[18px] text-white/70">{t(body)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Keys, not copy. The `\n` line breaks these bodies used to carry were
// measured against English word lengths and are gone with the copy, the same
// way WORK_STEPS below dropped its own — German and Dutch compounds break in
// different places, so the text wraps on its own.
const FLOW_CARDS = [
  [Mail, 'referenceShowcases.schoolEmailArrives', 'referenceShowcases.bubalyScansAndNunderstandsThe'],
  [Sparkles, 'referenceShowcases.aiExtractsOrganizes', 'referenceShowcases.eventsDeadlinesAndNactionItems'],
  [CalendarDays, 'referenceShowcases.everyoneStaysInSync', 'referenceShowcases.yourWholeFamilyIsNupdated'],
  [CheckCircle2, 'referenceShowcases.youStayAhead', 'referenceShowcases.aiRemindsSuggestsAndNhelps'],
] as const;

// Keys, not copy — and the hand-placed `\n` line breaks are gone with them.
// Those breaks were measured against English word lengths; German and Dutch
// compounds break in different places, so the text wraps on its own now.
const WORK_STEPS = [
  [UsersRound, 'howItWorks.stepStart', 'howItWorks.stepStartBody'],
  [Users, 'howItWorks.stepInvite', 'howItWorks.stepInviteBody'],
  [Mail, 'howItWorks.stepBringIn', 'howItWorks.stepBringInBody'],
  [Sparkles, 'howItWorks.stepAsk', 'howItWorks.stepAskBody'],
  [CheckCircle2, 'howItWorks.stepInCharge', 'howItWorks.stepInChargeBody'],
] as const;

export async function HowItWorksReferencePage() {
  const t = await getTranslations();
  return (
    <ReferencePage>
      <div className="mx-auto w-full max-w-[1024px] px-5 pb-3 pt-8 sm:px-[31px]">
        <section className="relative min-h-[463px] lg:h-[463px]">
          <div className="max-w-[414px] pt-[26px] lg:pl-[14px]">
            <Eyebrow>{t('referenceShowcases.eyebrow')}</Eyebrow>
            <h1 className="mt-3 text-balance text-[50px] font-extrabold leading-[1.05] tracking-[-0.04em] sm:text-[58px]">
              {t('referenceShowcases.howBubalyLead')}{' '}
              <GradientText>{t('referenceShowcases.howBubalyAccent')}</GradientText>
            </h1>
            <p className="mt-[16px] max-w-[390px] text-balance text-[16px] leading-[26px] text-white/78">{t('referenceShowcases.howBubalyBody')}</p>
            <div className="mt-[20px] flex flex-wrap gap-[15px]">
              <PrimaryButton>{t('referenceShowcases.getStartedFree')} <ArrowRight className="h-4 w-4" /></PrimaryButton>
              <OutlineButton href="#steps">{t('referenceShowcases.seeItInAction')}</OutlineButton>
            </div>
            <SocialProof />
          </div>

          <div className="absolute left-[48.2%] top-0 hidden lg:block">
            <DetailedPhone />
          </div>

          <svg className="pointer-events-none absolute left-[64.5%] top-4 hidden h-[392px] w-[132px] overflow-visible lg:block" viewBox="0 0 132 392" fill="none" aria-hidden="true">
            <path d="M6 33 C55 31 62 8 118 8" stroke="#7c4dff" strokeOpacity=".68" strokeDasharray="2 3" />
            <path d="M6 143 C55 143 71 140 118 140" stroke="#7c4dff" strokeOpacity=".68" strokeDasharray="2 3" />
            <path d="M6 253 C57 253 72 253 118 253" stroke="#7c4dff" strokeOpacity=".68" strokeDasharray="2 3" />
            <path d="M6 333 C52 333 55 374 118 374" stroke="#7c4dff" strokeOpacity=".68" strokeDasharray="2 3" />
            {[['118','8'],['118','140'],['118','253'],['118','374']].map(([x,y]) => <path key={y} d={`M${x} ${y}l-5-3m5 3-5 3`} stroke="#7c4dff" strokeOpacity=".8" />)}
          </svg>

          <div className="absolute right-[29px] top-[5px] hidden w-[196px] lg:flex lg:flex-col lg:gap-5">
            {FLOW_CARDS.map(([Icon, title, body], index) => (
              <article key={title} className={cn('flex gap-3 rounded-[14px] border border-white/[0.10] bg-white/[0.045] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,.025),0_16px_38px_rgba(0,0,0,.18)]', index === 1 ? 'min-h-[101px]' : 'min-h-[80px]')}>
                <Icon className="mt-0.5 h-6 w-6 shrink-0 text-violet-400" />
                <div><h2 className="text-[11px] font-semibold">{t(title)}</h2><p className="mt-1.5 text-[10px] leading-[15px] text-white/62">{t(body)}</p></div>
              </article>
            ))}
          </div>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:hidden">
            <div className="mx-auto sm:col-span-2"><DetailedPhone /></div>
            {FLOW_CARDS.map(([Icon, title, body]) => <article key={title} className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-4"><Icon className="h-6 w-6 text-violet-400" /><div><h2 className="text-sm font-semibold">{t(title)}</h2><p className="mt-1 text-xs leading-5 text-white/65">{t(body)}</p></div></article>)}
          </div>
        </section>

        <StepsPanel />
        <MagicPanel />
        <FamilyWorkflowPanel />
      </div>
    </ReferencePage>
  );
}

async function SocialProof() {
  const { families } = await getPublicStats();
  const t = await getTranslations();
  return (
    <div className="mt-[19px] inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-2 text-[11px] text-white/70">
      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
      {familiesNote(t, families)}
    </div>
  );
}

async function DetailedPhone() {
  const t = await getTranslations();
  return (
    <div className="dark relative h-[443px] w-[216px] rounded-[35px] border-[3px] border-[#595959] bg-[#030507] p-[8px] text-white shadow-[0_22px_70px_rgba(0,0,0,.52),inset_0_0_0_1px_#111]">
      <div className="absolute left-1/2 top-[7px] z-10 h-[21px] w-[84px] -translate-x-1/2 rounded-full bg-black" />
      <div className="h-full overflow-hidden rounded-[27px] bg-[#07101a] px-[10px] pb-[10px] pt-[14px]">
        <div className="flex items-center justify-between px-1 text-[8px] font-semibold"><span>9:41</span><span>⌁ ▴ ▰</span></div>
        <div className="mt-[22px] flex items-start justify-between px-1"><h3 className="text-[13px] font-semibold leading-4">{t('referenceShowcases.goodMorning')}<br />{t('referenceShowcases.theJohnsonFamily')}</h3><Bell className="h-4 w-4" /></div>
        <PhonePanel title={t('referenceShowcases.todaysSnapshot')} className="mt-3">
          {[[t('referenceShowcases.threeEventsToday'),'orange'],[t('referenceShowcases.twoTasksDue'),'amber'],[t('referenceShowcases.oneMedicationReminder'),'blue'],[t('referenceShowcases.noConflicts'),'green']].map(([item, color], i) => <div key={item} className="flex items-center gap-2 py-1 text-[7px]"><span className={cn('grid h-3.5 w-3.5 place-items-center rounded-full', color === 'orange' && 'bg-orange-500/20 text-orange-400', color === 'amber' && 'bg-amber-500/20 text-amber-400', color === 'blue' && 'bg-blue-500/20 text-blue-400', color === 'green' && 'bg-emerald-500/20 text-emerald-400')}>{i < 3 ? <CalendarDays className="h-2.5 w-2.5" /> : <Check className="h-2.5 w-2.5" />}</span>{item}</div>)}
        </PhonePanel>
        <PhonePanel title={t('referenceShowcases.upcoming')} className="mt-2">
          {[[t('referenceShowcases.soccerPractice'),'Today · 5:00 PM'],[t('referenceShowcases.mathTest'),t('referenceShowcases.tomorrow900Am')],[t('referenceShowcases.familyDinner'),'Tomorrow · 6:30 PM']].map(([item, date], i) => <div key={item} className="flex items-center gap-2 py-1.5"><span className="grid h-4 w-4 place-items-center rounded-full bg-orange-500/25 text-[7px] text-orange-400">{i + 1}</span><div><p className="text-[7px]">{item}</p><p className="text-[6px] text-white/55">{date}</p></div></div>)}
        </PhonePanel>
        <div className="mt-2 flex items-center justify-between border-t border-white/[0.06] px-1 pt-2 text-[6px] text-white/50"><Home className="h-3.5 w-3.5 text-violet-400" /><CalendarDays className="h-3.5 w-3.5" /><span className="grid h-8 w-8 place-items-center rounded-full bg-violet-600 text-lg text-white">+</span><CheckSquare2 className="h-3.5 w-3.5" /><span className="text-sm leading-none">•••</span></div>
      </div>
    </div>
  );
}

function PhonePanel({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  return <div className={cn('rounded-[9px] bg-white/[0.035] p-2.5', className)}><div className="mb-1 flex items-center justify-between"><p className="text-[8px] font-semibold">{title}</p><CalendarDays className="h-3 w-3 text-violet-400" /></div>{children}</div>;
}

async function StepsPanel() {
  const t = await getTranslations();
  return (
    <section id="steps" className="dark rounded-[15px] border border-white/[0.08] bg-[#06101a]/[0.78] px-3 pb-3 pt-[5px] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.02)]">
      <div className="text-center"><h2 className="text-[27px] font-bold tracking-[-0.025em]">{t('referenceShowcases.itWorksInFiveSteps')}</h2><p className="mt-1 text-[12px] text-white/62">{t('referenceShowcases.powerfulTechnology')}</p></div>
      <div className="mt-[41px] grid gap-7 lg:grid-cols-5">
        {WORK_STEPS.map(([Icon, title, body], index) => (
          <article key={title} className="relative min-h-[175px] rounded-[13px] border border-white/[0.09] bg-white/[0.04] px-3 pb-3 pt-7 text-center shadow-[inset_0_1px_0_rgba(255,255,255,.025)]">
            <span className="absolute -top-[29px] left-1/2 grid h-[38px] w-[38px] -translate-x-1/2 place-items-center rounded-full bg-gradient-to-br from-violet-600 to-indigo-700 text-[15px] font-semibold text-white shadow-[0_8px_20px_rgba(90,48,220,.32)]">{index + 1}</span>
            {index < 4 && <><span className="absolute -top-[10px] left-[68%] hidden w-[82%] border-t border-dashed border-violet-500/65 lg:block" /><ArrowRight className="absolute -right-[35px] -top-[16px] hidden h-3 w-3 text-violet-400 lg:block" /></>}
            <Icon className="mx-auto h-[45px] w-[45px] text-violet-500" strokeWidth={1.8} />
            <h3 className="mt-3 text-[11px] font-semibold">{t(title)}</h3>
            <p className="mt-2 text-balance text-[10px] leading-[16px] text-white/65">{t(body)}</p>
          </article>
        ))}
      </div>
      <div className="mt-[13px] border-t border-white/[0.06] pt-[13px]">
        <div className="flex min-h-[66px] flex-col gap-4 rounded-[12px] border border-white/[0.08] bg-white/[0.035] px-7 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4"><ShieldCheck className="h-9 w-9 text-violet-400" /><div><h3 className="text-[13px] font-semibold">{t('referenceShowcases.privateByDesign')}</h3><p className="mt-1 text-[11px] text-white/60">{t('referenceShowcases.familyScopedAccess')}</p></div></div>
          <Link href="/security" className="flex items-center gap-3 text-[11px] text-violet-400">{t('referenceShowcases.learnMoreAboutSecurity')} <ArrowRight className="h-4 w-4" /></Link>
        </div>
      </div>
    </section>
  );
}

async function MagicPanel() {
  const t = await getTranslations();
  const bullets = [t('referenceShowcases.snapAPhotoOfA'), t('referenceShowcases.aiExtractsEventsDatesDetails'), t('referenceShowcases.automaticallyAddsToYourCalendar'), t('referenceShowcases.createsTasksRemindersLists'), t('referenceShowcases.notifiesTheRightPeople'), t('referenceShowcases.savesYouHoursEveryWeek')];
  return (
    <section className="dark mt-[14px] grid gap-6 rounded-[15px] border border-white/[0.08] bg-[#06101a]/[0.78] p-5 text-white lg:h-[334px] lg:grid-cols-[274px_1fr]">
      <div>
        <h2 className="whitespace-nowrap text-[27px] font-bold tracking-[-0.03em]">{t('referenceShowcases.theMagicIsInThe')}{' '}<GradientText>{t('referenceShowcases.ai')}</GradientText><Sparkles className="ml-0.5 inline h-5 w-5 text-violet-400" /></h2>
        <p className="mt-2 text-[14px] leading-6 text-white/68">{t('referenceShowcases.bubalyTurnsScatteredInformationInto')}<br />{t('referenceShowcases.organizedActionAutomatically')}</p>
        <ul className="mt-4 space-y-2.5">{bullets.map((item) => <li key={item} className="flex items-center gap-2.5 text-[12px] text-white/75"><CheckCircle2 className="h-4 w-4 text-violet-400" />{item}</li>)}</ul>
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-3 lg:grid-cols-[166px_28px_176px_28px_1fr]">
        <MagicCapture />
        <ArrowRight className="mt-[137px] hidden h-7 w-7 text-violet-500 lg:block" />
        <MagicDetails />
        <ArrowRight className="mt-[137px] hidden h-7 w-7 text-violet-500 lg:block" />
        <MagicCalendar />
      </div>
    </section>
  );
}

async function MagicCapture() {
  const t = await getTranslations();
  return (
    <div><p className="mb-2 text-center text-[11px] font-semibold">{t('referenceShowcases.oneYouCaptureIt')}</p><div className="relative h-[271px] overflow-hidden rounded-[11px] bg-[radial-gradient(circle_at_70%_25%,#dac6a6,transparent_24%),radial-gradient(circle_at_25%_35%,#747966,transparent_35%),linear-gradient(135deg,#a9a18a,#4b5147)]">
      <div className="absolute -bottom-16 -left-6 h-[205px] w-[92px] rotate-[18deg] rounded-[45%] bg-gradient-to-r from-[#bb7655] to-[#e3a77f] shadow-xl" />
      <div className="absolute left-[35px] top-[18px] h-[245px] w-[101px] rounded-[17px] border-[5px] border-[#16181a] bg-[#202327] shadow-[0_10px_25px_rgba(0,0,0,.38)]"><div className="mx-auto mt-1 h-1 w-8 rounded-full bg-black" /></div>
      <Flyer className="absolute left-[39px] top-[42px] h-[190px] w-[93px]" />
    </div></div>
  );
}

function Flyer({ className }: { className?: string }) {
  return <div className={cn('bg-[#f0f0ec] p-2 text-[#17191d] shadow-lg', className)}><p className="text-[12px] font-black leading-[12px]">SPRING<br />SOCCER<br />TOURNAMENT</p><p className="mt-2 text-[10px] font-black">MAY 18-19</p><p className="mt-1 border-y border-black py-1 text-[5px] font-bold">LOCATION: RIVERSIDE PARK</p><p className="mt-2 text-[5px] font-bold leading-[7px]">CHECK IN: 8:30 AM<br />GAMES START: 9:00 AM</p><div className="absolute bottom-2 right-1 grid h-10 w-10 place-items-center rounded-full border-[5px] border-[#15181b] text-[17px]">⚽</div></div>;
}

async function MagicDetails() {
  const t = await getTranslations();
  const rows: [LucideIcon, string][] = [[CalendarDays, t('referenceShowcases.springSoccerTournament')], [CalendarDays, t('referenceShowcases.may18192024')], [Bell, t('referenceShowcases.checkIn830Am')], [Bell, t('referenceShowcases.gamesStart900Am')], [MapPin, t('referenceShowcases.riversidePark')], [CheckSquare2, t('referenceShowcases.bringWaterBottleShinNguards')]];
  return <div><p className="mb-2 text-center text-[11px] font-semibold">{t('referenceShowcases.twoAiUnderstandsIt')}</p><div className="h-[271px] rounded-[12px] border border-white/[0.10] bg-white/[0.035] p-4"><Sparkles className="h-6 w-6 text-violet-400" /><h3 className="mt-3 text-[10px] font-semibold">{t('referenceShowcases.aiExtractedDetails')}</h3><div className="mt-3 space-y-3">{rows.map(([Icon, text]) => <p key={text} className="flex gap-2 whitespace-pre-line text-[9px] leading-[12px] text-white/76"><Icon className="h-3 w-3 shrink-0 text-violet-400" />{text}</p>)}</div></div></div>;
}

async function MagicCalendar() {
  const t = await getTranslations();
  return <div><p className="mb-2 whitespace-nowrap text-center text-[11px] font-semibold">{t('referenceShowcases.threeItsOrganizedForYourFamily')}</p><div className="h-[271px] rounded-[12px] border border-white/[0.10] bg-white/[0.035] p-3"><div className="flex justify-between text-[9px] font-semibold"><span>{t('referenceShowcases.may2024')}</span><ChevronRight className="h-3 w-3" /></div><div className="mt-3 grid grid-cols-7 gap-y-1 text-center text-[5px] text-white/50">{['SUN','MON','TUE','WED','THU','FRI','SAT','12','13','14','15','16','17','18'].map((d,i) => <span key={`${d}-${i}`} className={cn(d === '18' && 'mx-auto grid h-5 w-5 place-items-center rounded-full bg-violet-600 text-white')}>{d}</span>)}</div><div className="mt-3 rounded-lg bg-violet-600/25 p-3"><p className="text-[9px] font-semibold">{t('referenceShowcases.springSoccerTournament')}</p><p className="mt-2 text-[7px] leading-[10px] text-white/60">{t('referenceShowcases.may18May19')}<br />8:30 AM – 12:00 PM<br />{t('referenceShowcases.riversidePark')}</p></div><div className="mt-3 border-t border-white/[0.07] pt-2"><p className="text-[8px] font-semibold">{t('referenceShowcases.tasksCreated')}</p>{[t('referenceShowcases.packSoccerGear'),t('referenceShowcases.bringSnacks'),t('referenceShowcases.teamJersey')].map(item => <p key={item} className="mt-1.5 flex items-center gap-1.5 text-[7px]"><CheckCircle2 className="h-2.5 w-2.5 text-violet-400" />{item}</p>)}<div className="mt-2 flex -space-x-1">{[0,1,2].map(i => <TinyAvatar key={i} index={i} className="h-5 w-5" />)}</div></div></div></div>;
}

async function FamilyWorkflowPanel() {
  const t = await getTranslations();
  const workflows = [
    [t('referenceShowcases.morningReady'), t('referenceShowcases.schedulesRemindersAndHandoffsIn')],
    [t('referenceShowcases.schoolPaperwork'), t('referenceShowcases.turnFormsAndMessagesInto')],
    [t('referenceShowcases.dinnerPlanned'), t('referenceShowcases.coordinateMealsGroceriesAndFamily')],
    [t('referenceShowcases.sitterCovered'), t('referenceShowcases.sitterCoveredBody')],
    [t('referenceShowcases.careCheckedOn'), t('referenceShowcases.careCheckedOnBody')],
  ];
  return (
    <section className="dark relative mt-[21px] rounded-[15px] border border-white/[0.08] bg-[#06101a]/[0.78] px-12 pb-3 pt-[6px] text-white">
      <h2 className="text-center text-[23px] font-bold tracking-[-0.025em]">{t('referenceShowcases.onePlaceFor')}{' '}<GradientText>{t('referenceShowcases.realFamilyWorkflows')}</GradientText></h2>
      <div className="mt-3 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">{workflows.map(([title,body]) => <article key={title} className="min-h-[142px] rounded-[10px] border border-white/[0.07] bg-white/[0.035] p-3"><CheckCircle2 className="h-4 w-4 text-emerald-400" /><h3 className="mt-3 text-[9px] font-semibold">{title}</h3><p className="mt-2 text-[8.5px] leading-[13px] text-white/70">{body}</p></article>)}</div>
    </section>
  );
}
