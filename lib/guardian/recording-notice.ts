/**
 * Spoken to every caller before anything they say is kept. The screening
 * conversation is transcribed and a voicemail is recorded, and some US states
 * require every party to be told first. A family's own greeting can't drop
 * it: the notice is added in front of a custom greeting too.
 */
export const RECORDING_NOTICE = 'This call may be recorded and transcribed.';

/** Puts the recording notice in front of `text`, once. */
export function withRecordingNotice(text: string): string {
  const trimmed = text.trim();
  if (trimmed.toLowerCase().includes('may be recorded')) return trimmed;
  return `${RECORDING_NOTICE} ${trimmed}`;
}
