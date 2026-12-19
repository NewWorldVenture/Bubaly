'use client';

// "Import from a link": a parent pastes a recipe page, sees what Bubaly read
// from it, and saves it — or, when the page carries no recipe Bubaly can read,
// pastes the ingredients instead. Nothing is saved before they choose Save.
//
// Every string shown here came from someone else's web page. It is rendered as
// React TEXT only (nothing in this file injects raw HTML), it was
// reduced to plain text on the server (lib/recipes/from-link.ts), and the one
// URL that reaches an attribute — the photo — passes safeWebLink first.

import { useState } from 'react';
import { Link2, ShoppingCart, Users, Clock, ExternalLink } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input, Field, Textarea } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { useTranslations } from '@/components/i18n/locale-provider';
import { safeWebLink } from '@/lib/utils/safe-link';
import { recipeSourceHost, type LinkRecipe } from '@/lib/recipes/from-link';
import {
  previewRecipeFromLinkAction, saveRecipeFromLinkAction, type RecipeLinkSaveResult,
} from '@/app/(app)/dashboard/recipes/link-actions';
import type { Tables } from '@/lib/database.types';

/** The same in every language: a web address is not translated. */
const LINK_PLACEHOLDER = 'https://…';

type Recipe = Tables<'family_recipes'>;

/** Failures where typing the ingredients in is the useful next step. */
const PASTE_INSTEAD = new Set(['no_recipe', 'unreachable', 'not_a_page', 'too_large']);

