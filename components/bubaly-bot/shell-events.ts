// Window events the signed-in frame uses so its pieces can ask each other for
// something without importing each other (the shell, the Ask Bubaly sheet, the
// command bar, quick capture and the home conversation are separate modules,
// some loaded on demand). Each name is namespaced and carries at most a prompt.

/** The id of the home conversation's composer (textarea or its wrapper). On a
 *  page that has it, "Ask Bubaly" focuses it instead of opening the sheet. */
export const BUBALY_HOME_COMPOSER_ID = 'bubaly-composer';

/** Fired when the shell focuses the home composer; `detail.prompt` may hold text to prefill. */
export const BUBALY_FOCUS_COMPOSER_EVENT = 'bubaly:focus-composer';

/** Fired after the sheet opens with a prompt; a conversation may adopt `detail.prompt`. */
export const BUBALY_PREFILL_EVENT = 'bubaly:prefill';

/** Opens the navigation search (components/app/command-bar.tsx). */
export const OPEN_COMMAND_BAR_EVENT = 'bubaly:open-command-bar';

/** Opens the quick capture sheet (components/app/quick-capture.tsx). */
export const OPEN_QUICK_CAPTURE_EVENT = 'bubaly:open-quick-capture';

export type BubalyPromptDetail = { prompt?: string };

function fire(name: string, detail?: BubalyPromptDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

export function openCommandBar(): void { fire(OPEN_COMMAND_BAR_EVENT); }
export function openQuickCapture(): void { fire(OPEN_QUICK_CAPTURE_EVENT); }

/** The textarea (or input) a composer element is, or holds. */
function composerField(el: Element | null): HTMLTextAreaElement | HTMLInputElement | null {
  if (!el) return null;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') return el as HTMLTextAreaElement;
  return el.querySelector('textarea, input[type="text"], input:not([type])');
}

/**
 * Put `prompt` into a React-controlled field. Setting `.value` alone is undone by
 * React on the next render, so the native setter is called and an input event
 * dispatched, which React treats as typing. An empty field only: never
 * overwrite what someone has started to write.
 */
export function prefillField(field: HTMLTextAreaElement | HTMLInputElement, prompt: string): void {
  if (!prompt || field.value.trim()) return;
  const proto = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(field, prompt); else field.value = prompt;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Focus (and optionally prefill) the first composer field inside `root`. */
export function focusComposerIn(root: Element | null, prompt?: string): boolean {
  const field = root?.querySelector<HTMLTextAreaElement | HTMLInputElement>('textarea, input[type="text"]') ?? null;
  if (!field) return false;
  if (prompt) prefillField(field, prompt);
  field.focus({ preventScroll: false });
  return true;
}

/**
 * On a page with the home conversation, focus its composer (scrolling it into
 * view) and return true; otherwise return false and do nothing.
 */
export function focusHomeComposer(prompt?: string): boolean {
  if (typeof document === 'undefined') return false;
  const host = document.getElementById(BUBALY_HOME_COMPOSER_ID);
  if (!host) return false;
  const field = composerField(host);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  host.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  if (field && prompt) prefillField(field, prompt);
  (field ?? (host as HTMLElement)).focus?.({ preventScroll: true });
  fire(BUBALY_FOCUS_COMPOSER_EVENT, { prompt });
  return true;
}

/** Tell a just-mounted sheet conversation about a prompt it was opened with. */
export function announcePrefill(prompt: string): void { fire(BUBALY_PREFILL_EVENT, { prompt }); }
