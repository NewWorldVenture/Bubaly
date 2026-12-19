// Meal plan card: the week as days, each day's slots as dishes. Compact shows
// dinners only (what a phone glance needs); full shows every slot and the
// "swap" follow-up so the plan can be adjusted from the card itself.
//
// The plan is dinner-first, but a card can hold any slot: a lunch Bubaly just
// planned, a week read with breakfasts in it. So a dish that is not a dinner
// always carries its slot name, and a day's Swap asks about a meal its row
// lists, never about a dinner the row does not show.
import { UtensilsCrossed } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { cn } from '@/lib/utils/cn';
import type { MealPlanCard } from '@/lib/ai/result-cards';
import { CardFrame, MoreRow } from './index';

const COMPACT_DAYS = 4;

type Translate = ReturnType<typeof useTranslations>;
type Day = MealPlanCard['days'][number];

/** The slot name beside a dish: translated for the four slots a plan has, as the card wrote it for any other. */
function slotLabel(t: Translate, type: string): string {
  switch (type) {
    case 'breakfast': return t('mealPlan.breakfast');
    case 'lunch': return t('mealPlan.lunch');
    case 'dinner': return t('mealPlan.dinner');
    case 'snack': return t('mealPlan.snack');
    default: return type.charAt(0).toUpperCase() + type.slice(1);
  }
}

/**
 * What a day's Swap asks Bubaly for: the dinner when the day has one,
 * otherwise the first meal its row lists. It used to ask for the dinner
 * whatever the row held, so Swap beside a lone lunch had Bubaly replace a
 * dinner nobody pointed at. A day with nothing on it is asked about as its
 * dinner, the slot a plan fills by default.
 */
function swapRequest(t: Translate, day: Day): string {
  const target = day.meals.find((m) => m.meal_type === 'dinner') ?? day.meals.at(0);
  switch (target?.meal_type ?? 'dinner') {
    case 'dinner': return t('aiCards.swapDinner', { day: day.label });
    case 'breakfast': return t('aiCards.swapBreakfast', { day: day.label });
    case 'lunch': return t('aiCards.swapLunch', { day: day.label });
    case 'snack': return t('aiCards.swapSnack', { day: day.label });
    default: return t('aiCards.swapMeal', { day: day.label });
  }
}

export function MealPlanCardView({ card, compact = false, onAsk, className }: { card: MealPlanCard; compact?: boolean; onAsk?: (text: string) => void; className?: string }) {
  const t = useTranslations();
  const days = compact ? card.days.slice(0, COMPACT_DAYS) : card.days;
  const hidden = card.days.length - days.length;
  const plannedCount = card.days.reduce((n, d) => n + d.meals.filter((m) => m.name).length, 0);
  const notes = [
    card.replaced ? `${card.replaced} replaced` : null,
    card.created_meals ? `${card.created_meals} new ${card.created_meals === 1 ? 'dish' : 'dishes'}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <CardFrame
      icon={UtensilsCrossed}
      title={card.title}
      subtitle={card.subtitle ?? `${plannedCount} ${plannedCount === 1 ? 'meal' : 'meals'} planned`}
      href={card.href}
      hrefLabel="Meals"
      compact={compact}
      className={className}
      footer={notes || undefined}
    >
      {card.days.length === 0 ? (
        <p className="text-sm text-muted">{t('mealPlan.nothingIsPlannedYet')}</p>
      ) : (
        <ul className={cn('grid gap-1.5', compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2')}>
          {days.map((day) => {
            const dinners = day.meals.filter((m) => m.meal_type === 'dinner');
            // Compact keeps to the dinners, unless the day has none: then it shows what there is.
            const shown = compact && dinners.length ? dinners : day.meals;
            return (
              <li key={day.date} className="flex items-baseline gap-3 rounded-xl bg-bg/40 px-3 py-2">
                <span className="w-16 shrink-0 text-xs font-semibold text-muted">{day.label}</span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  {shown.map((m, i) => (
                    <p key={`${m.meal_type}-${i}`} className="truncate text-sm">
                      {/* A lone dinner needs no name; anything else does, or it reads as the dinner. */}
                      {(shown.length > 1 || m.meal_type !== 'dinner') && <span className="text-muted">{slotLabel(t, m.meal_type)}: </span>}
                      {m.name ?? <span className="text-muted">open</span>}
                    </p>
                  ))}
                </div>
                {onAsk && !compact && (
                  <button
                    type="button"
                    onClick={() => onAsk(swapRequest(t, day))}
                    className="focus-ring coarse:min-h-11 shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-brand-text hover:bg-elevated"
                  >{t('mealPlan.swap')}</button>
                )}
              </li>
            );
          })}
          <MoreRow count={hidden} />
        </ul>
      )}
    </CardFrame>
  );
}
