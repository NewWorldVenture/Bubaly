/**
 * Who may change what on a member's own bot (lib/member-bots/policy.ts).
 * An adult sets up and runs their own bot; a parent may only pause it. A
 * child's or teen's bot works inside a parent's controls: the parent sets its
 * highest level and can lock it, and a locked child keeps choosing its face.
 */
import { describe, expect, it } from 'vitest';
import { decideBotEdit, editRights, needsOwnSetup, type MemberBotRecord } from '@/lib/member-bots/policy';

const NOW = new Date('2026-12-18T15:00:00Z');
const bot = (over: Partial<MemberBotRecord> = {}): MemberBotRecord => ({
  id: 'b1', familyId: 'f', memberId: 'kid', displayName: "Leo's Bubaly", avatar: '🤖', shape: 'bot', color: 'violet', imagePath: null, tone: 'warm',
  focusAreas: [], permissionLevel: 'observe', parentLimit: null, memberCanEdit: true, paused: false,
  shareFreeBusy: false, personalizedAt: null, memberSetupAt: null, retiredAt: null, updatedAt: '2026-12-18T14:00:00Z',
  ...over,
});
const parent = { memberId: 'mum', role: 'parent' as const };
const otherParent = { memberId: 'dad', role: 'parent' as const };
const adultSelf = { memberId: 'dad', role: 'adult' as const };
const kid = { memberId: 'kid', role: 'child' as const, isActive: true };
const kidActor = { memberId: 'kid', role: 'child' as const };
const teen = { memberId: 'teen', role: 'teen' as const, isActive: true };
const dad = { memberId: 'dad', role: 'parent' as const, isActive: true };

describe('an adult and their own bot', () => {
  it('sets it up themselves and the first finish is stamped', () => {
    const d = decideBotEdit({ memberId: 'dad', role: 'parent' }, dad, bot({ memberId: 'dad' }), {
      displayName: '  Pilot  ', avatar: '🚀', tone: 'direct', focusAreas: ['money', 'calendar', 'money'],
      permissionLevel: 'preauthorized', finishSetup: true,
    }, NOW);
    expect(d).toEqual({ ok: true, patch: {
      display_name: 'Pilot', avatar: '🚀', tone: 'direct', focus_areas: ['money', 'calendar'],
      permission_level: 'preauthorized', personalized_at: NOW.toISOString(), member_setup_at: NOW.toISOString(),
    } });
  });

  it('another parent may pause it but not rename it or change its level', () => {
    expect(decideBotEdit(parent, dad, bot({ memberId: 'dad' }), { paused: true }, NOW)).toEqual({ ok: true, patch: { paused: true } });
    expect(decideBotEdit(parent, dad, bot({ memberId: 'dad' }), { displayName: 'X' }, NOW)).toEqual({ ok: false, reason: 'not_allowed' });
    expect(decideBotEdit(parent, dad, bot({ memberId: 'dad' }), { permissionLevel: 'observe' }, NOW)).toEqual({ ok: false, reason: 'not_allowed' });
  });

  it('a non-parent adult cannot touch someone else\'s bot', () => {
    expect(editRights(adultSelf, kid, bot()).any).toBe(false);
    expect(decideBotEdit(adultSelf, kid, bot(), { avatar: '🦊' }, NOW)).toEqual({ ok: false, reason: 'not_allowed' });
  });
});

describe('a child\'s bot inside parental controls', () => {
  it('a child picks a name, face and kid-safe areas within the child cap', () => {
    const d = decideBotEdit(kidActor, kid, bot(), {
      displayName: 'Sparky', avatar: '🦄', focusAreas: ['homework', 'chores'], permissionLevel: 'recommend', finishSetup: true,
    }, NOW);
    expect(d.ok && d.patch).toMatchObject({ display_name: 'Sparky', permission_level: 'recommend', member_setup_at: NOW.toISOString() });
  });

  it('money and health stay with adults, and the level stops at the child cap', () => {
    expect(decideBotEdit(kidActor, kid, bot(), { focusAreas: ['money'] }, NOW)).toEqual({ ok: false, reason: 'bad_focus' });
    expect(decideBotEdit(parent, kid, bot(), { permissionLevel: 'draft' }, NOW)).toEqual({ ok: false, reason: 'above_ceiling' });
  });

  it('a parent\'s lower limit brings the level down with it', () => {
    const d = decideBotEdit(parent, teen, bot({ memberId: 'teen', permissionLevel: 'draft' }), { parentLimit: 'observe' }, NOW);
    expect(d).toEqual({ ok: true, patch: { permission_ceiling: 'observe', permission_level: 'observe' } });
    expect(decideBotEdit(parent, teen, bot({ memberId: 'teen', parentLimit: 'recommend' }), { permissionLevel: 'draft' }, NOW))
      .toEqual({ ok: false, reason: 'above_ceiling' });
  });

  it('a locked child may still change the face, and nothing else', () => {
    const locked = bot({ memberCanEdit: false });
    expect(decideBotEdit(kidActor, kid, locked, { avatar: '🐼' }, NOW)).toEqual({ ok: true, patch: { avatar: '🐼' } });
    expect(decideBotEdit(kidActor, kid, locked, { tone: 'playful' }, NOW)).toEqual({ ok: false, reason: 'locked' });
    expect(decideBotEdit(kidActor, kid, bot(), { paused: true }, NOW)).toEqual({ ok: false, reason: 'not_allowed' });
    expect(decideBotEdit(kidActor, kid, bot(), { parentLimit: 'preauthorized' }, NOW)).toEqual({ ok: false, reason: 'not_allowed' });
  });

  it('either parent sets the controls; a parent finishing setup does not count as the child\'s own', () => {
    const d = decideBotEdit(otherParent, kid, bot(), { memberCanEdit: false, finishSetup: true }, NOW);
    expect(d).toEqual({ ok: true, patch: { member_can_edit: false, personalized_at: NOW.toISOString() } });
  });
});