export function RecipeLinkImport({ onClose, onSaved, onAddToGroceries }: {
  onClose: () => void;
  onSaved: (recipe: Recipe) => void;
  /** May return a promise; the dialog waits for it before closing. */
  onAddToGroceries: (recipe: Recipe) => unknown;
}) {
  const tr = useTranslations();
  const { success, error: toastError } = useToast();
  const [url, setUrl] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState<null | 'save' | 'groceries'>(null);
  const [recipe, setRecipe] = useState<LinkRecipe | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pasteFor, setPasteFor] = useState<string | null>(null);
  const [pastedTitle, setPastedTitle] = useState('');
  const [pastedIngredients, setPastedIngredients] = useState('');
  const [pastedSteps, setPastedSteps] = useState('');

  function startOver() {
    setRecipe(null); setProblem(null); setPasteFor(null);
    setPastedTitle(''); setPastedIngredients(''); setPastedSteps('');
  }

  async function read() {
    startOver();
    setReading(true);
    try {
      const result = await previewRecipeFromLinkAction({ url });
      if (result.ok) { setRecipe(result.recipe); return; }
      setProblem(result.error);
      if (result.sourceUrl && PASTE_INSTEAD.has(result.reason)) setPasteFor(result.sourceUrl);
    } catch {
      setProblem(tr('recipesModule.linkCouldNotRead'));
    } finally {
      setReading(false);
    }
  }

  async function save(alsoGroceries: boolean) {
    setSaving(alsoGroceries ? 'groceries' : 'save');
    let result: RecipeLinkSaveResult;
    try {
      result = recipe
        ? await saveRecipeFromLinkAction({ recipe })
        : await saveRecipeFromLinkAction({ pasted: { title: pastedTitle, ingredientsText: pastedIngredients, stepsText: pastedSteps, sourceUrl: pasteFor ?? '' } });
    } catch {
      result = { ok: false, error: tr('recipesModule.linkCouldNotSave') };
    }
    if (!result.ok) { setSaving(null); toastError(result.error); return; }
    success(result.already ? tr('recipesModule.linkAlreadySaved') : tr('recipesModule.linkSaved'));
    onSaved(result.recipe);
    if (alsoGroceries) await onAddToGroceries(result.recipe);
    setSaving(null);
    onClose();
  }

  const photo = safeWebLink(recipe?.imageUrl);
  const host = recipe ? recipeSourceHost(recipe.sourceUrl) : pasteFor ? recipeSourceHost(pasteFor) : '';
  const minutes = recipe ? (recipe.totalMins ?? ((recipe.prepMins ?? 0) + (recipe.cookMins ?? 0))) : 0;
  const canSavePaste = pastedTitle.trim().length > 0 && pastedIngredients.trim().length > 0;

  return (
    <Modal open onClose={onClose} title={tr('recipesModule.linkDialogTitle')} description={tr('recipesModule.linkDialogDescription')}>
      <div className="max-h-[75vh] space-y-4 overflow-y-auto">
        <form onSubmit={(e) => { e.preventDefault(); if (url.trim()) void read(); }} className="space-y-3">
          <Field label={tr('recipesModule.linkLabel')}>
            {(id) => (
              <Input id={id} type="url" inputMode="url" autoComplete="off" autoFocus value={url}
                onChange={(e) => setUrl(e.target.value)} placeholder={LINK_PLACEHOLDER} />
            )}
          </Field>
          <Button type="submit" loading={reading} disabled={!url.trim() || saving !== null} className="w-full">
            <Link2 className="h-4 w-4" /> {tr('recipesModule.linkRead')}
          </Button>
        </form>

        {problem && (
          <p role="status" className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm">{problem}</p>
        )}

        {recipe && (
          <section aria-label={tr('recipesModule.linkPreview')} className="space-y-4 rounded-2xl border border-border bg-elevated/40 p-4">
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photo} alt={recipe.title} referrerPolicy="no-referrer" className="h-40 w-full rounded-xl object-cover" />
            )}
            <div>
              <h3 className="text-lg font-bold">{recipe.title}</h3>
              {host && <p className="mt-0.5 text-xs text-muted">{tr('recipesModule.linkFrom', { host })}</p>}
              {recipe.description && <p className="mt-2 line-clamp-3 text-sm text-muted">{recipe.description}</p>}
            </div>
            <div className="flex flex-wrap gap-3 text-sm text-muted">
              {recipe.servings !== null && (
                <span className="flex items-center gap-1"><Users className="h-4 w-4" /> {tr('recipesModule.linkServes', { count: recipe.servings })}</span>
              )}
              {minutes > 0 && (
                <span className="flex items-center gap-1"><Clock className="h-4 w-4" /> {tr('recipesModule.linkMinutes', { count: minutes })}</span>
              )}
            </div>
            {recipe.ingredients.length > 0 && (
              <div>
                <h4 className="mb-2 text-sm font-semibold">{tr('recipesModule.linkIngredients', { count: recipe.ingredients.length })}</h4>
                <ul className="space-y-1 text-sm">
                  {recipe.ingredients.map((ing, i) => (
                    <li key={i} className="flex gap-2">
                      {ing.quantity && <span className="font-semibold">{`${ing.quantity} ${ing.unit}`.trim()}</span>}
                      <span>{ing.name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {recipe.steps.length > 0 && (
              <div>
                <h4 className="mb-2 text-sm font-semibold">{tr('recipesModule.linkSteps', { count: recipe.steps.length })}</h4>
                <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
                  {recipe.steps.map((step) => <li key={step.step}>{step.text}</li>)}
                </ol>
              </div>
            )}
            {safeWebLink(recipe.sourceUrl) && (
              <a href={safeWebLink(recipe.sourceUrl) ?? undefined} target="_blank" rel="noreferrer noopener"
                className="inline-flex items-center gap-1 text-sm text-brand-text hover:underline">
                <ExternalLink className="h-3.5 w-3.5" /> {tr('recipes.viewOriginal')}
              </a>
            )}
          </section>
        )}

        {!recipe && pasteFor && (
          <section aria-label={tr('recipesModule.linkPasteHeading')} className="space-y-3 rounded-2xl border border-border bg-elevated/40 p-4">
            <p className="text-sm text-muted">{tr('recipesModule.linkPasteIntro', { host: host || pasteFor })}</p>
            <Field label={tr('recipesModule.linkPasteTitle')}>
              {(id) => <Input id={id} value={pastedTitle} onChange={(e) => setPastedTitle(e.target.value)} maxLength={200} />}
            </Field>
            <Field label={tr('recipesModule.linkPasteIngredients')}>
              {(id) => <Textarea id={id} value={pastedIngredients} onChange={(e) => setPastedIngredients(e.target.value)} rows={6} maxLength={20000} />}
            </Field>
            <Field label={tr('recipesModule.linkPasteSteps')}>
              {(id) => <Textarea id={id} value={pastedSteps} onChange={(e) => setPastedSteps(e.target.value)} rows={4} maxLength={50000} />}
            </Field>
          </section>
        )}

        {(recipe || pasteFor) && (
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => { startOver(); setUrl(''); }} disabled={saving !== null}>
              {tr('recipesModule.linkTryAnother')}
            </Button>
            <Button type="button" variant="outline" onClick={() => void save(false)}
              loading={saving === 'save'} disabled={saving !== null || (!recipe && !canSavePaste)}>
              {tr('recipesModule.linkSave')}
            </Button>
            <Button type="button" onClick={() => void save(true)}
              loading={saving === 'groceries'} disabled={saving !== null || (!recipe && !canSavePaste)}>
              <ShoppingCart className="h-4 w-4" /> {tr('recipesModule.linkSaveAndGroceries')}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
