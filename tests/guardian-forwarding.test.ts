// The carrier codes that point a member's phone at their Guardian bot.
//
// The preference "known contacts reach me directly" is, on a phone, call
// forwarding: on forwards only the calls the member doesn't take (busy, no
// answer, unreachable), off forwards every call. A wrong code here forwards
// someone's calls to the wrong place, or not at all, so every code is pinned
// against the published carrier table (support.800.com, December 2026).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  CARRIERS, CARRIER_LABEL_KEYS, CONDITION_LABEL_KEYS, DEVICE_LABEL_KEYS, DEVICE_NOTE_KEYS,
  forwardingModeFor, forwardingSteps, isCarrier, telHref, usTenDigits,
} from '@/lib/guardian/forwarding';

const BOT = '+12025550142';
const TEN = '2025550142';

describe('forwarding codes, carrier by carrier', () => {
  it.each(['att', 'tmobile'] as const)('%s forwards unanswered calls with three codes, one per condition', (carrier) => {
    const steps = forwardingSteps(carrier, BOT, 'when_unanswered');
    expect(steps).toEqual({
      supported: true, carrier, mode: 'when_unanswered',
      dial: [
        { condition: 'busy', code: `**67*${TEN}#` },
        { condition: 'no_answer', code: `**61*${TEN}#` },
        { condition: 'unreachable', code: `**62*${TEN}#` },
      ],
      cancel: [
        { cancels: ['busy'], code: '##67#' },
        { cancels: ['no_answer'], code: '##61#' },
        { cancels: ['unreachable'], code: '##62#' },
      ],
      uncovered: [],
    });
  });

  it.each(['att', 'tmobile'] as const)('%s forwards every call with **21*', (carrier) => {
    expect(forwardingSteps(carrier, BOT, 'all_calls')).toEqual({
      supported: true, carrier, mode: 'all_calls',
      dial: [{ condition: 'all', code: `**21*${TEN}#` }],
      cancel: [{ cancels: ['all'], code: '##21#' }],
      uncovered: [],
    });
  });

  it('Verizon forwards busy and unanswered calls, and has no code for an unreachable phone', () => {
    expect(forwardingSteps('verizon', BOT, 'when_unanswered')).toEqual({
      supported: true, carrier: 'verizon', mode: 'when_unanswered',
      dial: [
        { condition: 'busy', code: `*90${TEN}` },
        { condition: 'no_answer', code: `*92${TEN}` },
      ],
      cancel: [{ cancels: ['all', 'busy', 'no_answer', 'unreachable'], code: '*73' }],
      uncovered: ['unreachable'],
    });
  });

  it('Verizon forwards every call with *72 and undoes any kind with *73', () => {
    expect(forwardingSteps('verizon', BOT, 'all_calls')).toEqual({
      supported: true, carrier: 'verizon', mode: 'all_calls',
      dial: [{ condition: 'all', code: `*72${TEN}` }],
      cancel: [{ cancels: ['all', 'busy', 'no_answer', 'unreachable'], code: '*73' }],
      uncovered: [],
    });
  });

  it('Boost Mobile forwards every call, and says it cannot forward only the unanswered ones', () => {
    expect(forwardingSteps('boost', BOT, 'all_calls')).toEqual({
      supported: true, carrier: 'boost', mode: 'all_calls',
      dial: [{ condition: 'all', code: `*72${TEN}` }],
      cancel: [{ cancels: ['all', 'busy', 'no_answer', 'unreachable'], code: '*73' }],
      uncovered: [],
    });
    const unanswered = forwardingSteps('boost', BOT, 'when_unanswered');
    expect(unanswered).toMatchObject({ supported: false, reason: 'conditional_not_supported', carrier: 'boost' });
    // Still tells the member how to undo forwarding they set some other way.
    expect(unanswered?.cancel).toEqual([{ cancels: ['all', 'busy', 'no_answer', 'unreachable'], code: '*73' }]);
    expect(unanswered).not.toHaveProperty('dial');
  });

  it('a returned step cannot alter the shared table', () => {
    const first = forwardingSteps('verizon', BOT, 'all_calls');
    if (!first) throw new Error('expected steps');
    (first.cancel[0].cancels as string[]).length = 0;
    first.cancel[0].code = 'tampered';
    expect(forwardingSteps('verizon', BOT, 'all_calls')?.cancel).toEqual([
      { cancels: ['all', 'busy', 'no_answer', 'unreachable'], code: '*73' },
    ]);
  });

  it('the preference picks the mode: on forwards unanswered calls, off forwards all', () => {
    expect(forwardingModeFor(true)).toBe('when_unanswered');
    expect(forwardingModeFor(false)).toBe('all_calls');
  });
});

