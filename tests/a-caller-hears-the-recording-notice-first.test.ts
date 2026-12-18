import { describe, expect, it } from 'vitest';
import { buildInitialGreeting, buildVoicemailPrompt } from '@/lib/guardian/ai-screen';
import { RECORDING_NOTICE, withRecordingNotice } from '@/lib/guardian/recording-notice';

describe('a caller hears the recording notice before anything is kept', () => {
  it('opens the screening greeting', () => {
    expect(buildInitialGreeting(null, 'Sam', 'Test').startsWith(RECORDING_NOTICE)).toBe(true);
  });

  it('opens the voicemail prompt', () => {
    expect(buildVoicemailPrompt(null, 'Sam').startsWith(RECORDING_NOTICE)).toBe(true);
  });

  it("can't be dropped by a family's own greeting", () => {
    const profile = { ai_greeting_template: 'Hi, Sam’s line.', voicemail_greeting: 'Leave a message.' } as never;
    expect(buildInitialGreeting(profile, 'Sam', 'Test')).toBe(`${RECORDING_NOTICE} Hi, Sam’s line.`);
    expect(buildVoicemailPrompt(profile, 'Sam')).toBe(`${RECORDING_NOTICE} Leave a message.`);
  });

  it('is said once when the greeting already gives it', () => {
    expect(withRecordingNotice('This call may be recorded. Hello.')).toBe('This call may be recorded. Hello.');
  });
});
