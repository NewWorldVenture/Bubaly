'use client';

import { useId, useMemo, useState } from 'react';
import { labelledGroup } from '@/lib/ui/a11y';
import {
  ChefHat, Plus, Star, StarOff, Trash2, Edit2, Clock, Users,
  Search, Filter, Sparkles, ShoppingCart, Heart, ExternalLink, Vote,
  BookOpen, Flame, X, Check, ChevronDown, ChevronUp, Link2,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { addGroceryItemsAction } from '@/app/(app)/dashboard/grocery/actions';
import { describeGroceryAdd, groceryAddWasNoOp } from '@/lib/groceries/add-summary';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { Button } from '@/components/ui/button';
import { RECIPE_AI_ACTIONS } from '@/lib/recipes/ai-actions';
import { markRecipeMade, type TimesMadeStore } from '@/lib/recipes/times-made';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Textarea } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { safeWebLink } from '@/lib/utils/safe-link';
import { RecipeLinkImport } from '@/components/modules/recipe-link-import';

type Recipe = Tables<'family_recipes'>;

interface Ingredient { name: string; quantity: string; unit: string; }

/** Scale a recipe quantity by a serving multiplier. Non-numeric values (e.g.
 *  "to taste") and bad data ("NaN") never render as "NaN" — numbers scale,
 *  real words pass through, junk is dropped. */
function scaleQuantity(quantity: string | null | undefined, multiplier: number): string {
  if (!quantity) return '';
  const original = quantity.trim();
  if (/^nan$/i.test(original)) return '';
  if (multiplier === 1) return original;

  // Saved measures also contain fractions. Only scale an entire recognized
  // quantity; ranges and descriptive amounts must not lose their suffixes.
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(original);
  const fraction = original.match(/^([+-]?)(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/);
  const unicode = original.match(/^([+-]?)(\d*)\s*([¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])$/);
  const fractions: Record<string, number> = {
    '¼': 1 / 4, '½': 1 / 2, '¾': 3 / 4, '⅐': 1 / 7, '⅑': 1 / 9,
    '⅒': 1 / 10, '⅓': 1 / 3, '⅔': 2 / 3, '⅕': 1 / 5, '⅖': 2 / 5,
    '⅗': 3 / 5, '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6,
    '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8,
  };
  let amount = decimal ? Number(original) : NaN;
  if (fraction && Number(fraction[4]) !== 0) {
    amount = (Number(fraction[2] || 0) + Number(fraction[3]) / Number(fraction[4]))
      * (fraction[1] === '-' ? -1 : 1);
  } else if (unicode) {
    amount = (Number(unicode[2] || 0) + fractions[unicode[3]]) * (unicode[1] === '-' ? -1 : 1);
  }
  const scaled = amount * multiplier;
  // Remove floating-point arithmetic noise without rounding to tenths.
  return Number.isFinite(scaled) ? String(Number(scaled.toPrecision(15))) : original;
}
interface InstructionStep { step: number; text: string; }

const CATEGORIES = [
  { id: 'breakfast', labelKey: 'recipesModule.category.breakfast', emoji: '🥞', color: 'text-warning' },
  { id: 'lunch', labelKey: 'recipesModule.category.lunch', emoji: '🥗', color: 'text-success' },
  { id: 'dinner', labelKey: 'recipesModule.category.dinner', emoji: '🍝', color: 'text-accent' },
  { id: 'snack', labelKey: 'recipesModule.category.snack', emoji: '🍎', color: 'text-green-400' },
  { id: 'dessert', labelKey: 'recipesModule.category.dessert', emoji: '🍰', color: 'text-pink-400' },
  { id: 'drink', labelKey: 'recipesModule.category.drink', emoji: '🧃', color: 'text-blue-400' },
  { id: 'side', labelKey: 'recipesModule.category.side', emoji: '🥦', color: 'text-teal-400' },
  { id: 'appetizer', labelKey: 'recipesModule.category.appetizer', emoji: '🧆', color: 'text-purple-400' },
  { id: 'other', labelKey: 'recipesModule.category.other', emoji: '🍽️', color: 'text-muted' },
] as const;

const DIFFICULTIES = [
  { id: 'easy', labelKey: 'recipesModule.difficulty.easy', color: 'text-success', badge: 'success' },
  { id: 'medium', labelKey: 'recipesModule.difficulty.medium', color: 'text-warning', badge: 'warning' },
  { id: 'hard', labelKey: 'recipesModule.difficulty.hard', color: 'text-danger', badge: 'danger' },
] as const;

// Stored on the recipe as the English word; shown in the reader's language.
const ALLERGY_FLAGS = ['Gluten-free', 'Dairy-free', 'Nut-free', 'Vegan', 'Vegetarian', 'Egg-free', 'Soy-free', 'Low-carb'];
const FLAG_KEY: Record<string, string> = {
  'Gluten-free': 'glutenFree', 'Dairy-free': 'dairyFree', 'Nut-free': 'nutFree', Vegan: 'vegan',
  Vegetarian: 'vegetarian', 'Egg-free': 'eggFree', 'Soy-free': 'soyFree', 'Low-carb': 'lowCarb',
};
const flagLabel = (tr: (key: string) => string, flag: string) => FLAG_KEY[flag] ? tr(`recipesModule.flag.${FLAG_KEY[flag]}`) : flag;
const aiActionKey = (id: string) => `recipesModule.aiAction.${id.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())}`;

function categoryMeta(id: string) { return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1]; }
function difficultyMeta(id: string) { return DIFFICULTIES.find((d) => d.id === id) ?? DIFFICULTIES[1]; }

