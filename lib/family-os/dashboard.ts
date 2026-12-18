// Pure shaping for the Family OS dashboard (spec §7). The page reads rows; this
// file turns them into what the sections show, so the rules are tested without
// a database.
//
// Every number here comes from rows that exist. Nothing is padded, estimated or
// filled in: an empty section says it is empty.

export type DashboardEvent = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean | null;
  assignee_id: string | null;
  location?: string | null;
};

export type DashboardMember = {
  id: string;
  display_name: string;
  role: string;
  color: string | null;
  avatar_url: string | null;
  user_id: string | null;
};

/** Events grouped under the family's own day key (YYYY-MM-DD), in time order. */
export function groupByDay(events: DashboardEvent[], dayKeyOf: (iso: string) => string): Array<{ day: string; events: DashboardEvent[] }> {
  const groups = new Map<string, DashboardEvent[]>();
  const sorted = [...events].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  for (const event of sorted) {
    const day = dayKeyOf(event.starts_at);
    const list = groups.get(day) ?? [];
    list.push(event);
    groups.set(day, list);
  }
  return [...groups.entries()].map(([day, list]) => ({ day, events: list }));
}

/** A member's own color, or a stable one picked from their id so the calendar never shows two people alike by accident. */
const FALLBACK_COLORS = ['#7c3aed', '#0ea5e9', '#f97316', '#10b981', '#e11d48', '#eab308', '#6366f1', '#14b8a6'];
export function memberColor(member: Pick<DashboardMember, 'id' | 'color'>): string {
  if (member.color && /^#[0-9a-f]{3,8}$/i.test(member.color)) return member.color;
  let hash = 0;
  for (const ch of member.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}

/**
 * The family's Bubaly address and number, as far as they are really set up.
 *
 * Spec §13: never show an address or number as active until the provider has
 * confirmed it. So only `provisioning_status = 'active'` reads as live; every
 * other state (including "the table is not there yet") reads as not set up,
 * with the planned address shown as planned, never as working.
 */
export type ContactChannelRow = {
  email_local: string | null;
  phone_number: string | null;
  provisioning_status: string | null;
};

export type IdentityStatus = {
  email: { address: string | null; live: boolean };
  phone: { number: string | null; live: boolean };
};

export const BUBALY_MAIL_DOMAIN = 'bubaly.com';

export function familyIdentity(row: ContactChannelRow | null | undefined): IdentityStatus {
  const live = row?.provisioning_status === 'active';
  const local = row?.email_local?.trim() || null;
  return {
    email: { address: local ? `${local}@${BUBALY_MAIL_DOMAIN}` : null, live: live && !!local },
    phone: { number: row?.phone_number?.trim() || null, live: live && !!row?.phone_number },
  };
}

/** Managers and adults get a personal bot; children are held until a parent sets theirs up (0257 admission rules). */
export function memberBotEligibility(member: Pick<DashboardMember, 'role' | 'user_id'>): 'eligible' | 'needs_login' | 'held_for_child' | 'not_offered' {
  if (member.role === 'child' || member.role === 'teen') return 'held_for_child';
  if (member.role === 'guest' || member.role === 'caregiver') return 'not_offered';
  if (!member.user_id) return 'needs_login';
  return 'eligible';
}

export type CommunicationItem = {
  id: string;
  kind: 'family_chat' | 'call' | 'bubaly_call' | 'inbox_email' | 'inbox_sms' | 'inbox_voice';
  title: string;
  detail: string | null;
  at: string;
  href: string;
};

/** Newest first, capped. Items with an unreadable time are dropped rather than sorted to an invented place. */
export function mergeCommunications(items: CommunicationItem[], limit = 20): CommunicationItem[] {
  return items
    .filter((item) => Number.isFinite(Date.parse(item.at)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, limit);
}

export const DASHBOARD_TABS = ['home', 'chat', 'tree', 'members', 'bots', 'calendar', 'communications'] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];
export function parseTab(value: string | null | undefined): DashboardTab {
  return (DASHBOARD_TABS as readonly string[]).includes(value ?? '') ? (value as DashboardTab) : 'home';
}

/** Who a member is chatting with on the Chat tab. */
export type ChatPartner = 'bot' | 'chief';

/**
 * Members chat only with their own bot. Parents and adults may also chat with
 * the Chief of Staff (the owner's diagram: parents <-> Chief of Staff), so any
 * other role asking for `chief` gets their own bot.
 */
export function parseChatPartner(raw: string | undefined, canManage: boolean): ChatPartner {
  return raw === 'chief' && canManage ? 'chief' : 'bot';
}
