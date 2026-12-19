// lib/snap/reading.ts — turn the vision model's answer into a kind and words.
//
// The model is asked for "KIND: <one of SNAP_KINDS>" on its first line and the
// transcribed text after it. Models wrap that in code fences, bold the label
// or invent a kind, so this is forgiving about the shape and strict about the
// value: a kind that is not on the list is no kind, and the rules in
// lib/snap/plan.ts decide from the words alone. Pure, so it is tested directly.
import { SNAP_KINDS } from '@/lib/snap/catalog';

/** Split "KIND: receipt\n...words..." into a hint and the words. */
export function parseSnapReading(raw: string): { hint: string | null; text: string } {
  const body = raw.replace(/^```[a-z]*\n?|```\s*$/gi, '').trim();
  const m = body.match(/^\s*\**KIND\**\s*:\s*\**\s*([a-z_]+)/i);
  if (!m) return { hint: null, text: body };
  const hint = m[1].toLowerCase();
  const text = body.slice(m.index! + m[0].length).replace(/^[*\s]*\n/, '').trim();
  return { hint: (SNAP_KINDS as readonly string[]).includes(hint) ? hint : null, text };
}