export function RecipesModule() {
  const tr = useTranslations();
  const { familyId, userId } = useApp();
  const { success, error: toastError } = useToast();

  const [tab, setTab] = useState<'all' | 'favorites' | 'recent'>('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [viewing, setViewing] = useState<Recipe | null>(null);
  const [editing, setEditing] = useState<Recipe | null>(null);
  const [servingsOverride, setServingsOverride] = useState<number | null>(null);
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [tonightOpen, setTonightOpen] = useState(false);
  const [tonightConstraint, setTonightConstraint] = useState('');
  const [tonightBusy, setTonightBusy] = useState(false);
  const [tonightPicks, setTonightPicks] = useState<{ id: string; name: string; cuisine: string | null; reason: string }[] | null>(null);

  async function suggestTonight() {
    setTonightBusy(true);
    setTonightPicks(null);
    try {
      const res = await fetch('/api/recipes/suggest', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ constraint: tonightConstraint }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? tr('recipesModule.couldNotGetSuggestions'));
      setTonightPicks(json.picks ?? []);
    } catch (err) {
      toastError(describeDbError(err, tr('recipesModule.couldNotGetSuggestions')));
    } finally {
      setTonightBusy(false);
    }
  }
  // When adding a recipe to the grocery list but none exists yet, prompt to
  // create + name one inline rather than failing.
  const [groceryPrompt, setGroceryPrompt] = useState<Recipe | null>(null);
  const [newListName, setNewListName] = useState('Groceries');
  const [creatingList, setCreatingList] = useState(false);

  const { data: recipes, loading, error, refresh } = useRealtimeQuery<Recipe>({
    table: 'family_recipes', familyId, deps: [familyId],
    fetcher: (sb) =>
      sb.from('family_recipes').select('*').eq('family_id', familyId)
        .order('is_favorite', { ascending: false })
        .order('updated_at', { ascending: false }),
  });

  const filtered = useMemo(() => {
    let rows = recipes;
    if (tab === 'favorites') rows = rows.filter((r) => r.is_favorite);
    if (tab === 'recent') rows = rows.filter((r) => r.last_made_at).sort((a, b) =>
      new Date(b.last_made_at!).getTime() - new Date(a.last_made_at!).getTime()
    ).slice(0, 20);
    if (filterCategory !== 'all') rows = rows.filter((r) => r.category === filterCategory);
    if (search) rows = rows.filter((r) =>
      r.name.toLowerCase().includes(search.toLowerCase()) ||
      r.description?.toLowerCase().includes(search.toLowerCase()) ||
      r.cuisine?.toLowerCase().includes(search.toLowerCase()) ||
      r.tags?.some((t) => t.toLowerCase().includes(search.toLowerCase()))
    );
    return rows;
  }, [recipes, tab, filterCategory, search]);

  async function toggleFavorite(r: Recipe) {
    const supabase = createClient();
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-81.
    const { data: updated, error } = await supabase.from('family_recipes').update({ is_favorite: !r.is_favorite }).eq('id', r.id).select('id');
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(updated)) return toastError(tr('errors.thatChangeWasNotSaved'));
    void refresh();
  }

  async function remix(recipe: Recipe, actionId: string) {
    setAiBusy(actionId);
    try {
      const res = await fetch('/api/recipes/transform', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipeId: recipe.id, actionId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? tr('recipesModule.couldNotGenerateVariant'));
      // The variant is a new family_recipes row, and that table is not
      // realtime-published: without a read-back the list never showed it, and
      // a cook who could not find it remixed again — a second paid call and a
      // duplicate variant.
      void refresh();
      success(tr('recipesModule.aiVariantSavedToYour'));
      setViewing(null);
    } catch (err) {
      toastError(describeDbError(err, tr('recipesModule.couldNotGenerateVariant')));
    } finally {
      setAiBusy(null);
    }
  }

  async function markMade(r: Recipe) {
    const supabase = createClient();
    // +1 on the LIVE count, not on `r` — the snapshot this modal opened with,
    // which nothing refreshed: a second tap wrote the same N+1, and two members
    // marking one recipe lost a cook between them (lib/recipes/times-made.ts).
    const store: TimesMadeStore = {
      readTimesMade: (id) => supabase.from('family_recipes').select('times_made').eq('id', id).eq('family_id', familyId).maybeSingle(),
      writeTimesMade: (id, expected, next, madeAt) => supabase.from('family_recipes')
        .update({ times_made: next, last_made_at: madeAt }).eq('id', id).eq('family_id', familyId).eq('times_made', expected).select('id'),
    };
    const madeAt = new Date().toISOString();
    const { data: made, error } = await markRecipeMade(store, r.id, madeAt);
    if (error) return toastError(describeDbError(error));
    if (!made) return toastError(tr('errors.thatChangeWasNotSaved'));
    // The open modal shows the count it now has, not the one it opened with.
    setViewing((current) => (current && current.id === r.id ? { ...current, times_made: made.timesMade, last_made_at: madeAt } : current));
    success(tr('recipesModule.markedAsMadeToday'));
    void refresh();
  }

  async function deleteRecipe(id: string) {
    const supabase = createClient();
    const { data: removed, error } = await supabase.from('family_recipes').delete().eq('id', id).select('id');
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(removed)) return toastError(tr('errors.thatChangeWasNotSaved'));
    void refresh();
    setViewing(null);
  }

  // A recipe's ingredients are the family's staples, so this is where duplicate
  // lines pile up fastest: adding tacos when milk, onions and tortillas are
  // already on the list used to append all three again. The service skips them
  // by normalised name and says how many it skipped.
  async function addItemsToList(recipe: Recipe, listId: string): Promise<boolean> {
    const ingredients = (recipe.ingredients as unknown as Ingredient[]) ?? [];
    const multiplier = (servingsOverride ?? recipe.servings) / recipe.servings;
    const result = await addGroceryItemsAction({
      listId,
      items: ingredients.map((ing) => {
        const qty = scaleQuantity(ing.quantity, multiplier);
        return {
          name: ing.name,
          quantity: qty ? `${qty} ${ing.unit ?? ''}`.trim() : null,
          // Unchanged: every ingredient has always been filed under Pantry here.
          // The service would categorise by aisle instead, which is better, but
          // that is a change to what the list looks like and not to who writes it.
          category: 'Pantry',
        };
      }),
    });
    if (!result.ok) { toastError(result.error); return false; }
    if (groceryAddWasNoOp(result)) toastError(describeGroceryAdd(result));
    else success(describeGroceryAdd(result));
    return true;
  }

  async function addToGrocery(recipe: Recipe) {
    const supabase = createClient();
    const { data: list, error } = await supabase
      .from('grocery_lists').select('id')
      .eq('family_id', familyId).eq('is_archived', false).is('archived_at', null)
      .order('created_at').limit(1).maybeSingle();
    // A failed read is not "you have no list". Without this the next line offers
    // to CREATE one — so a family with a perfectly good Groceries list, on a read
    // that was refused, ends up with a second one and their items split across
    // both. The difference between "no list" and "could not check" is a write.
    if (error) {
      console.error('[recipes] grocery list read failed', error);
      toastError(tr('recipes.couldNotCheckYourGrocery'));
      return;
    }
    if (!list) { setNewListName('Groceries'); setGroceryPrompt(recipe); return; } // offer to create one
    await addItemsToList(recipe, list.id);
  }

  async function createListAndAdd() {
    if (!groceryPrompt) return;
    const name = newListName.trim() || 'Groceries';
    setCreatingList(true);
    const supabase = createClient();
    const { data: created, error } = await supabase
      .from('grocery_lists')
      .insert({ family_id: familyId, name, created_by: userId })
      .select('id').single();
    if (error || !created) { setCreatingList(false); toastError(describeDbError(error, tr('recipesModule.couldNotCreateList'))); return; }
    const ok = await addItemsToList(groceryPrompt, created.id);
    setCreatingList(false);
    if (ok) setGroceryPrompt(null);
  }

  const stats = {
    total: recipes.length,
    favorites: recipes.filter((r) => r.is_favorite).length,
    timesCooked: recipes.reduce((a, r) => a + (r.times_made ?? 0), 0),
  };

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={tr('recipesModule.couldNotLoadFamilyRecipes')} onRetry={refresh} />;

  return (
    <div className="module-page">
      <PageHeader
        title={tr('recipes.familyRecipes')}
        description={tr('recipesModule.yourFamilySCookbookOrganized')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-border bg-surface/60 px-3 py-2 focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 focus-within:ring-offset-bg">
              <Search className="h-4 w-4 text-muted" />
              <input value={search} inputMode="search" enterKeyHint="search" onChange={(e) => setSearch(e.target.value)}
                placeholder={tr('recipes.searchRecipes')}
                className="w-28 bg-transparent text-sm placeholder:text-muted outline-none sm:w-40" />
              {search && <button aria-label={tr('a11y.clearSearch')} onClick={() => setSearch('')}><X className="h-3.5 w-3.5 text-muted" /></button>}
            </div>
            <button onClick={() => { setTonightOpen(true); setTonightPicks(null); }} className="inline-flex items-center gap-1.5 rounded-xl border border-brand/30 bg-brand/10 px-3 py-2 text-sm font-semibold text-brand-text hover:bg-brand/15"><Sparkles className="h-4 w-4" /> Tonight?</button>
            <a href="/dashboard/recipes/vote" className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface/60 px-3 py-2 text-sm font-semibold hover:bg-elevated"><Vote className="h-4 w-4" /> {tr('recipes.vote')}</a>
            <a href="/dashboard/recipes/discover" className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface/60 px-3 py-2 text-sm font-semibold hover:bg-elevated"><Search className="h-4 w-4" /> {tr('recipes.discover')}</a>
            <AiInsight kind="recipes" iconOnly />
            <Button variant="outline" onClick={() => setLinkOpen(true)}><Link2 className="h-4 w-4" /> {tr('recipesModule.importFromLink')}</Button>
            <Button onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> {tr('recipes.addRecipe')}</Button>
          </div>
        }
      />

      {/* Stats */}
      <div className="grid-stats">
        {[
          { label: tr('recipesModule.stat.totalRecipes'), value: stats.total, icon: '📖', color: 'text-brand-text' },
          { label: tr('recipesModule.stat.favorites'), value: stats.favorites, icon: '⭐', color: 'text-warning' },
          { label: tr('recipesModule.stat.timesCooked'), value: stats.timesCooked, icon: '🍳', color: 'text-accent' },
          { label: tr('recipesModule.stat.categories'), value: [...new Set(recipes.map((r) => r.category))].length, icon: '🗂️', color: 'text-muted' },
        ].map((s) => (
          <div key={s.label} className="stat-card">
            <span className="text-2xl">{s.icon}</span>
            <div>
              <div className={cn('text-xl font-bold', s.color)}>{s.value}</div>
              <div className="text-[11px] text-muted">{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Tabs + category filter */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="tab-bar">
          {(['all', 'favorites', 'recent'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)}
              className={cn('tab-item capitalize', tab === t ? 'tab-item-active' : 'tab-item-inactive')}>
              {t === 'favorites' ? '⭐ Favorites' : t === 'recent' ? '🍳 Recently Made' : 'All Recipes'}
            </button>
          ))}
        </div>
        <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} aria-label={tr('recipes.category')}
          className="rounded-xl border border-border bg-surface/60 px-3 py-2 text-xs text-muted focus-ring">
          <option value="all">{tr('recipes.allCategories')}</option>
          {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.emoji} {tr(c.labelKey)}</option>)}
        </select>
      </div>

      {/* Recipe grid */}
      {filtered.length === 0 ? (
        <EmptyState icon={ChefHat}
          title={recipes.length === 0 ? tr('recipes.noRecipesYet') : tr('dashboardRecipesDiscoverDiscoverClient.noRecipesFoundTryAnotherSearch')}
          description={recipes.length === 0 ? tr('recipesModule.addYourFamilySFavorite') : undefined}
          action={recipes.length === 0 ? <Button onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> {tr('recipes.addFirstRecipe')}</Button> : undefined} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((recipe) => {
            const cat = categoryMeta(recipe.category);
            const diff = difficultyMeta(recipe.difficulty);
            const totalTime = (recipe.prep_time_mins ?? 0) + (recipe.cook_time_mins ?? 0);

            return (
              // The title button inside is the keyboard control; the card keeps
              // its click for the mouse only. `role="button"` here hid the
              // favourite button inside it from assistive technology (P-39).
              <div key={recipe.id} role="presentation"
                className="group glass-card flex cursor-pointer flex-col overflow-hidden p-0 transition hover:-translate-y-0.5"
                onClick={() => setViewing(recipe)}>
                {/* Photo / placeholder */}
                <div className="relative aspect-video overflow-hidden rounded-t-2xl bg-gradient-to-br from-elevated to-surface">
                  {safeWebLink(recipe.photo_url) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={safeWebLink(recipe.photo_url) ?? undefined} alt={recipe.name} className="h-full w-full object-cover transition group-hover:scale-105" />
                  ) : (
                    <div aria-hidden className="flex h-full items-center justify-center text-5xl opacity-30">{cat.emoji}</div>
                  )}
                  {/* Badges */}
                  <div className="absolute left-2 top-2 flex gap-1.5">
                    <span className="rounded-lg bg-black/50 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur">
                      {cat.emoji} {tr(cat.labelKey)}
                    </span>
                    {recipe.ai_generated && (
                      <span className="rounded-lg bg-brand/80 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur">
                        <Sparkles className="inline h-2.5 w-2.5 mr-0.5" />AI
                      </span>
                    )}
                  </div>
                  {/* Favorite */}
                  <button aria-label={tr('iconAction.favorite')} aria-pressed={Boolean(recipe.is_favorite)} onClick={(e) => { e.stopPropagation(); toggleFavorite(recipe); }}
                    className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/40 text-white transition hover:bg-black/60 coarse:min-h-11 coarse:min-w-11">
                    <Heart className={cn('h-4 w-4', recipe.is_favorite && 'fill-red-400 text-red-400')} />
                  </button>
                </div>

                {/* The card's onClick stays for the mouse. The control is this
                    button over the info region: the card also holds the favourite
                    toggle, and role="button" on the card would have presentational
                    children, so assistive technology may drop that toggle. Its
                    accessible name is the recipe name and description. */}
                <button type="button" onClick={(e) => { e.stopPropagation(); setViewing(recipe); }}
                  className="flex flex-1 flex-col p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand">
                  <h3 className="mb-1 line-clamp-2 font-semibold leading-tight">{recipe.name}</h3>
                  {recipe.description && <p className="mb-2 line-clamp-2 text-xs text-muted">{recipe.description}</p>}

                  <div className="mt-auto flex flex-wrap items-center gap-2 text-xs text-muted">
                    {totalTime > 0 && (
                      <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {totalTime} min</span>
                    )}
                    <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {recipe.servings}</span>
                    <Badge tone={diff.badge as 'neutral'}>{tr(diff.labelKey)}</Badge>
                    {recipe.times_made > 0 && (
                      <span className="ml-auto text-success">{recipe.times_made}{tr('recipes.made')}</span>
                    )}
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Recipe Detail Modal ────────────────────────────────── */}
      {viewing && (
        <Modal open onClose={() => { setViewing(null); setServingsOverride(null); }} title="">
          <div className="max-h-[80vh] overflow-y-auto -m-2 p-2">
            {/* Header */}
            <div className="relative mb-5">
              {safeWebLink(viewing.photo_url) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={safeWebLink(viewing.photo_url) ?? undefined} alt={viewing.name} className="mb-4 h-48 w-full rounded-2xl object-cover" />
              )}
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold">{viewing.name}</h2>
                  {viewing.description && <p className="mt-1 text-sm text-muted">{viewing.description}</p>}
                </div>
                <div className="flex gap-1">
                  <button aria-label={tr('iconAction.favorite')} aria-pressed={Boolean(viewing.is_favorite)} onClick={() => toggleFavorite(viewing)}
                    className="rounded-xl p-2 hover:bg-elevated transition">
                    <Heart className={cn('h-5 w-5', viewing.is_favorite ? 'fill-red-400 text-red-400' : 'text-muted')} />
                  </button>
                  <button aria-label={tr('a11y.edit')} onClick={() => { setEditing(viewing); setViewing(null); }}
                    className="rounded-xl p-2 text-muted hover:bg-elevated hover:text-fg transition">
                    <Edit2 className="h-5 w-5" />
                  </button>
                  <button aria-label={tr('a11y.delete')} onClick={() => { if (confirm(tr('recipesModule.deleteThisRecipe'))) deleteRecipe(viewing.id); }}
                    className="rounded-xl p-2 text-muted hover:bg-elevated hover:text-danger transition">
                    <Trash2 className="h-5 w-5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Meta */}
            <div className="mb-5 flex flex-wrap gap-3">
              {(() => { const cat = categoryMeta(viewing.category); return (
                <span className="flex items-center gap-1 rounded-lg bg-elevated px-3 py-1.5 text-sm">
                  {cat.emoji} {tr(cat.labelKey)}
                </span>
              ); })()}
              {viewing.prep_time_mins && (
                <span className="flex items-center gap-1 rounded-lg bg-elevated px-3 py-1.5 text-sm">
                  <Clock className="h-4 w-4 text-muted" /> {tr('recipes.prep')} {viewing.prep_time_mins} min
                </span>
              )}
              {viewing.cook_time_mins && (
                <span className="flex items-center gap-1 rounded-lg bg-elevated px-3 py-1.5 text-sm">
                  <Flame className="h-4 w-4 text-accent" /> {tr('recipes.cook')} {viewing.cook_time_mins} min
                </span>
              )}
              {viewing.cuisine && <span className="rounded-lg bg-elevated px-3 py-1.5 text-sm">{viewing.cuisine}</span>}
              {viewing.allergy_flags?.map((f) => <Badge key={f} tone="neutral">{flagLabel(tr, f)}</Badge>)}
            </div>

            {/* Servings adjuster */}
            <div className="mb-5 flex items-center gap-4 rounded-2xl border border-border bg-elevated/50 p-4">
              <span className="text-sm font-semibold">{tr('recipes.servings')}</span>
              <div className="flex items-center gap-3">
                <button onClick={() => setServingsOverride((s) => Math.max(1, (s ?? viewing.servings) - 1))}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-border hover:bg-elevated transition text-lg font-bold coarse:min-h-11 coarse:min-w-11">−</button>
                <span className="text-lg font-bold">{servingsOverride ?? viewing.servings}</span>
                <button onClick={() => setServingsOverride((s) => (s ?? viewing.servings) + 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-border hover:bg-elevated transition text-lg font-bold coarse:min-h-11 coarse:min-w-11">+</button>
              </div>
              <Button variant="outline" size="sm" className="ml-auto" onClick={() => addToGrocery(viewing)}>
                <ShoppingCart className="h-4 w-4" /> {tr('recipes.addToGroceryList')}
              </Button>
            </div>

            {/* AI Remix — saves a transformed variant to your recipes */}
            <div className="mb-5 rounded-2xl border border-brand/25 bg-brand/5 p-3">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><Sparkles className="h-4 w-4 text-brand-text" /> {tr('recipes.aiRemix')}</p>
              <div className="flex flex-wrap gap-2">
                {RECIPE_AI_ACTIONS.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => remix(viewing, a.id)}
                    disabled={aiBusy !== null}
                    className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium transition hover:border-brand/50 hover:bg-elevated disabled:opacity-50"
                  >
                    {aiBusy === a.id ? tr('recipesModule.working') : tr(aiActionKey(a.id))}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-muted">{tr('recipes.createsANewVariantInYour')}</p>
            </div>

            {/* Ingredients */}
            <div className="mb-5">
              <h3 className="mb-3 text-base font-bold">{tr('recipes.ingredients')}</h3>
              <div className="space-y-2">
                {((viewing.ingredients as unknown as Ingredient[]) ?? []).map((ing, i) => {
                  const multiplier = (servingsOverride ?? viewing.servings) / viewing.servings;
                  const qty = scaleQuantity(ing.quantity, multiplier);
                  return (
                    <div key={i} className="flex items-center gap-3 rounded-xl bg-elevated/40 px-3 py-2.5 text-sm">
                      <span className="h-2 w-2 rounded-full bg-brand flex-shrink-0" />
                      {qty && <span className="font-semibold w-12 flex-shrink-0">{qty} {ing.unit}</span>}
                      <span>{ing.name}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Instructions */}
            <div className="mb-5">
              <h3 className="mb-3 text-base font-bold">{tr('recipes.instructions')}</h3>
              <div className="space-y-3">
                {((viewing.instructions as unknown as InstructionStep[]) ?? []).map((step, i) => (
                  <div key={i} className="flex gap-4 text-sm">
                    <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold text-brand-fg">
                      {step.step ?? i + 1}
                    </div>
                    <p className="flex-1 leading-relaxed text-muted pt-0.5">{step.text}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Notes */}
            {viewing.notes && (
              <div className="mb-5 rounded-xl bg-warning/10 p-4 text-sm">
                <p className="font-semibold text-warning mb-1">{tr('recipes.chefAposSNotes')}</p>
                <p className="text-muted">{viewing.notes}</p>
              </div>
            )}

            {/* Footer */}
            <div className="flex items-center justify-between pt-2">
              {viewing.source_url && (
                <a href={safeWebLink(viewing.source_url) ?? undefined} target="_blank" rel="noreferrer"
                  className="flex items-center gap-1 text-sm text-brand-text hover:underline">
                  <ExternalLink className="h-3.5 w-3.5" /> {tr('recipes.viewOriginal')}
                </a>
              )}
              <Button onClick={() => markMade(viewing)} className="ml-auto">
                <Check className="h-4 w-4" /> {tr('recipes.madeItToday')}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Add/Edit modal */}
      {(addOpen || editing) && (
        <RecipeFormModal
          recipe={editing}
          familyId={familyId}
          userId={userId}
          onClose={() => { setAddOpen(false); setEditing(null); }}
          onSaved={() => { setAddOpen(false); setEditing(null); void refresh(); }}
        />
      )}

      {/* Import from a link — preview first, then save (and optionally add to groceries) */}
      {linkOpen && (
        <RecipeLinkImport
          onClose={() => setLinkOpen(false)}
          onSaved={() => { void refresh(); }}
          onAddToGroceries={(saved) => addToGrocery(saved)}
        />
      )}

      {groceryPrompt && (
        <Modal open onClose={() => setGroceryPrompt(null)} title={tr('recipes.createAGroceryList')}>
          <form onSubmit={(e) => { e.preventDefault(); void createListAndAdd(); }} className="space-y-4">
            <p className="text-sm text-muted">{tr('recipes.youDonAposTHaveA')} <span className="font-medium text-fg">{groceryPrompt.name}</span> {tr('recipes.toIt')}</p>
            <Field label={tr('recipes.listName')}>
              {(id) => <Input id={id} autoFocus value={newListName} onChange={(e) => setNewListName(e.target.value)} placeholder={tr('recipes.groceries')} />}
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setGroceryPrompt(null)}>{tr('recipes.cancel')}</Button>
              <Button type="submit" loading={creatingList} disabled={!newListName.trim()}>{tr('recipes.createAmpAdd')}</Button>
            </div>
          </form>
        </Modal>
      )}

      {tonightOpen && (
        <Modal open onClose={() => setTonightOpen(false)} title={tr('recipes.whatCanWeMakeTonight')}>
          <div className="space-y-4">
            <p className="text-sm text-muted">{tr('recipes.weAposLlPickFromYour')}</p>
            <Input value={tonightConstraint} onChange={(e) => setTonightConstraint(e.target.value)}
              placeholder={tr('recipes.eGWeHaveChickenRice')} />
            <Button onClick={suggestTonight} loading={tonightBusy} className="w-full">
              <Sparkles className="h-4 w-4" /> {tonightBusy ? 'Thinking…' : 'Suggest dinner'}
            </Button>

            {tonightPicks && tonightPicks.length === 0 && (
              <p className="rounded-xl border border-dashed border-border py-6 text-center text-sm text-muted">
                {tr('recipes.noMatchesYetSaveAFew')}
              </p>
            )}
            {tonightPicks && tonightPicks.length > 0 && (
              <ul className="space-y-2">
                {tonightPicks.map((p) => {
                  const recipe = (recipes ?? []).find((r) => r.id === p.id);
                  return (
                    <li key={p.id}>
                      <button
                        onClick={() => { if (recipe) { setViewing(recipe); setTonightOpen(false); } }}
                        className="w-full rounded-xl border border-border bg-surface/40 p-3 text-left transition hover:border-brand/40"
                      >
                        <p className="text-sm font-semibold">{p.name}{p.cuisine ? <span className="ml-1 text-xs font-normal text-muted">· {p.cuisine}</span> : null}</p>
                        <p className="mt-0.5 text-xs text-muted">{p.reason}</p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

function RecipeFormModal({ recipe, familyId, userId, onClose, onSaved }: {
  recipe: Recipe | null; familyId: string; userId: string;
  onClose: () => void; onSaved: () => void;
}) {
  const tr = useTranslations();
  const { success, error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const [ingredients, setIngredients] = useState<Ingredient[]>(
    recipe ? (recipe.ingredients as unknown as Ingredient[]) : [{ name: '', quantity: '', unit: '' }]
  );
  // Section headings over a repeating list of controls, and one over a row of
  // buttons. All three are <span> named by `labelledGroup`: a <label> is for a
  // single control, and these name regions.
  const uid = useId();
  const ingredientsId = `${uid}ingredients`;
  const instructionsId = `${uid}instructions`;
  const flagsId = `${uid}flags`;
  const [instructions, setInstructions] = useState<InstructionStep[]>(
    recipe ? (recipe.instructions as unknown as InstructionStep[]) : [{ step: 1, text: '' }]
  );
  const [selectedFlags, setSelectedFlags] = useState<string[]>(recipe?.allergy_flags ?? []);

  function addIngredient() { setIngredients((p) => [...p, { name: '', quantity: '', unit: '' }]); }
  function addStep() { setInstructions((p) => [...p, { step: p.length + 1, text: '' }]); }
  function updateIngredient(i: number, f: keyof Ingredient, v: string) {
    setIngredients((p) => p.map((ing, idx) => idx === i ? { ...ing, [f]: v } : ing));
  }
  function updateStep(i: number, text: string) {
    setInstructions((p) => p.map((s, idx) => idx === i ? { ...s, text } : s));
  }
  function removeIngredient(i: number) { setIngredients((p) => p.filter((_, idx) => idx !== i)); }
  function removeStep(i: number) { setInstructions((p) => p.filter((_, idx) => idx !== i).map((s, idx) => ({ ...s, step: idx + 1 }))); }
  function toggleFlag(f: string) { setSelectedFlags((p) => p.includes(f) ? p.filter((x) => x !== f) : [...p, f]); }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const g = (k: string) => String(form.get(k) ?? '').trim() || null;
    const payload = {
      name: g('name') ?? '',
      description: g('description'),
      category: g('category') ?? 'dinner',
      cuisine: g('cuisine'),
      servings: Number(form.get('servings') ?? 4),
      prep_time_mins: form.get('prep_time_mins') ? Number(form.get('prep_time_mins')) : null,
      cook_time_mins: form.get('cook_time_mins') ? Number(form.get('cook_time_mins')) : null,
      difficulty: g('difficulty') ?? 'medium',
      notes: g('notes'),
      source_url: g('source_url'),
      photo_url: g('photo_url'),
      ingredients: ingredients.filter((i) => i.name.trim()),
      instructions: instructions.filter((s) => s.text.trim()),
      allergy_flags: selectedFlags,
    };
    if (!payload.name) return toastError(tr('recipesModule.recipeNameIsRequired'));
    setLoading(true);
    const supabase = createClient();
    const { data: savedRecipe, error } = recipe
      ? await supabase.from('family_recipes').update(payload as never).eq('id', recipe.id).select('id')
      : await supabase.from('family_recipes').insert({ ...payload, family_id: familyId, created_by: userId } as never).select('id');
    setLoading(false);
    if (error) { toastError(describeDbError(error)); return; }
    if (wroteNoRows(savedRecipe)) { toastError(tr('errors.thatChangeWasNotSaved')); return; }
    success(recipe ? 'Recipe updated' : 'Recipe added');
    onSaved();
  }

  return (
    <Modal open onClose={onClose} title={recipe ? tr('dialogTitle.editRecipe') : tr('dialogTitle.newRecipe')}>
      <form onSubmit={onSubmit} className="max-h-[75vh] space-y-4 overflow-y-auto pr-1">
        <Field label={tr('recipes.recipeName')} required>
          {(id) => <Input id={id} name="name" defaultValue={recipe?.name ?? ''} placeholder={tr('recipesModule.grandmaSSpaghettiTacoTuesday')} autoFocus />}
        </Field>
        <Field label={tr('recipes.description')}>
          {(id) => <Textarea id={id} name="description" defaultValue={recipe?.description ?? ''} placeholder={tr('recipes.aBriefDescriptionOfThisDish')} className="min-h-[60px]" />}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr('recipes.category')}>
            {(id) => (
              <select id={id} name="category" defaultValue={recipe?.category ?? 'dinner'}
                className="w-full rounded-xl border border-border bg-surface/60 px-3 py-2.5 text-sm focus:border-brand focus:outline-none">
                {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.emoji} {tr(c.labelKey)}</option>)}
              </select>
            )}
          </Field>
          <Field label={tr('recipes.difficulty')}>
            {(id) => (
              <select id={id} name="difficulty" defaultValue={recipe?.difficulty ?? 'medium'}
                className="w-full rounded-xl border border-border bg-surface/60 px-3 py-2.5 text-sm focus:border-brand focus:outline-none">
                {DIFFICULTIES.map((d) => <option key={d.id} value={d.id}>{tr(d.labelKey)}</option>)}
              </select>
            )}
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr('recipes.servings')}>
            {(id) => <Input id={id} name="servings" type="number" min={1} defaultValue={recipe?.servings ?? 4} />}
          </Field>
          <Field label={tr('recipes.prepTimeMin')}>
            {(id) => <Input id={id} name="prep_time_mins" type="number" min={0} defaultValue={recipe?.prep_time_mins ?? ''} placeholder="15" />}
          </Field>
          <Field label={tr('recipes.cookTimeMin')}>
            {(id) => <Input id={id} name="cook_time_mins" type="number" min={0} defaultValue={recipe?.cook_time_mins ?? ''} placeholder="30" />}
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr('recipes.cuisine')}>
            {(id) => <Input id={id} name="cuisine" defaultValue={recipe?.cuisine ?? ''} placeholder={tr('recipes.italianMexicanAmerican')} />}
          </Field>
          <Field label={tr('recipes.photoUrl')}>
            {(id) => <Input id={id} name="photo_url" type="url" defaultValue={recipe?.photo_url ?? ''} placeholder="https://…" />}
          </Field>
        </div>

        {/* Ingredients */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span id={ingredientsId} className="text-sm font-medium">{tr('recipes.ingredients')}</span>
            <button type="button" onClick={addIngredient} className="text-xs text-brand-text hover:underline">{tr('recipes.addIngredient')}</button>
          </div>
          <div {...labelledGroup(ingredientsId)} className="space-y-2">
            {ingredients.map((ing, i) => (
              <div key={i} className="flex gap-2">
                <Input value={ing.quantity} onChange={(e) => updateIngredient(i, 'quantity', e.target.value)} placeholder="2" className="w-16 flex-shrink-0" />
                <Input value={ing.unit} onChange={(e) => updateIngredient(i, 'unit', e.target.value)} placeholder="cups" className="w-20 flex-shrink-0" />
                <Input value={ing.name} onChange={(e) => updateIngredient(i, 'name', e.target.value)} placeholder={tr('recipes.ingredientName')} className="flex-1" />
                <button type="button" aria-label={tr('a11y.remove')} onClick={() => removeIngredient(i)} className="rounded-lg p-2 text-muted hover:text-danger"><X className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
        </div>

        {/* Instructions */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span id={instructionsId} className="text-sm font-medium">{tr('recipes.instructions')}</span>
            <button type="button" onClick={addStep} className="text-xs text-brand-text hover:underline">{tr('recipes.addStep')}</button>
          </div>
          <div {...labelledGroup(instructionsId)} className="space-y-2">
            {instructions.map((step, i) => (
              <div key={i} className="flex gap-3">
                <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold text-brand-fg">
                  {step.step}
                </div>
                <Textarea value={step.text} onChange={(e) => updateStep(i, e.target.value)}
                  placeholder={tr('recipes.stepPlaceholder', { n: step.step })} className="flex-1 min-h-[60px]" />
                <button type="button" aria-label={tr('a11y.remove')} onClick={() => removeStep(i)} className="rounded-lg p-2 text-muted hover:text-danger self-start"><X className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
        </div>

        {/* Allergy flags */}
        <div>
          <span id={flagsId} className="mb-2 block text-sm font-medium">{tr('recipes.dietaryFlags')}</span>
          <div {...labelledGroup(flagsId)} className="flex flex-wrap gap-2">
            {ALLERGY_FLAGS.map((f) => (
              <button key={f} type="button" onClick={() => toggleFlag(f)}
                className={cn('rounded-lg border px-2.5 py-1 text-xs font-medium transition',
                  selectedFlags.includes(f) ? 'border-success/60 bg-success/10 text-success' : 'border-border hover:bg-elevated')}>
                {selectedFlags.includes(f) && <Check className="mr-1 inline h-3 w-3" />}
                {flagLabel(tr, f)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr('recipes.notes')}>
            {(id) => <Textarea id={id} name="notes" defaultValue={recipe?.notes ?? ''} placeholder={tr('recipesModule.chefSTipsSubstitutions')} className="min-h-[60px]" />}
          </Field>
          <Field label={tr('recipes.sourceUrl')}>
            {(id) => <Input id={id} name="source_url" type="url" defaultValue={recipe?.source_url ?? ''} placeholder="https://…" />}
          </Field>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>{tr('recipes.cancel')}</Button>
          <Button type="submit" loading={loading}>{recipe ? 'Save Recipe' : 'Add Recipe'}</Button>
        </div>
      </form>
    </Modal>
  );
}
