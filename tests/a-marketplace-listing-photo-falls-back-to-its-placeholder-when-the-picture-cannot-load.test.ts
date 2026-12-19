// components/marketplace/listing-image.tsx — the photo on a marketplace card:
// the family board, browse results, auctions, deals, collections, a creator's
// shop, the seller's own list and the listing page itself. `photo_url` is free
// text a family member typed or pasted, so it can be missing, not https, or
// dead. The component has one element, the <img>, and one thing it does with
// it: when the browser reports that the picture could not be loaded, the
// caller's placeholder takes its place instead of a broken-image glyph.
//
// The REAL ListingImage, rendered with tests/helpers/module-harness.tsx. It
// imports nothing but React, so nothing else is replaced. The browser's part —
// the `error` event of an <img> — is delivered by calling the handler the
// component put on the element, which is all React does with that event.
//
// Six of the screens above are server pages, so the <img> is already in the
// HTML and the browser starts on it before React is listening. An `error` fired
// in that gap is fired once and never again (React replays clicks made before
// hydration, not image errors), so the last block here hands the component the
// element the browser holds at that moment — finished and empty, finished and
// drawn, or still loading — the way React does when it attaches a ref.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));

const { ListingImage } = await import('@/components/marketplace/listing-image');
const { renderToStaticMarkup } = await import('react-dom/server');

const SCOOTER = 'https://images.example/scooter.jpg';
const BIKE = 'https://images.example/bike.jpg';
const PLACEHOLDER = 'No photo';

type Card = { src: string | null | undefined; alt?: string; className?: string };

/** One card's photo, with a placeholder the test can tell apart by its name. */
function photo({ src, alt = 'Blue scooter', className = 'h-40 w-full object-cover' }: Card, key?: string) {
  return createElement(ListingImage, {
    key, src, alt, className,
    fallback: createElement('div', { 'data-placeholder': alt }, PLACEHOLDER),
  });
}

const show = (card: Card) => render(h.hooks, photo(card));
const pictures = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'img');
const placeholders = (tree: ReactNode) => nodes(tree).filter((node) => typeof node.props['data-placeholder'] === 'string');

/** The browser could not load the picture: it fires `error` at the element. */
function failToLoad(img: Node): void {
  const onError = img.props.onError;
  expect(typeof onError).toBe('function');
  (onError as (event: unknown) => void)({ type: 'error', currentTarget: {}, target: {} });
}

/**
 * The element the browser holds for an <img>. Assigning `src` — even the same
 * address — starts the load over, and `onReload` is what that second attempt
 * ends in.
 */
function browserImage(img: Node, state: { complete: boolean; naturalWidth: number }, onReload: () => void) {
  const reloads: string[] = [];
  const element = {
    complete: state.complete,
    naturalWidth: state.naturalWidth,
    get src() { return String(img.props.src); },
    set src(address: string) { reloads.push(address); onReload(); },
  };
  return { element, reloads };
}

/** React handing the component its element: at hydration, or when it mounts. */
function attach(img: Node, element: unknown): void {
  expect(typeof img.props.ref).toBe('function');
  (img.props.ref as (element: unknown) => void)(element);
}

beforeEach(() => { resetHookSlots(h.hooks); });

