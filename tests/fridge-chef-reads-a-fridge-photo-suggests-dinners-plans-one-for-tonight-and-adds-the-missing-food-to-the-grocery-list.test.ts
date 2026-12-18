// components/meals/fridge-chef.tsx — mounted at /dashboard/fridge-chef.
//
// A family snaps a photo of the fridge; the chef reads it and suggests
// dinners. Each card can be planned for tonight, and a card that needs food
// can send what is missing to the grocery list. Four controls: the hidden
// camera input, the "Snap your fridge" button that opens it, "Plan for dinner"
// and "Add N to grocery".
//
// The REAL component, rendered with tests/helpers/module-harness.tsx. Only the
// network (fetch to /api/ai/pantry-chef), FileReader and object URLs are
// stubbed; the route itself is driven by tests/fridge-chef-*.test.ts.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, click, has, nodes, render, settle, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);

const { FridgeChef } = await import('@/components/meals/fridge-chef');
const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const STIR_FRY = { title: 'Garlic stir-fry', have: ['rice', 'garlic'], need: ['shrimp', 'butter'], steps: 'Fry it all.', minutes: 20, allergenConflict: null };
const OMELETTE = { title: 'Herb omelette', have: ['eggs', 'chives'], need: ['feta'], steps: 'Whisk and fold.', minutes: 10, allergenConflict: 'milk' };
const TOAST = { title: 'Cheese toast', have: ['bread', 'cheese'], need: [], steps: 'Grill.', minutes: 5, allergenConflict: null };

class PhotoReader {
  result = 'data:image/jpeg;base64,RlJJREdF';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL() { this.onload?.(); }
}

const screen = (): ReactNode => render(h.hooks, createElement(FridgeChef));
const photoInput = (tree: ReactNode) => {
  const inputs = nodes(tree).filter((n) => n.type === 'input');
  expect(inputs).toHaveLength(1);
  return inputs[0];
};
const pick = (tree: ReactNode, file: File) =>
  (photoInput(tree).props.onChange as (event: unknown) => unknown)({ target: { value: `C:\\fakepath\\${file.name}`, files: [file] } });
const photo = (name = 'fridge.jpg', type = 'image/jpeg', bytes = 3) => new File(['x'.repeat(bytes)], name, { type });
const flush = async () => { for (let pass = 0; pass < 4; pass++) await settle(); };

let fetchMock: ReturnType<typeof vi.fn>;
const bodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>);

/** Scan a photo whose reply lists `recipes`, then queue `replies` for the next calls. */
async function scanned(recipes: unknown[], ...replies: Response[]): Promise<ReactNode> {
  fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ recipes }));
  for (const reply of replies) fetchMock.mockResolvedValueOnce(reply);
  vi.stubGlobal('fetch', fetchMock);
  await pick(screen(), photo());
  await flush();
  return screen();
}