describe('names and leftovers', () => {
  it('refuses names that could read as someone else\'s or run on', () => {
    for (const name of ['', '   ', 'a'.repeat(41), 'Bot\u202Eevil', '<script>']) {
      expect(decideBotEdit(kidActor, kid, bot(), { displayName: name }, NOW), JSON.stringify(name)).toEqual({ ok: false, reason: 'bad_name' });
    }
    expect(decideBotEdit(kidActor, kid, bot(), { displayName: 'Zoë’s Helper' }, NOW).ok).toBe(true);
  });

  it('a retired bot cannot be changed, and too many areas are refused', () => {
    expect(decideBotEdit(parent, kid, bot({ retiredAt: NOW.toISOString(), paused: true }), { paused: false }, NOW))
      .toEqual({ ok: false, reason: 'retired' });
    expect(decideBotEdit(adultSelf, { ...dad, role: 'adult' }, bot({ memberId: 'dad' }), {
      focusAreas: ['calendar', 'reminders', 'school', 'homework', 'chores', 'activities', 'meals'],
    }, NOW)).toEqual({ ok: false, reason: 'too_many_focus' });
  });

  it('asks a member to set up until they have, and never for a retired bot', () => {
    expect(needsOwnSetup(bot())).toBe(true);
    expect(needsOwnSetup(bot({ memberSetupAt: NOW.toISOString() }))).toBe(false);
    expect(needsOwnSetup(bot({ retiredAt: NOW.toISOString() }))).toBe(false);
    expect(needsOwnSetup(null)).toBe(false);
  });
});

describe('a bot\'s look: shape, color and picture', () => {
  it('the member picks a shape and color; unknown ones are refused', () => {
    expect(decideBotEdit(kidActor, kid, bot(), { shape: 'crown', color: 'midnight' }, NOW))
      .toEqual({ ok: true, patch: { shape: 'crown', color: 'midnight' } });
    expect(decideBotEdit(kidActor, kid, bot(), { shape: 'dragon' }, NOW)).toEqual({ ok: false, reason: 'bad_look' });
    expect(decideBotEdit(kidActor, kid, bot(), { color: 'plaid' }, NOW)).toEqual({ ok: false, reason: 'bad_look' });
  });

  it('a locked child still changes the look, like the face', () => {
    expect(decideBotEdit(kidActor, kid, bot({ memberCanEdit: false }), { shape: 'leaf', color: 'green' }, NOW))
      .toEqual({ ok: true, patch: { shape: 'leaf', color: 'green' } });
  });

  it('removing a picture clears it, and only someone who may change the look can', () => {
    const withPicture = bot({ imagePath: 'f/kid/abcdef1234.webp' });
    expect(decideBotEdit(kidActor, kid, withPicture, { removeImage: true }, NOW)).toEqual({ ok: true, patch: { image_path: null } });
    expect(decideBotEdit(parent, kid, withPicture, { removeImage: true }, NOW)).toEqual({ ok: true, patch: { image_path: null } });
    expect(decideBotEdit(adultSelf, kid, withPicture, { removeImage: true }, NOW)).toEqual({ ok: false, reason: 'not_allowed' });
    expect(decideBotEdit(parent, dad, bot({ memberId: 'dad', imagePath: 'f/dad/abcdef1234.webp' }), { color: 'teal' }, NOW))
      .toEqual({ ok: false, reason: 'not_allowed' });
  });
});