describe('the bot number', () => {
  it.each([
    ['+12025550142', TEN],
    ['12025550142', TEN],
    ['2025550142', TEN],
    ['(202) 555-0142', TEN],
    [' +1 202 555 0142 ', TEN],
  ])('%s becomes the 10 digits a carrier expects', (input, expected) => {
    expect(usTenDigits(input)).toBe(expected);
    expect(forwardingSteps('att', input, 'all_calls')).toMatchObject({ dial: [{ code: `**21*${expected}#` }] });
  });

  it.each([
    ['a UK number', '+442071838750'],
    ['a +1 number with too many digits', '+120255501420'],
    ['nine digits', '202555014'],
    ['an area code starting with 1', '+11025550142'],
    ['an exchange starting with 0', '+12020550142'],
    ['letters', '+1202555CALL'],
    ['an extension', '+12025550142x9'],
    ['an empty string', ''],
    ['null', null],
    ['undefined', undefined],
  ])('refuses %s: no codes rather than codes that forward somewhere unintended', (_label, input) => {
    expect(usTenDigits(input)).toBeNull();
    for (const carrier of CARRIERS) {
      expect(forwardingSteps(carrier, input, 'when_unanswered')).toBeNull();
      expect(forwardingSteps(carrier, input, 'all_calls')).toBeNull();
    }
  });
});

describe('tap to dial', () => {
  it('keeps * and encodes # so the phone dials the whole code', () => {
    expect(telHref('**21*2025550142#')).toBe('tel:**21*2025550142%23');
    expect(telHref('##21#')).toBe('tel:%23%2321%23');
    expect(telHref('*72' + TEN)).toBe(`tel:*72${TEN}`);
    expect(telHref('*73')).toBe('tel:*73');
  });

  it('every code the table produces round-trips through its link', () => {
    for (const carrier of CARRIERS) {
      for (const mode of ['when_unanswered', 'all_calls'] as const) {
        const steps = forwardingSteps(carrier, BOT, mode);
        const codes = [...(steps && steps.supported ? steps.dial.map((d) => d.code) : []), ...(steps?.cancel.map((c) => c.code) ?? [])];
        for (const code of codes) {
          const href = telHref(code);
          expect(href).not.toContain('#');
          expect(decodeURIComponent(href.slice('tel:'.length))).toBe(code);
        }
      }
    }
  });
});

describe('carrier and device copy', () => {
  const messages = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;

  it('knows exactly the four carriers', () => {
    expect([...CARRIERS]).toEqual(['att', 'tmobile', 'verizon', 'boost']);
    expect(isCarrier('verizon')).toBe(true);
    expect(isCarrier('sprint')).toBe(false);
    expect(isCarrier(undefined)).toBe(false);
  });

  it('every label and note key is in the catalogue', () => {
    const keys = [
      ...Object.values(CARRIER_LABEL_KEYS),
      ...Object.values(CONDITION_LABEL_KEYS),
      ...Object.values(DEVICE_LABEL_KEYS),
      ...Object.values(DEVICE_NOTE_KEYS).flat(),
    ];
    for (const key of keys) expect(messages[key], key).toBeTruthy();
  });

  it('the iPhone notes name Live Voicemail and Silence Unknown Callers, and do not promise the second', () => {
    const [live, silence] = DEVICE_NOTE_KEYS.iphone.map((k) => messages[k]);
    expect(live).toContain('Live Voicemail');
    expect(silence).toContain('Silence Unknown Callers');
    expect(silence.toLowerCase()).toContain('test');
  });
});
