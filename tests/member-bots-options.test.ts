/**
 * The bot choices live in two places: lib/member-bots/options.ts, which the
 * screens and the server decide with, and the CHECKs and role functions of
 * migration 20261218174500, which are the floor in the database. A choice
 * added to one and not the other would either be refused on save or let
 * through unchecked, so this keeps the two lists the same.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BOT_AVATARS, BOT_COLORS, BOT_FOCUS_AREAS, BOT_SHAPES, BOT_TONES, MAX_FOCUS_AREAS, ROLE_LEVEL_CAP, ROLE_LEVEL_DEFAULT, focusAreasFor,
} from '@/lib/member-bots/options';
import { PERMISSION_LEVELS } from '@/lib/family-os/types';
import { BOT_IMAGE_BUCKET, BOT_IMAGE_MAX_BYTES } from '@/lib/member-bots/image';

const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261218174500_every_member_gets_a_personal_bot.sql'), 'utf8');
const quoted = (text: string) => [...text.matchAll(/'([^']+)'/g)].map((m) => m[1]);
const between = (start: string, end: string) => {
  const from = sql.indexOf(start);
  expect(from, start).toBeGreaterThan(-1);
  return sql.slice(from, sql.indexOf(end, from));
};
const caseOf = (fn: string) => {
  const body = between(`function public.${fn}(`, '$$;');
  return Object.fromEntries([...body.matchAll(/when '(\w+)' then '(\w+)'/g)].map((m) => [m[1], m[2]]));
};
const elseOf = (fn: string) => between(`function public.${fn}(`, '$$;').match(/else '(\w+)'/)?.[1];

describe('member bot choices match the database', () => {
  it('faces, tones and areas', () => {
    expect(quoted(between('add constraint family_os_member_bot_avatar', '),'))).toEqual([...BOT_AVATARS]);
    expect(quoted(between('add constraint family_os_member_bot_tone', '),'))).toEqual([...BOT_TONES]);
    expect(quoted(between('add constraint family_os_member_bot_focus', ']::text[]'))).toEqual([...BOT_FOCUS_AREAS]);
    expect(between('add constraint family_os_member_bot_focus', ']::text[]')).toContain(`cardinality(focus_areas) <= ${MAX_FOCUS_AREAS}`);
  });

  it('shapes, colors and the picture bucket', () => {
    expect(quoted(between('add constraint family_os_member_bot_shape', '),'))).toEqual([...BOT_SHAPES]);
    expect(quoted(between('add constraint family_os_member_bot_color', '),'))).toEqual([...BOT_COLORS]);
    const bucket = between('insert into storage.buckets', 'on conflict');
    expect(bucket).toContain(`'${BOT_IMAGE_BUCKET}', '${BOT_IMAGE_BUCKET}', false, ${BOT_IMAGE_MAX_BYTES}`);
    // No storage policies: signed-in users can neither read nor write the bucket directly.
    expect(sql).not.toMatch(/create policy[^;]*member-bot-avatars/i);
  });

  it('levels in the same order', () => {
    const rank = between('function public.member_bot_level_rank(', '$$;');
    expect(quoted(rank.slice(rank.indexOf('array['), rank.indexOf(']::text[]')))).toEqual([...PERMISSION_LEVELS]);
  });

  it('each role has the same cap, starting level and areas', () => {
    const caps = caseOf('member_bot_role_cap');
    const defaults = caseOf('member_bot_role_default');
    const areas = between('function public.member_bot_role_areas(', '$$;');
    const childAreas = quoted(areas.slice(areas.indexOf("when 'child'"), areas.indexOf("when 'teen'"))).slice(1);
    const teenAreas = quoted(areas.slice(areas.indexOf("when 'teen'"), areas.indexOf('else'))).slice(1);
    const otherAreas = quoted(areas.slice(areas.indexOf('else'), areas.lastIndexOf('end')));
    for (const role of Object.keys(ROLE_LEVEL_CAP) as (keyof typeof ROLE_LEVEL_CAP)[]) {
      expect(caps[role] ?? elseOf('member_bot_role_cap'), role).toBe(ROLE_LEVEL_CAP[role]);
      expect(defaults[role] ?? elseOf('member_bot_role_default'), role).toBe(ROLE_LEVEL_DEFAULT[role]);
      const expected = role === 'child' ? childAreas : role === 'teen' ? teenAreas : otherAreas;
      expect([...focusAreasFor(role)], role).toEqual(expected);
    }
  });
});
