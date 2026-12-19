// lib/guardian/forwarding.ts — the carrier codes that point a member's own phone
// at their Guardian bot.
//
// On a phone, the "known contacts reach me directly" preference IS call
// forwarding to the member's bot number:
//
//   on  (`when_unanswered`)  forward when busy, unanswered or unreachable. The
//       phone rings first, so the people the member knows reach them; whoever
//       they don't pick up for goes to the bot.
//   off (`all_calls`)        forward every call. The bot answers everything,
//       like a personal assistant.
//
// Pure data and functions, client-safe (no Twilio, no Node), so the settings
// card and the tests read the same table. Copy that renders lives in the
// catalogue under `guardianScreening.*`; this file only names the keys.
//
// The codes are from a published carrier forwarding-code table
// (support.800.com), checked December 2026:
//
//   AT&T and T-Mobile (and Cricket, Consumer Cellular, Mint, Metro, Ultra):
//     all **21*N#   busy **67*N#   no answer **61*N#   unreachable **62*N#
//     cancel ##21#, ##67#, ##61#, ##62#. No one code covers all three conditions.
//   Verizon:
//     all *72N   busy *90N   no answer *92N   (no unreachable code)
//     cancel *73, which cancels every kind.
//   Boost Mobile:
//     all *72N, cancel *73. No conditional forwarding.
//
// Carriers expect a 10-digit US number, so the bot's E.164 number loses its +1.
// A number that is not a US number gets no codes at all (null), rather than a
// code that forwards the member's calls somewhere unintended.

export type Carrier = 'att' | 'tmobile' | 'verizon' | 'boost';
export const CARRIERS: readonly Carrier[] = ['att', 'tmobile', 'verizon', 'boost'];

export function isCarrier(value: unknown): value is Carrier {
  return typeof value === 'string' && (CARRIERS as readonly string[]).includes(value);
}

/** `when_unanswered` is the preference on; `all_calls` is the preference off. */
export type ForwardingMode = 'when_unanswered' | 'all_calls';

export function forwardingModeFor(knownContactsReachDirectly: boolean): ForwardingMode {
  return knownContactsReachDirectly ? 'when_unanswered' : 'all_calls';
}

/** When a forwarding code applies. */
export type ForwardingCondition = 'all' | 'busy' | 'no_answer' | 'unreachable';

export type DialCode = { condition: ForwardingCondition; code: string };
/** A cancel code, and every condition it turns off. */
export type CancelCode = { cancels: readonly ForwardingCondition[]; code: string };

export type ForwardingSteps =
  | {
      supported: true;
      carrier: Carrier;
      mode: ForwardingMode;
      /** Dial these in order. */
      dial: DialCode[];
      /** Dial these to undo what `dial` set. */
      cancel: CancelCode[];
      /** Conditions this mode would cover that the carrier has no code for. */
      uncovered: ForwardingCondition[];
    }
  | {
      supported: false;
      carrier: Carrier;
      mode: ForwardingMode;
      reason: 'conditional_not_supported';
      /** Still the way to undo any forwarding the carrier does support. */
      cancel: CancelCode[];
    };

type CarrierCodes = {
  set: Partial<Record<ForwardingCondition, (n: string) => string>>;
  cancel: CancelCode[];
};

const gsm: CarrierCodes = {
  set: {
    all: (n) => `**21*${n}#`,
    busy: (n) => `**67*${n}#`,
    no_answer: (n) => `**61*${n}#`,
    unreachable: (n) => `**62*${n}#`,
  },
  cancel: [
    { cancels: ['all'], code: '##21#' },
    { cancels: ['busy'], code: '##67#' },
    { cancels: ['no_answer'], code: '##61#' },
    { cancels: ['unreachable'], code: '##62#' },
  ],
};

const EVERY_CONDITION: readonly ForwardingCondition[] = ['all', 'busy', 'no_answer', 'unreachable'];

const CODES: Record<Carrier, CarrierCodes> = {
  att: gsm,
  tmobile: gsm,
  verizon: {
    set: {
      all: (n) => `*72${n}`,
      busy: (n) => `*90${n}`,
      no_answer: (n) => `*92${n}`,
    },
    cancel: [{ cancels: EVERY_CONDITION, code: '*73' }],
  },
  boost: {
    set: { all: (n) => `*72${n}` },
    cancel: [{ cancels: EVERY_CONDITION, code: '*73' }],
  },
};

