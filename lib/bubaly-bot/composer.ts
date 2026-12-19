// What a key press in the Bubaly composer does. Pure, so the rule is tested
// without a DOM and every Bubaly surface shares it.
//
// With a keyboard, Enter sends and Shift+Enter starts a new line, the way every
// chat app on a computer works. Two exceptions:
//   • the Enter that only confirms an input-method candidate (Japanese, Chinese,
//     Korean…) never sends: shouldSendOnEnter() knows the IME signals;
//   • on a touch screen the return key adds a line and the Send button sends
//     (docs/MOBILE_RULES.md "Forms"), because a phone keyboard has no Shift+Enter
//     and a message would otherwise go out the moment someone wanted a new line.
import { shouldSendOnEnter } from '@/lib/messages/thread-state';

export type ComposerKey = { key: string; shiftKey: boolean; isComposing: boolean; keyCode?: number };

export function composerSendsOnKey(event: ComposerKey, { touch }: { touch: boolean }): boolean {
  return !touch && shouldSendOnEnter(event);
}

/** The return key's label on a virtual keyboard, matching what Enter does. */
export function composerEnterKeyHint(touch: boolean): 'send' | 'enter' {
  return touch ? 'enter' : 'send';
}
