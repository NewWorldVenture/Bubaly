/**
 * A member's own picture for their bot, through the real server actions
 * (app/(app)/family/bot-actions.ts, uploadMemberBotImageAction) against the
 * in-memory database and a stand-in for the private storage bucket:
 *   - a member, or a parent for a child, stores a picture under that family
 *     and member, and gets back a signed link, never a public one;
 *   - a picture that still carries photo data, or comes from someone who may
 *     not change that bot's look, stores nothing;
 *   - replacing, removing a picture, or the member leaving, deletes it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';

const FAMILY = '0f0f0f0f-0000-4000-8000-00000000000f';
const PARENT = '0f0f0f0f-0000-4000-8000-0000000000a1';
const ADULT = '0f0f0f0f-0000-4000-8000-0000000000a2';
const CHILD = '0f0f0f0f-0000-4000-8000-0000000000a3';

const state = vi.hoisted(() => ({
  db: null as unknown,
  viewer: { userId: '11111111-1111-4111-8111-111111111111', memberId: '', role: 'parent' },
}));

vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({
    user: { id: state.viewer.userId },
    memberships: [],
    active: { familyId: '0f0f0f0f-0000-4000-8000-00000000000f', role: state.viewer.role, member: { id: state.viewer.memberId } },
  }),
}));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => state.db, createServiceClient: () => state.db }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/server/audit', () => ({ logAudit: async () => {} }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { uploadMemberBotImageAction, saveMemberBotAction, getMemberBotAction } = await import('@/app/(app)/family/bot-actions');
const { removeFamilyMemberAction } = await import('@/app/(app)/family/member-actions');

// ── a WebP the browser would send, and one that kept its camera data ──
const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const chunk = (id: string, body: number[]) => [...Buffer.from(id), ...le32(body.length), ...body, ...(body.length % 2 ? [0] : [])];
const webp = (...extra: number[][]) => {
  const inner = [...Buffer.from('WEBP'), ...chunk('VP8L', [0x2f, ...le32(511 | (511 << 14)), 0, 0, 0]), ...extra.flat()];
  return new Uint8Array([...Buffer.from('RIFF'), ...le32(inner.length), ...inner]);
};
const form = (memberId: string, bytes: Uint8Array) => {
  const f = new FormData();
  f.set('memberId', memberId);
  f.set('file', new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: 'image/webp' }), 'bot.webp');
  return f;
};

let db: InMemorySupabase;
let stored: Map<string, { bucket: string; contentType?: string }>;
const as = (memberId: string, role: string) => { state.viewer = { ...state.viewer, memberId, role }; };
const botOf = (memberId: string) => db.table('family_os_member_bots').find((b) => b.member_id === memberId);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = createInMemorySupabase({ userId: state.viewer.userId });
  stored = new Map();
  const bucket = (name: string) => ({
    upload: async (path: string, _body: unknown, opts?: { contentType?: string }) => {
      if (stored.has(path)) return { data: null, error: { message: 'exists' } };
      stored.set(path, { bucket: name, contentType: opts?.contentType });
      return { data: { path }, error: null };
    },
    remove: async (paths: string[]) => { for (const p of paths) stored.delete(p); return { data: [], error: null }; },
    createSignedUrl: async (path: string, seconds: number) =>
      ({ data: { signedUrl: `https://storage.test/sign/${name}/${path}?expires=${seconds}` }, error: null }),
    getPublicUrl: () => { throw new Error('bot pictures are never public'); },
  });
  Object.assign(db, { storage: { from: bucket } });
  Object.assign(db.auth, {
    getUser: async () => ({ data: { user: { id: state.viewer.userId } }, error: null }),
    admin: {
      getUserById: async (id: string) => ({ data: { user: { id, email: null, app_metadata: {}, user_metadata: {} } }, error: null }),
      updateUserById: async () => ({ data: { user: null }, error: null }),
    },
  });
  state.db = db;
  db.seed('family_members', [
    { id: PARENT, family_id: FAMILY, user_id: state.viewer.userId, role: 'parent', is_active: true, display_name: 'Sam' },
    { id: ADULT, family_id: FAMILY, user_id: '33333333-3333-4333-8333-333333333333', role: 'adult', is_active: true, display_name: 'Pat' },
    { id: CHILD, family_id: FAMILY, user_id: null, role: 'child', is_active: true, display_name: 'Leo' },
  ]);
  db.seed('family_os_member_bots', [PARENT, ADULT, CHILD].map((member, i) => ({
    id: `0f0f0f0f-0000-4000-8000-0000000000b${i}`, family_id: FAMILY, member_id: member, display_name: 'Bubaly',
    avatar: '🤖', shape: 'bot', color: 'violet', image_path: null, tone: 'warm', focus_areas: [],
    permission_level: 'observe', permission_ceiling: null, member_can_edit: true, paused: false, share_free_busy: false,
    personalized_at: null, member_setup_at: null, retired_at: null, updated_at: '2026-12-18T15:00:00.000Z',
  })));
  as(ADULT, 'adult');
});
afterEach(() => vi.restoreAllMocks());

describe('bringing a picture', () => {
  it('a member stores their own, filed under their family and themselves, and sees it through a signed link', async () => {
    const res = await uploadMemberBotImageAction(form(ADULT, webp()));
    expect(res.ok).toBe(true);
    const path = String(botOf(ADULT)?.image_path);
    expect(path.startsWith(`${FAMILY}/${ADULT}/`) && path.endsWith('.webp')).toBe(true);
    expect(stored.get(path)).toEqual({ bucket: 'member-bot-avatars', contentType: 'image/webp' });
    expect(res.ok && res.view.imageUrl).toContain('/sign/member-bot-avatars/');
  });

  it('a parent stores one for a child', async () => {
    as(PARENT, 'parent');
    expect((await uploadMemberBotImageAction(form(CHILD, webp()))).ok).toBe(true);
    expect(botOf(CHILD)?.image_path).toMatch(new RegExp(`^${FAMILY}/${CHILD}/`));
  });

  it('a picture that kept its camera or location data stores nothing', async () => {
    const res = await uploadMemberBotImageAction(form(ADULT, webp(chunk('EXIF', [1, 2, 3, 4]))));
    expect(res).toMatchObject({ ok: false, reason: 'has_metadata' });
    expect(stored.size).toBe(0);
    expect(botOf(ADULT)?.image_path).toBeNull();
  });

  it('a JPEG straight from the camera stores nothing', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...new Array(60).fill(1)]);
    expect(await uploadMemberBotImageAction(form(ADULT, jpeg))).toMatchObject({ ok: false, reason: 'not_webp' });
    expect(stored.size).toBe(0);
  });

  it('nobody changes the look of a bot that is not theirs to change', async () => {
    // Another adult's bot, and a parent on another adult's bot.
    as(CHILD, 'child');
    expect((await uploadMemberBotImageAction(form(ADULT, webp()))).ok).toBe(false);
    as(PARENT, 'parent');
    expect(await uploadMemberBotImageAction(form(ADULT, webp()))).toMatchObject({ ok: false, reason: 'not_allowed' });
    expect(stored.size).toBe(0);
  });
});

describe('a picture goes when it is replaced, removed or its member leaves', () => {
  it('replacing deletes the old one', async () => {
    await uploadMemberBotImageAction(form(ADULT, webp()));
    const first = String(botOf(ADULT)?.image_path);
    await uploadMemberBotImageAction(form(ADULT, webp()));
    expect(stored.has(first)).toBe(false);
    expect(stored.size).toBe(1);
  });

  it('Remove deletes it and the drawn character shows again', async () => {
    await uploadMemberBotImageAction(form(ADULT, webp()));
    const res = await saveMemberBotAction({ memberId: ADULT, changes: { removeImage: true } });
    expect(res.ok && res.view.imageUrl).toBeNull();
    expect(botOf(ADULT)?.image_path).toBeNull();
    expect(stored.size).toBe(0);
  });

  it('a member leaving takes their picture with them', async () => {
    as(PARENT, 'parent');
    await uploadMemberBotImageAction(form(CHILD, webp()));
    expect(stored.size).toBe(1);
    const removed = await removeFamilyMemberAction({ memberId: CHILD });
    expect(removed).toMatchObject({ ok: true, botRetired: true });
    expect(stored.size).toBe(0);
    expect(botOf(CHILD)?.image_path).toBeNull();
    expect((await getMemberBotAction(CHILD)).ok).toBe(false);
  });
});
