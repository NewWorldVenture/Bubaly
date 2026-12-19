import 'server-only';
import { createHash, createPrivateKey, randomUUID, sign } from 'node:crypto';
import type { BotTarget, SaveRequest } from '@/lib/bots/personalization';
import { validTarget } from '@/lib/bots/personalization';
import type { KidBotMemberContext } from '@/lib/helpers/kid-bot';

export type PersonalAuthority = Readonly<{ accountId: string; email: string; scopeKey: string }>;
export type PersonalRuntimeConfig = Readonly<{ origin: string; keyId: string; privateKey: string }>;

export function personalRuntimeConfig(): PersonalRuntimeConfig | null {
  const origin = process.env.BOT_RUNTIME_ORIGIN;
  const keyId = process.env.BOT_RUNTIME_KEY_ID;
  const privateKey = process.env.BOT_RUNTIME_PRIVATE_KEY;
  if (!origin && !keyId && !privateKey) return null;
  if (!origin || !keyId || !privateKey) throw new Error('Incomplete bot runtime configuration');
  return { origin, keyId, privateKey };
}

/** Server-only peer. A browser cannot choose the destination or account. */
export function createPersonalRuntimeClient(config: PersonalRuntimeConfig, send: typeof fetch = fetch) {
  const origin = new URL(config.origin);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
      (origin.protocol !== 'https:' && !(origin.protocol === 'http:' &&
        (origin.hostname === 'localhost' || origin.hostname === '127.0.0.1' || origin.hostname === '[::1]' ||
         process.env.NODE_ENV !== 'production')))) throw new Error('Invalid bot runtime origin');
  const key = createPrivateKey(config.privateKey);
  if (key.asymmetricKeyType !== 'ed25519' || !/^[\w-]{1,64}$/.test(config.keyId)) throw new Error('Invalid bot runtime signer');

  async function request<T>(action: 'ensure' | 'read' | 'save' | 'identity' | 'receipt' | 'chat' | 'reply' | 'history', authority: PersonalAuthority, payload: unknown = null): Promise<T> {
    const path = '/api/bubaly/personal/' + action;
    const body = JSON.stringify({ ...authority, payload });
    const now = Math.floor(Date.now() / 1000);
    const claims = { version: 1, iss: 'bubaly-app', aud: 'bubaly-bot', path,
      iat: now, exp: now + 60, jti: randomUUID(), bodyHash: createHash('sha256').update(body).digest('hex') };
    const encoded = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const assertion = config.keyId + '.' + encoded + '.' + sign(null, Buffer.from(encoded), key).toString('base64url');
    const response = await send(new URL(path, origin), { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bubaly-assertion': assertion }, body,
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Bot runtime request failed (${response.status})`);
    return await response.json() as T;
  }
  async function target(action: 'ensure' | 'read', authority: PersonalAuthority) {
    const result = await request<BotTarget>(action, authority);
    if (!validTarget(result) || result.scopeKey !== authority.scopeKey) throw new Error('Bot runtime readback mismatch');
    return result;
  }
  return {
    ensure: (authority: PersonalAuthority) => target('ensure', authority),
    read: (authority: PersonalAuthority) => target('read', authority),
    save: (authority: PersonalAuthority, value: SaveRequest) => request<unknown>('save', authority, value),
    identity: (authority: PersonalAuthority) => request<{ runtimeActorId: string; runtimeSpaceId: string; runtimeBotId: string; agentId: string }>('identity', authority),
    receipt: (authority: PersonalAuthority, value: unknown) => request<{ kind: string; operationKey: string; runtimeTaskId: string; receiptHash: string }>('receipt', authority, value),
    /**
     * The member's message to their own bot. The bot server picks the bound bot.
     * `member` is sent only for a child or teen (lib/helpers/kid-bot-runtime.ts):
     * who is looking after them, never a code word. A bot server older than
     * Bubaly_Bot's kid-bot rules refuses it; the chat route then sends again
     * without it.
     */
    chat: (authority: PersonalAuthority, value: { text: string; clientNonce: string; member?: KidBotMemberContext }) => request<unknown>('chat', authority, value),
    /** More of the bot's reply to an earlier message. */
    reply: (authority: PersonalAuthority, value: { taskId: string }) => request<unknown>('reply', authority, value),
    /** Recent lines between the member and their own bot. */
    history: (authority: PersonalAuthority) => request<unknown>('history', authority),
  };
}
