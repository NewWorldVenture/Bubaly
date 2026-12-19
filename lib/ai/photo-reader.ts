import 'server-only';

// lib/ai/photo-reader.ts — the one place a feature asks a model to READ a photo
// or a PDF (the flyer scan, Fridge Chef).
//
// Every AI call bubaly.com makes goes to Bubaly_Bot (lib/ai/bubaly-bot-chat.ts)
// and its engine reads text only, so the features that need to see a picture
// sit behind this seam. The routes keep their whole flow — access checks,
// allowance metering, request recording, answer parsing, allergy flags — and
// only the model call itself is asked of the reader.

/**
 * What a reader made of one photo or PDF.
 *
 * - `ok: true`: `text` is the model's answer as it wrote it (an empty string
 *   when it wrote nothing), and `model` is the model that answered, recorded
 *   against the request.
 * - `ok: false`: the model was asked and its answer cannot be used. `status`
 *   is the provider's HTTP status (a 200 whose body could not be read is
 *   reported with that 200), `detail` a bounded description for the server log
 *   (never shown to families), and `model` the model that was asked.
 *
 * A reader that could not reach a model at all (a network failure, its own
 * deadline) throws, like a failed fetch did.
 */
export type PhotoReadResult =
  | { ok: true; text: string; model: string }
  | { ok: false; status: number; detail: string; model: string };

/**
 * Asks a model to read one photo or PDF. `data` is the file as base64;
 * `mediaType` is an image type (image/jpeg, image/png, image/webp, image/gif)
 * or application/pdf. The reader owns its own deadline (the routes allowed a
 * model 60 seconds); `signal` lets a caller stop it sooner.
 */
export type PhotoReader = (input: {
  prompt: string;
  mediaType: string;
  data: string;
  maxTokens: number;
  signal?: AbortSignal;
}) => Promise<PhotoReadResult>;

/**
 * The photo reader, or null when there is none.
 *
 * Bubaly_Bot's engine reads text only (no OpenAI since 2026-12-18), so there is
 * no photo reader yet and the flyer scan and Fridge Chef answer 503 with a
 * message that says the feature is off. When Bubaly_Bot can read images, this
 * returns one and both features work again unchanged.
 */
export function photoReader(): PhotoReader | null {
  return null;
}
