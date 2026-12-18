import { describe, expect, it } from 'vitest';
import {
  familyIdentity, memberBotEligibility, mergeCommunications, groupByDay, parseTab, memberColor,
  type CommunicationItem, type DashboardEvent,
} from '@/lib/family-os/dashboard';

// The Family OS dashboard (spec §7) shows only what the family's own rows say.
// These tests pin the places where a wrong answer would look like a working
// feature: an address shown as live before it is, or a chat in the wrong order.
describe('Family OS dashboard', () => {
  it('shows a family address as live only once it is provisioned', () => {
    expect(familyIdentity(null)).toEqual({ email: { address: null, live: false }, phone: { number: null, live: false } });
    const planned = familyIdentity({ email_local: 'smiths', phone_number: '+15550100', provisioning_status: 'pending' });
    expect(planned.email).toEqual({ address: 'smiths@bubaly.com', live: false });
    expect(planned.phone.live).toBe(false);
    const live = familyIdentity({ email_local: 'smiths', phone_number: '+15550100', provisioning_status: 'active' });
    expect(live.email).toEqual({ address: 'smiths@bubaly.com', live: true });
    expect(live.phone).toEqual({ number: '+15550100', live: true });
  });

  it('never puts a family address under bubaly.ai', () => {
    const live = familyIdentity({ email_local: 'smiths', phone_number: null, provisioning_status: 'active' });
    expect(live.email.address).not.toContain('bubaly.ai');
    expect(live.phone.live).toBe(false);
  });

  it('holds personal bots for children and needs a login for adults without one', () => {
    expect(memberBotEligibility({ role: 'child', user_id: 'u1' })).toBe('held_for_child');
    expect(memberBotEligibility({ role: 'teen', user_id: 'u1' })).toBe('held_for_child');
    expect(memberBotEligibility({ role: 'guest', user_id: 'u1' })).toBe('not_offered');
    expect(memberBotEligibility({ role: 'adult', user_id: null })).toBe('needs_login');
    expect(memberBotEligibility({ role: 'parent', user_id: 'u1' })).toBe('eligible');
  });

  it('lists communications newest first and drops rows with no readable time', () => {
    const item = (id: string, at: string): CommunicationItem => ({ id, kind: 'family_chat', title: id, detail: null, at, href: '/dashboard/messages' });
    const out = mergeCommunications([item('old', '2026-12-01T10:00:00Z'), item('bad', 'not a time'), item('new', '2026-12-18T10:00:00Z')]);
    expect(out.map((i) => i.id)).toEqual(['new', 'old']);
    expect(mergeCommunications([item('a', '2026-12-01T10:00:00Z'), item('b', '2026-12-02T10:00:00Z')], 1).map((i) => i.id)).toEqual(['b']);
  });

  it('groups the week by the family day, in time order', () => {
    const ev = (id: string, starts_at: string): DashboardEvent => ({ id, title: id, starts_at, ends_at: null, all_day: false, assignee_id: null });
    const groups = groupByDay([ev('b', '2026-12-19T15:00:00Z'), ev('a', '2026-12-19T09:00:00Z'), ev('c', '2026-12-20T09:00:00Z')], (iso) => iso.slice(0, 10));
    expect(groups.map((g) => g.day)).toEqual(['2026-12-19', '2026-12-20']);
    expect(groups[0].events.map((e) => e.id)).toEqual(['a', 'b']);
  });

  it('falls back to the home tab for anything unknown', () => {
    expect(parseTab('bots')).toBe('bots');
    expect(parseTab('admin')).toBe('home');
    expect(parseTab(null)).toBe('home');
  });

  it('keeps a member colour stable and only accepts real hex colours', () => {
    expect(memberColor({ id: 'm1', color: '#22aa66' })).toBe('#22aa66');
    const fallback = memberColor({ id: 'm1', color: 'red; background:url(x)' });
    expect(fallback).toMatch(/^#[0-9a-f]{6}$/i);
    expect(memberColor({ id: 'm1', color: null })).toBe(fallback);
  });
});
