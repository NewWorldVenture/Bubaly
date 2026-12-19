import 'server-only';

// The seam behind the two voice routes (app/api/ai/voice/speak and
// app/api/ai/voice/transcribe). The routes keep their own checks, their
// allowance metering (F19: one spoken exchange counts once), their request
// recording and their transcript cleaning; only the model that turns text into
// speech, or speech into text, sits behind this file.
//
// Bubaly_Bot has no speech model (bubaly.com uses no OpenAI since 2026-12-18,
// and Bubaly_Bot's model handles text only), so voice is off: both factories
// return null and each route answers an honest 503 `not_configured`. The web
// client then speaks with the browser's own voice (lib/hooks/use-voice.ts).
// When Bubaly_Bot gains a speech model, these return it and the routes work
// again unchanged.

/**
 * Text to speech. On success `speak` answers an OK Response whose body is
 * audio/mpeg; on failure, a non-OK Response (its status and body are the
 * provider's answer, which the route logs and turns into a 502).
 */
export type SpeechEngine = {
  model: string;
  speak(input: { text: string; voice: string; signal?: AbortSignal }): Promise<Response>;
};

/**
 * Speech to text. On success `transcribe` answers an OK JSON Response of
 * `{ text }`; on failure, a non-OK Response, as the route handles it.
 */
export type Transcriber = {
  model: string;
  transcribe(input: { file: Blob; filename: string; signal?: AbortSignal }): Promise<Response>;
};

/** The speech engine, or null while Bubaly_Bot has none (voice is off). */
export function speechEngine(): SpeechEngine | null {
  return null;
}

/** The transcriber, or null while Bubaly_Bot has none (voice is off). */
export function transcriber(): Transcriber | null {
  return null;
}