describe('a marketplace listing photo', () => {
  it('CONTROL-74703EA2EBB6 the photo is named after its listing, and a picture the browser cannot load is replaced by the placeholder', () => {
    const tree = show({ src: SCOOTER, alt: 'Blue scooter', className: 'h-40 w-full object-cover' });

    // The one element this component owns, as the caller asked for it.
    const shown = pictures(tree);
    expect(shown).toHaveLength(1);
    const img = shown[0];
    expect(img.props.src).toBe(SCOOTER);
    expect(img.props.alt).toBe('Blue scooter');
    expect(img.props.className).toBe('h-40 w-full object-cover');
    // Off-screen cards do not fetch, and an arbitrary host is not told which
    // page of the app asked.
    expect(img.props.loading).toBe('lazy');
    expect(img.props.referrerPolicy).toBe('no-referrer');
    // While the picture is up there is no placeholder beside it.
    expect(placeholders(tree)).toHaveLength(0);
    expect(text(tree)).toBe('');

    failToLoad(img);

    const after = show({ src: SCOOTER, alt: 'Blue scooter' });
    expect(pictures(after)).toHaveLength(0);
    expect(placeholders(after)).toHaveLength(1);
    expect(text(after)).toBe(PLACEHOLDER);

    // The card re-rendering (a list refresh) does not put the dead picture back.
    const again = show({ src: SCOOTER, alt: 'Blue scooter' });
    expect(pictures(again)).toHaveLength(0);
    expect(text(again)).toBe(PLACEHOLDER);
  });

  it.each([
    ['no photo was ever set', null],
    ['the listing row has no photo field', undefined],
    ['the photo was cleared', ''],
    ['the photo is only spaces', '   \n'],
  ])('a listing where %s shows the placeholder and asks the browser for nothing', (_why, src) => {
    const tree = show({ src });
    expect(pictures(tree)).toHaveLength(0);
    expect(placeholders(tree)).toHaveLength(1);
    expect(text(tree)).toBe(PLACEHOLDER);
  });

  it.each([
    ['plain http, which a secure page would block', 'http://images.example/scooter.jpg'],
    ['a protocol-relative address', '//images.example/scooter.jpg'],
    ['a path on this site', '/uploads/scooter.jpg'],
    ['a bare host', 'images.example/scooter.jpg'],
    ['an inline data: picture', 'data:image/png;base64,iVBORw0KGgo='],
    ['a script address', 'javascript:alert(1)'],
    ['https with one slash', 'https:/images.example/scooter.jpg'],
    ['https buried in other text', 'see https://images.example/scooter.jpg'],
  ])('a photo address that is %s is never handed to the browser', (_why, src) => {
    const tree = show({ src });
    expect(pictures(tree)).toHaveLength(0);
    expect(placeholders(tree)).toHaveLength(1);
    expect(text(tree)).toBe(PLACEHOLDER);
  });

  it('an https address pasted with stray spaces or capitals is shown, without the spaces', () => {
    const tree = show({ src: '  HTTPS://Images.example/Scooter.JPG \n' });
    const shown = pictures(tree);
    expect(shown).toHaveLength(1);
    expect(shown[0].props.src).toBe('HTTPS://Images.example/Scooter.JPG');
    expect(placeholders(tree)).toHaveLength(0);
  });

  it('a card whose photo failed shows the next photo it is given, and that one fails on its own', () => {
    failToLoad(pictures(show({ src: SCOOTER }))[0]);
    expect(pictures(show({ src: SCOOTER }))).toHaveLength(0);

    // The same card, now holding another listing (or the seller fixed the link).
    const replaced = show({ src: BIKE, alt: 'Red bike' });
    const shown = pictures(replaced);
    expect(shown).toHaveLength(1);
    expect(shown[0].props.src).toBe(BIKE);
    expect(shown[0].props.alt).toBe('Red bike');
    expect(placeholders(replaced)).toHaveLength(0);

    failToLoad(shown[0]);
    const failedAgain = show({ src: BIKE, alt: 'Red bike' });
    expect(pictures(failedAgain)).toHaveLength(0);
    expect(placeholders(failedAgain).map((node) => node.props['data-placeholder'])).toEqual(['Red bike']);

    // Going back to the first address is a new attempt at it, not a memory of
    // the earlier failure.
    const back = show({ src: SCOOTER });
    expect(pictures(back).map((node) => node.props.src)).toEqual([SCOOTER]);
    expect(placeholders(back)).toHaveLength(0);
  });

  it('a photo that failed on one card leaves the photo on the next card alone', () => {
    const grid = () => render(h.hooks, createElement('ul', null,
      photo({ src: SCOOTER, alt: 'Blue scooter' }, 'scooter'),
      photo({ src: BIKE, alt: 'Red bike' }, 'bike')));

    const before = pictures(grid());
    expect(before.map((node) => node.props.alt)).toEqual(['Blue scooter', 'Red bike']);

    failToLoad(before[0]);

    const after = grid();
    expect(pictures(after).map((node) => node.props.src)).toEqual([BIKE]);
    expect(placeholders(after).map((node) => node.props['data-placeholder'])).toEqual(['Blue scooter']);
  });

  describe('on a server-rendered page, where the browser starts on the picture before React is listening', () => {
    it('a picture that had already failed is loaded again, so the failure is heard and the placeholder replaces it', () => {
      // What the server sends: the <img> itself, and no placeholder.
      const html = renderToStaticMarkup(photo({ src: SCOOTER }));
      expect(html).toContain(`<img src="${SCOOTER}"`);
      expect(html).not.toContain(PLACEHOLDER);

      resetHookSlots(h.hooks);
      const img = pictures(show({ src: SCOOTER }))[0];
      // The address was dead: the browser is finished with it, has no pixels,
      // and has already fired the one `error` it fires. The second attempt
      // fails too, this time with the handler attached.
      const { element, reloads } = browserImage(img, { complete: true, naturalWidth: 0 }, () => failToLoad(img));
      attach(img, element);

      expect(reloads).toEqual([SCOOTER]);
      const after = show({ src: SCOOTER });
      expect(pictures(after)).toHaveLength(0);
      expect(placeholders(after)).toHaveLength(1);
      expect(text(after)).toBe(PLACEHOLDER);
    });

    it('a finished picture with no pixels is asked for again, not written off: if it loads this time it stays', () => {
      const img = pictures(show({ src: SCOOTER }))[0];
      // The second attempt succeeds, so no `error` follows it.
      const { element, reloads } = browserImage(img, { complete: true, naturalWidth: 0 }, () => {});
      attach(img, element);

      expect(reloads).toEqual([SCOOTER]);
      const after = show({ src: SCOOTER });
      expect(pictures(after).map((node) => node.props.src)).toEqual([SCOOTER]);
      expect(placeholders(after)).toHaveLength(0);
    });

    it.each([
      ['had already loaded', { complete: true, naturalWidth: 640 }],
      ['is still on its way', { complete: false, naturalWidth: 0 }],
    ])('a picture that %s is not fetched a second time', (_when, state) => {
      const img = pictures(show({ src: SCOOTER }))[0];
      const { element, reloads } = browserImage(img, state, () => failToLoad(img));
      attach(img, element);

      expect(reloads).toEqual([]);
      const after = show({ src: SCOOTER });
      expect(pictures(after).map((node) => node.props.src)).toEqual([SCOOTER]);
      expect(placeholders(after)).toHaveLength(0);
      // React attaches a ref again whenever it is a new function, so the same
      // one on every render is what keeps a re-render from repeating the check.
      expect(pictures(after)[0].props.ref).toBe(img.props.ref);
    });

    it('the picture leaving the screen is not mistaken for one to load again', () => {
      const img = pictures(show({ src: SCOOTER }))[0];
      // React detaches with null when the <img> is removed.
      attach(img, null);

      const after = show({ src: SCOOTER });
      expect(pictures(after).map((node) => node.props.src)).toEqual([SCOOTER]);
      expect(placeholders(after)).toHaveLength(0);
    });
  });
});