const MODE_CONDITIONS: Record<ForwardingMode, readonly ForwardingCondition[]> = {
  when_unanswered: ['busy', 'no_answer', 'unreachable'],
  all_calls: ['all'],
};

/**
 * The 10-digit US number a carrier code takes, or null. Takes E.164
 * (`+1NXXNXXXXXX`), or a bare 10- or 11-digit US number; area code and exchange
 * must start 2–9, as every real US number does.
 */
export function usTenDigits(phone: string | null | undefined): string | null {
  if (typeof phone !== 'string') return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;
  // Only digits and the usual separators; a letter or an extension is not a number to forward to.
  if (!/^\+?[\d\s().-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  let ten: string;
  if (trimmed.startsWith('+')) {
    if (digits.length !== 11 || !digits.startsWith('1')) return null;
    ten = digits.slice(1);
  } else if (digits.length === 11 && digits.startsWith('1')) {
    ten = digits.slice(1);
  } else if (digits.length === 10) {
    ten = digits;
  } else {
    return null;
  }
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? ten : null;
}

/**
 * What to dial on the member's phone so `carrier` forwards to `botNumber` the
 * way `mode` asks. Null when the bot number is not a US number.
 */
export function forwardingSteps(carrier: Carrier, botNumber: string | null | undefined, mode: ForwardingMode): ForwardingSteps | null {
  const n = usTenDigits(botNumber);
  if (!n) return null;
  const codes = CODES[carrier];
  const wanted = MODE_CONDITIONS[mode];
  const available = wanted.filter((c) => codes.set[c]);

  if (mode === 'when_unanswered' && available.length === 0) {
    return { supported: false, carrier, mode, reason: 'conditional_not_supported', cancel: codes.cancel.map(copyCancel) };
  }

  const dial = available.map((condition) => ({ condition, code: codes.set[condition]!(n) }));
  const cancel = codes.cancel
    .filter((c) => c.cancels.some((cond) => available.includes(cond)))
    .map(copyCancel);
  const uncovered = wanted.filter((c) => !codes.set[c]);
  return { supported: true, carrier, mode, dial, cancel, uncovered };
}

const copyCancel = (c: CancelCode): CancelCode => ({ cancels: [...c.cancels], code: c.code });

/**
 * A `tel:` link that dials a forwarding code. `*` is kept as it is; `#` must be
 * `%23`, or the browser reads everything after it as a fragment and the phone
 * dials a truncated code.
 */
export function telHref(code: string): string {
  return `tel:${encodeURIComponent(code)}`;
}

// ── Catalogue keys ──────────────────────────────────────────────────────────

export const CARRIER_LABEL_KEYS: Record<Carrier, string> = {
  att: 'guardianScreening.carrierAtt',
  tmobile: 'guardianScreening.carrierTmobile',
  verizon: 'guardianScreening.carrierVerizon',
  boost: 'guardianScreening.carrierBoost',
};

export const CONDITION_LABEL_KEYS: Record<ForwardingCondition, string> = {
  all: 'guardianScreening.conditionAll',
  busy: 'guardianScreening.conditionBusy',
  no_answer: 'guardianScreening.conditionNoAnswer',
  unreachable: 'guardianScreening.conditionUnreachable',
};

export type Device = 'iphone' | 'android';
export const DEVICES: readonly Device[] = ['iphone', 'android'];

export const DEVICE_LABEL_KEYS: Record<Device, string> = {
  iphone: 'guardianScreening.deviceIphone',
  android: 'guardianScreening.deviceAndroid',
};

/**
 * What the phone itself does around forwarding. On iPhone, Live Voicemail can
 * answer before the carrier forwards; Silence Unknown Callers sends unknown
 * numbers to voicemail, which conditional forwarding then sends to the bot. That
 * second one is worth trying, not promised: it depends on the carrier, so the
 * copy says to test it. Android: Bubaly cannot answer calls on the phone; the
 * phone app's own spam and call-screen settings still act first, and
 * conditional forwarding does the rest.
 */
export const DEVICE_NOTE_KEYS: Record<Device, readonly string[]> = {
  iphone: ['guardianScreening.iphoneLiveVoicemail', 'guardianScreening.iphoneSilenceUnknown'],
  android: ['guardianScreening.androidNoAnswering', 'guardianScreening.androidSpamSettings'],
};