const card = (tree: ReactNode, title: string): Node => {
  const found = nodes(tree).filter((n) => n.type === 'div' && nodes(n).some((c) => c.type === 'h3' && c.props.children === title)
    && nodes(n).filter((c) => c.type === 'h3').length === 1 && nodes(n).some((c) => c.type === 'button'));
  return found[found.length - 1];
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  vi.stubGlobal('FileReader', PhotoReader);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fridge-photo');
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Fridge Chef', () => {
  describe('CONTROL-91A15D0AB6BF the photo input', () => {
    it('the photo input takes a camera image, sends it to the chef and shows the photo and the dinners it found', async () => {
      const first = screen();
      const input = photoInput(first);
      expect(input.props.type).toBe('file');
      expect(input.props.accept).toBe('image/*');
      expect(input.props.capture).toBe('environment');
      expect(has(first, t('fridgeChef.whatCanIMakeForDinner'))).toBe(true);
      expect(nodes(first).some((n) => n.type === 'img')).toBe(false);

      fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ recipes: [STIR_FRY, OMELETTE, TOAST] }));
      vi.stubGlobal('fetch', fetchMock);
      await pick(first, photo('pantry.jpg'));
      await flush();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/pantry-chef');
      expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST');
      expect(bodies()[0]).toEqual({ data: 'RlJJREdF', mediaType: 'image/jpeg' });

      const tree = screen();
      const img = nodes(tree).find((n) => n.type === 'img') as Node;
      expect(img.props.src).toBe('blob:fridge-photo');
      expect(img.props.alt).toBe(t('fridgeChef.yourFridge'));
      for (const title of ['Garlic stir-fry', 'Herb omelette', 'Cheese toast']) expect(has(tree, title)).toBe(true);
      expect(has(card(tree, 'Herb omelette'), 'May contain milk')).toBe(true);
      expect(has(card(tree, 'Garlic stir-fry'), '20m')).toBe(true);
      expect(has(card(tree, 'Garlic stir-fry'), 'shrimp')).toBe(true);
      expect(h.toasts.error).toEqual([]);
    });

    it('the photo input refuses a file that is not an image, or is over 5 MB, without sending it', async () => {
      fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      await pick(screen(), new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' }));
      await pick(screen(), photo('huge.jpg', 'image/jpeg', 5 * 1024 * 1024 + 1));
      await flush();

      expect(fetchMock).not.toHaveBeenCalled();
      expect(h.toasts.error).toEqual([t('fridgeChef.pleaseChooseAPhotoJpg'), t('fridgeChef.photoIsTooLarge5')]);
      expect(nodes(screen()).some((n) => n.type === 'img')).toBe(false);
    });

    it('the photo input says what went wrong when the chef refuses the photo, finds no food, or cannot be reached', async () => {
      fetchMock = vi.fn()
        .mockResolvedValueOnce(Response.json({ error: 'Too many fridge scans. Please wait.' }, { status: 429 }))
        .mockResolvedValueOnce(Response.json({ recipes: [] }))
        .mockRejectedValueOnce(new TypeError('offline'));
      vi.stubGlobal('fetch', fetchMock);
      for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) {
        await pick(screen(), photo(name));
        await flush();
      }
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(h.toasts.error).toEqual([
        'Too many fridge scans. Please wait.',
        t('fridgeChef.noFoodSpottedTryA'),
        t('fridgeChef.somethingWentWrongReadingThe'),
      ]);
      const tree = screen();
      expect(nodes(tree).filter((n) => n.type === 'h3')).toHaveLength(0);
      expect(byName(tree, 'Try another photo', 'button').props.disabled).toBe(false);
    });
    it('the photo input clears its pick, so the same photo can be chosen again after a failed scan', async () => {
      fetchMock = vi.fn()
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockResolvedValueOnce(Response.json({ recipes: [STIR_FRY] }));
      vi.stubGlobal('fetch', fetchMock);
      // The browser fires change only when the input's value changes: a pick
      // left in place makes choosing the same photo again do nothing.
      const target = { value: 'C:\\fakepath\\fridge.jpg', files: [photo()] };
      await (photoInput(screen()).props.onChange as (event: unknown) => unknown)({ target });
      await flush();
      expect(h.toasts.error).toEqual([t('fridgeChef.somethingWentWrongReadingThe')]);
      expect(target.value).toBe('');

      target.value = 'C:\\fakepath\\fridge.jpg';
      await (photoInput(screen()).props.onChange as (event: unknown) => unknown)({ target });
      await flush();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(has(screen(), 'Garlic stir-fry')).toBe(true);
    });
  });

  it('CONTROL-954335CE479F the Snap your fridge button opens the photo picker, says it is reading while a scan runs, then offers another photo', async () => {
    const first = screen();
    const buttons = nodes(first).filter((n) => n.type === 'button');
    expect(buttons).toHaveLength(1);
    const snap = byName(first, 'Snap your fridge', 'button');
    expect(snap).toBe(buttons[0]);
    expect(snap.props.disabled).toBe(false);

    // The button reaches the hidden input through its ref, as the browser would.
    const picker = { click: vi.fn() };
    (photoInput(first).props.ref as { current: unknown }).current = picker;
    await click(snap);
    expect(picker.click).toHaveBeenCalledTimes(1);

    // While the chef reads the photo the button is disabled and says so.
    let answer: (reply: Response) => void = () => {};
    fetchMock = vi.fn().mockReturnValueOnce(new Promise<Response>((resolve) => { answer = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    const scanning = pick(screen(), photo());
    await settle();
    const busy = screen();
    const reading = byName(busy, 'Reading your photo…', 'button');
    expect(reading.props.disabled).toBe(true);
    expect(has(busy, t('fridgeChef.cookingUpIdeasFromYourPhoto'))).toBe(true);

    answer(Response.json({ recipes: [STIR_FRY] }));
    await scanning;
    await flush();
    const done = screen();
    expect(allByName(done, 'Reading your photo…')).toHaveLength(0);
    expect(has(done, t('fridgeChef.cookingUpIdeasFromYourPhoto'))).toBe(false);
    const again = byName(done, 'Try another photo', 'button');
    expect(again.props.disabled).toBe(false);
    (photoInput(done).props.ref as { current: unknown }).current = picker;
    await click(again);
    expect(picker.click).toHaveBeenCalledTimes(2);
  });

  describe('CONTROL-CD24D19B8A2C Plan for dinner', () => {
    it('Plan for dinner puts that card on tonight\'s plan, and planning another card moves tonight to it', async () => {
      let answer: (reply: Response) => void = () => {};
      const tree = await scanned([STIR_FRY, OMELETTE]);
      fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { answer = resolve; }));
      fetchMock.mockResolvedValueOnce(Response.json({ planned: true, replaced: true }));

      const plan = byName(card(tree, 'Herb omelette'), t('fridgeChef.planForDinner'), 'button');
      expect(plan.props.type).toBe('button');
      expect(plan.props.disabled).toBe(false);
      const pending = click(plan);
      await settle();
      // One plan at a time: while it saves, every card's plan button waits.
      const saving = screen();
      expect(allByName(saving, t('fridgeChef.planForDinner'), 'button').map((b) => b.props.disabled)).toEqual([true, true]);
      answer(Response.json({ planned: true, replaced: false }));
      await pending;
      await flush();

      expect(bodies()[1]).toEqual({ addToPlan: { title: 'Herb omelette', steps: 'Whisk and fold.', have: ['eggs', 'chives'], need: ['feta'] } });
      expect(h.toasts.success).toEqual([t('fridgeChef.plannedForTonightDinner', { name: 'Herb omelette' })]);
      const afterFirst = screen();
      const onPlan = byName(card(afterFirst, 'Herb omelette'), 'On tonight\'s plan', 'button');
      expect(onPlan.props.disabled).toBe(true);
      const other = byName(card(afterFirst, 'Garlic stir-fry'), t('fridgeChef.planForDinner'), 'button');
      expect(other.props.disabled).toBe(false);

      await click(other);
      expect(bodies()[2]).toEqual({ addToPlan: { title: 'Garlic stir-fry', steps: 'Fry it all.', have: ['rice', 'garlic'], need: ['shrimp', 'butter'] } });
      expect(h.toasts.success.at(-1)).toBe(t('fridgeChef.plannedForTonightReplacing', { name: 'Garlic stir-fry' }));
      const afterSecond = screen();
      expect(byName(card(afterSecond, 'Garlic stir-fry'), 'On tonight\'s plan', 'button').props.disabled).toBe(true);
      expect(byName(card(afterSecond, 'Herb omelette'), t('fridgeChef.planForDinner'), 'button').props.disabled).toBe(false);
      expect(allByName(afterSecond, 'On tonight\'s plan')).toHaveLength(1);
    });

    it('Plan for dinner shows the route\'s refusal and leaves the card unplanned', async () => {
      const tree = await scanned([STIR_FRY],
        Response.json({ error: 'Not allowed for your role.' }, { status: 403 }),
        Response.json({}, { status: 500 }));
      await click(byName(tree, t('fridgeChef.planForDinner'), 'button'));
      await click(byName(screen(), t('fridgeChef.planForDinner'), 'button'));
      expect(h.toasts.error).toEqual(['Not allowed for your role.', t('fridgeChef.couldNotAddThatTo')]);
      expect(h.toasts.success).toEqual([]);
      const after = screen();
      expect(allByName(after, 'On tonight\'s plan')).toHaveLength(0);
      expect(byName(after, t('fridgeChef.planForDinner'), 'button').props.disabled).toBe(false);
    });
  });

  describe('CONTROL-A839F9B9DB0B Add to grocery', () => {
    it('Add to grocery sends that card\'s missing food to the grocery list and the card says it was added', async () => {
      const tree = await scanned([STIR_FRY, OMELETTE, TOAST], Response.json({ added: 1, skipped: 0 }));
      // A card with nothing to buy has no grocery button.
      expect(has(card(tree, 'Cheese toast'), t('fridgeChef.youHaveEverythingForThis'))).toBe(true);
      expect(allByName(card(tree, 'Cheese toast'), /to grocery$/)).toHaveLength(0);

      const add = byName(card(tree, 'Herb omelette'), 'Add 1 to grocery', 'button');
      expect(add.props.type).toBe('button');
      expect(add.props.disabled).toBe(false);
      await click(add);

      expect(bodies()[1]).toEqual({ addToGrocery: ['feta'] });
      expect(h.toasts.success).toEqual([t('fridgeChef.addedItemToGroceryOne', { count: 1 })]);
      const after = screen();
      const added = byName(card(after, 'Herb omelette'), t('fridgeChef.addedToGrocery'), 'button');
      expect(added.props.disabled).toBe(true);
      const other = byName(card(after, 'Garlic stir-fry'), 'Add 2 to grocery', 'button');
      expect(other.props.disabled).toBe(false);
    });

    it('Add to grocery does not say Added when the family\'s allergies kept every item off the list', async () => {
      const tree = await scanned([OMELETTE, STIR_FRY],
        Response.json({ added: 0, skipped: 0, swapped: [{ from: 'feta', to: null }] }),
        Response.json({ added: 0, skipped: 2 }));
      await click(byName(card(tree, 'Herb omelette'), 'Add 1 to grocery', 'button'));
      expect(bodies()[1]).toEqual({ addToGrocery: ['feta'] });
      expect(h.toasts.error).toEqual([t('fridgeChef.leftOffForAllergies', { names: 'feta' })]);
      const after = screen();
      expect(allByName(card(after, 'Herb omelette'), t('fridgeChef.addedToGrocery'))).toHaveLength(0);
      expect(byName(card(after, 'Herb omelette'), 'Add 1 to grocery', 'button').props.disabled).toBe(false);

      // Control: items already on the list ARE on it, so that card says so.
      await click(byName(card(after, 'Garlic stir-fry'), 'Add 2 to grocery', 'button'));
      expect(byName(card(screen(), 'Garlic stir-fry'), t('fridgeChef.addedToGrocery'), 'button').props.disabled).toBe(true);
    });

    it('Add to grocery shows the route\'s refusal and leaves the card ready to try again', async () => {
      const tree = await scanned([STIR_FRY],
        Response.json({ error: 'Fridge Chef is unavailable right now.' }, { status: 503 }));
      await click(byName(tree, 'Add 2 to grocery', 'button'));
      expect(bodies()[1]).toEqual({ addToGrocery: ['shrimp', 'butter'] });
      expect(h.toasts.error).toEqual(['Fridge Chef is unavailable right now.']);
      expect(h.toasts.success).toEqual([]);
      const after = screen();
      expect(allByName(after, t('fridgeChef.addedToGrocery'))).toHaveLength(0);
      expect(byName(after, 'Add 2 to grocery', 'button').props.disabled).toBe(false);
    });
  });
});
