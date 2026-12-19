import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase } from './helpers/in-memory-supabase';

/**
 * ONLY A PARENT MAKES A HELPER PASS, AND THE SERVER DECIDES WHAT IT SHOWS.
 *
 * The create form is a suggestion. createHelperPassAction refuses anyone who
 * is not a parent or adult of the family before it touches the database, keeps
 * only the family's own active children whatever ids the form sent, and builds
 * the card's sections through resolveSections, so a babysitter always gets the
 * emergency numbers and the children's allergies, a house sitter never gets a
 * child's medicines, and a section the template does not offer is dropped.
 */

const mocks = vi.hoisted(() => ({
  requireUserContext: vi.fn(),
  createServer: vi.fn(),
  createServiceClient: vi.fn(),
  revalidatePath: vi.fn(),
  logAudit: vi.fn(),
}));
vi.mock('@/lib/supabase/auth', () => ({ requireUserContext: mocks.requireUserContext }));
vi.mock('@/lib/supabase/server', () => ({ createServer: mocks.createServer, createServiceClient: mocks.createServiceClient }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/server/audit', () => ({ logAudit: mocks.logAudit }));

import { createHelperPassAction } from '@/app/(app)/dashboard/helpers/actions';
import { resolveSections } from '@/lib/helpers/templates';
import { hashPassToken } from '@/lib/helpers/token';

const FAMILY = '11111111-1111-4111-8111-111111111111';
const OTHER_FAMILY = '99999999-9999-4999-8999-999999999999';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EMMA = '33333333-3333-4333-8333-333333333333';
const LEO = '44444444-4444-4444-8444-444444444444';
const MOM = '55555555-5555-4555-8555-555555555555';
const STRANGER = '66666666-6666-4666-8666-666666666666';
const FORMER = '77777777-7777-4777-8777-777777777777';

let db: ReturnType<typeof createInMemorySupabase>;
let service: ReturnType<typeof createInMemorySupabase>;

function as(role: string) {
  mocks.requireUserContext.mockResolvedValue({ user: { id: USER }, active: { familyId: FAMILY, role } });
}

beforeEach(() => {
  vi.clearAllMocks();
  db = createInMemorySupabase({ userId: USER });
  service = createInMemorySupabase();
  db.seed('family_members', [
    { id: EMMA, family_id: FAMILY, role: 'child', is_active: true },
    { id: LEO, family_id: FAMILY, role: 'teen', is_active: true },
    { id: MOM, family_id: FAMILY, role: 'parent', is_active: true },
    { id: FORMER, family_id: FAMILY, role: 'child', is_active: false },
    { id: STRANGER, family_id: OTHER_FAMILY, role: 'child', is_active: true },
  ]);
  mocks.createServer.mockResolvedValue(db);
  mocks.createServiceClient.mockReturnValue(service);
});

describe('only a parent makes a helper pass', () => {
  for (const role of ['teen', 'child', 'guest', 'grandparent']) {
    it(`refuses a ${role} before touching the database`, async () => {
      as(role);
      const result = await createHelperPassAction({ template: 'babysitter', helperName: 'Maya', minutes: 120 });
      expect(result).toEqual({ ok: false, error: 'helpers.onlyParentsCanManage' });
      expect(mocks.createServer).not.toHaveBeenCalled();
      expect(db.table('helper_passes')).toHaveLength(0);
    });
  }

  it('a parent makes one; only the hash is stored and the link comes back once', async () => {
    as('parent');
    const result = await createHelperPassAction({ template: 'babysitter', helperName: 'Maya', memberIds: [EMMA], minutes: 120 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const token = /^\/h\/([A-Za-z0-9_-]{43})$/.exec(result.path)?.[1];
    expect(token).toBeTruthy();
    const [row] = db.table('helper_passes');
    expect(row.family_id).toBe(FAMILY);
    expect(row.token_hash).toBe(hashPassToken(token!));
    expect(JSON.stringify(row)).not.toContain(token!);
    expect(service.table('helper_pass_events').map((e) => e.kind)).toEqual(['created']);
  });

  it('keeps only the family\'s own active children, whatever the form sent', async () => {
    as('adult');
    const result = await createHelperPassAction({
      template: 'babysitter', helperName: 'Maya', minutes: 120,
      memberIds: [EMMA, LEO, MOM, FORMER, STRANGER],
    });
    expect(result.ok).toBe(true);
    expect([...(db.table('helper_passes')[0].covered_member_ids as string[])].sort()).toEqual([EMMA, LEO].sort());
  });

  it('builds the sections through resolveSections, not from the form', async () => {
    as('parent');
    const asked = ['wifi', 'pets', 'not_a_section', 'money'];
    await createHelperPassAction({ template: 'babysitter', helperName: 'Maya', memberIds: [EMMA], sections: asked, minutes: 120 });
    const sections = db.table('helper_passes')[0].sections;
    expect(sections).toEqual(resolveSections('babysitter', asked, 1));
    // Looking after a child always brings who they are and what they must not eat, and every pass reaches help.
    expect(sections).toEqual(expect.arrayContaining(['children', 'allergies', 'emergency', 'wifi', 'pets']));
    expect(sections).not.toContain('not_a_section');
  });

  it('gives a house sitter no child\'s details even when the form asks for them', async () => {
    as('parent');
    const asked = ['children', 'medications', 'allergies', 'pets', 'house_notes'];
    await createHelperPassAction({ template: 'house_sitter', helperName: 'Sam', memberIds: [EMMA], sections: asked, minutes: 600 });
    const row = db.table('helper_passes')[0];
    expect(row.covered_member_ids).toEqual([]);
    expect(row.sections).toEqual(resolveSections('house_sitter', asked, 0));
    for (const s of ['children', 'medications', 'allergies']) expect(row.sections).not.toContain(s);
  });

  it('clamps the length to the kind of helper\'s ceiling', async () => {
    as('parent');
    await createHelperPassAction({ template: 'tutor', helperName: 'Ana', minutes: 60 * 24 * 10 });
    const row = db.table('helper_passes')[0];
    const minutes = (Date.parse(row.ends_at as string) - Date.parse(row.starts_at as string)) / 60_000;
    expect(minutes).toBe(240);
  });

  it('refuses a malformed form without writing', async () => {
    as('parent');
    const result = await createHelperPassAction({ template: 'babysitter', helperName: '   ', minutes: 120 });
    expect(result).toEqual({ ok: false, error: 'helpers.checkTheForm' });
    expect(db.table('helper_passes')).toHaveLength(0);
  });
});
