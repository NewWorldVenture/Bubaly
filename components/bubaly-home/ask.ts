'use client';
// Hand a prompt to the Bubaly conversation on /home.
//
// First as a cancelable `bubaly:ask` window event, so the conversation (or the
// app-wide Ask Bubaly sheet) can take it and call preventDefault(). When
// nothing takes it, the prompt is typed into the home composer's own field and
// focused, so one more tap on Send asks it. Either way nothing is sent without
// the member pressing Send.

export const BUBALY_ASK_EVENT = 'bubaly:ask';
/** Fired first, so an open bottom sheet on /home closes before the composer takes focus. */
export const BUBALY_HOME_CLOSE_SHEETS_EVENT = 'bubaly-home:close-sheets';
export const HOME_COMPOSER_ATTR = 'data-bubaly-home-composer';

export type BubalyAskDetail = { prompt: string; source: 'home' };

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Type `prompt` into the home composer's field. False when there is no field to type into. */
export function prefillHomeComposer(prompt: string): boolean {
  const field = document.querySelector<HTMLTextAreaElement | HTMLInputElement>(
    `[${HOME_COMPOSER_ATTR}] textarea, [${HOME_COMPOSER_ATTR}] input[type="text"], [${HOME_COMPOSER_ATTR}] input:not([type])`,
  );
  if (!field) return false;
  // React tracks a controlled field's value through the prototype's setter; a
  // plain assignment would be overwritten on its next render.
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, prompt);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
  field.focus({ preventScroll: true });
  try { field.setSelectionRange(prompt.length, prompt.length); } catch { /* not every input type takes a selection */ }
  return true;
}

export function askBubalyOnHome(prompt: string): void {
  const text = prompt.trim();
  if (!text) return;
  window.dispatchEvent(new Event(BUBALY_HOME_CLOSE_SHEETS_EVENT));
  // After the sheet's close has restored focus to its trigger, not before.
  window.setTimeout(() => {
    const event = new CustomEvent<BubalyAskDetail>(BUBALY_ASK_EVENT, { detail: { prompt: text, source: 'home' }, cancelable: true });
    const taken = !window.dispatchEvent(event);
    if (!taken) prefillHomeComposer(text);
  }, 60);
}
