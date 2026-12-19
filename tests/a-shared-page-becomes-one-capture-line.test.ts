import { describe, expect, it } from 'vitest';
import { MAX_SHARED_CAPTURE_CHARS, sharedCaptureText } from '@/lib/capture/share';

/**
 * What the PWA share target hands /capture becomes the capture box's text.
 *
 * `tests/manifest-share-target.test.ts` checks that the page calls
 * `sharedCaptureText(`; nothing checked what it returns. A share sheet fills
 * title, text and url inconsistently, often repeats the link, can repeat a
 * query param, and can send a whole article, so each of those is pinned here.
 */
describe('a shared page becomes one capture line', () => {
  it('title, text and link arrive in reading order, one per line', () => {
    expect(sharedCaptureText({ title: 'Soccer sign-ups', text: 'Due Friday', url: 'https://example.org/signup' }))
      .toBe('Soccer sign-ups\nDue Friday\nhttps://example.org/signup');
  });

  it('the link a share sheet repeats inside the text appears once', () => {
    expect(sharedCaptureText({ text: 'https://example.org/a', url: 'https://example.org/a' })).toBe('https://example.org/a');
    expect(sharedCaptureText({ title: 'Recipe', text: 'Recipe', url: 'https://example.org/r' })).toBe('Recipe\nhttps://example.org/r');
  });

  it('whitespace around a field does not make a duplicate look new', () => {
    expect(sharedCaptureText({ text: '  https://example.org/a\n', url: 'https://example.org/a' })).toBe('https://example.org/a');
  });

  it('a field the share sheet left empty adds no blank line', () => {
    expect(sharedCaptureText({ title: '', text: '   ', url: 'https://example.org/only' })).toBe('https://example.org/only');
    expect(sharedCaptureText({ title: 'Just a title', text: null, url: undefined })).toBe('Just a title');
  });

  it('a repeated query param uses its first value, as the browser would', () => {
    expect(sharedCaptureText({ title: ['First', 'Second'], url: ['https://example.org/1', 'https://example.org/2'] }))
      .toBe('First\nhttps://example.org/1');
  });

  it('a repeated param whose first value is not text is treated as empty', () => {
    expect(sharedCaptureText({ title: [], text: [undefined as unknown as string, 'later'], url: 'https://example.org/x' }))
      .toBe('https://example.org/x');
  });

  it('nothing shared gives an empty box, not an error', () => {
    expect(sharedCaptureText(null)).toBe('');
    expect(sharedCaptureText(undefined)).toBe('');
    expect(sharedCaptureText({})).toBe('');
  });

  it('a whole shared article is cut to the capture limit', () => {
    const article = 'word '.repeat(2_000);
    const text = sharedCaptureText({ title: 'Long read', text: article });
    expect(text).toHaveLength(MAX_SHARED_CAPTURE_CHARS);
    expect(text.startsWith('Long read\nword word')).toBe(true);
  });

  it('text under the limit is kept whole', () => {
    const text = 'x'.repeat(MAX_SHARED_CAPTURE_CHARS);
    expect(sharedCaptureText({ text })).toBe(text);
  });
});
