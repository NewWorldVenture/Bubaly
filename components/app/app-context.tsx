'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { isRealtimePublished } from '@/lib/realtime/published-tables';
import type { Tables, DashboardView } from '@/lib/database.types';
import type { MemberRole } from '@/lib/constants/roles';
import type { FeatureTier } from '@/lib/constants/feature-catalog';
import { AuthenticatedCacheBoundary } from '@/lib/offline/cache-scope';
import { ownChannel } from '@/lib/realtime/own-channel';
import { FamilyTimeZoneProvider } from '@/components/i18n/locale-provider';

export type FamilyOption = { familyId: string; name: string };

export type AppContextValue = {
  userId: string;
  userEmail: string | null;
  familyId: string;
  family: Tables<'families'>;
  role: MemberRole;
  families: FamilyOption[];
  /** Site-wide Super Administrator — independent of any family role. */
  isSuperAdmin: boolean;
  /** The user's chosen default dashboard (personal vs. family Command Center). */
  defaultDashboard: DashboardView;
  /**
   * Active family's plan level. With one plan it is 2 (everything) for every
   * family that may use the app; it gates nothing in the nav any more.
   */
  planLevel: number;
  /** Admin Tier & Features per route href ({ href → tier }); the nav only reads it to drop Off features. */
  featureTiers: Record<string, FeatureTier>;
  /** Unread family messages for this user (drives the sidebar Messages badge). */
  unreadMessages: number;
  members: Tables<'family_members'>[];
  /** The current user's member row in the active family (if they have one). */
  selfMember: Tables<'family_members'> | null;
  refreshMembers: () => Promise<void>;
};

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within <AppProvider>');
  return ctx;
}

/** The app context when there is one, or null: for a control that can also render outside the app shell. */
export function useOptionalApp(): AppContextValue | null {
  return useContext(AppContext);
}

type AppProviderProps = {
  value: Omit<AppContextValue, 'members' | 'refreshMembers' | 'selfMember' | 'unreadMessages'> & { unreadMessages?: number };
  /** Required membership read from the server, independent of the optional roster. */
  membershipId: string;
  membershipUpdatedAt: string;
  initialMembers: Tables<'family_members'>[];
  /** The server's roster read failed, so `initialMembers` is empty for no reason: retry from the browser. */
  rosterReadFailed?: boolean;
  children: React.ReactNode;
};

export function AppProvider(props: AppProviderProps) {
  const { value, membershipId, membershipUpdatedAt } = props;
  return (
    <AuthenticatedCacheBoundary access={{
      userId: value.userId,
      familyId: value.familyId,
      memberId: membershipId,
      membershipUpdatedAt,
      role: value.role,
      isSuperAdmin: value.isSuperAdmin,
      planLevel: value.planLevel,
      featureTiers: value.featureTiers,
    }}>
      <AppProviderState {...props} />
    </AuthenticatedCacheBoundary>
  );
}

function AppProviderState({ value, initialMembers, rosterReadFailed, children }: AppProviderProps) {
  const [members, setMembers] = useState(initialMembers);
  const rosterGeneration = useRef(0);
  const rosterLive = useRef(true);

  useEffect(() => {
    rosterLive.current = true;
    return () => {
      rosterLive.current = false;
      rosterGeneration.current += 1;
    };
  }, []);

  const refreshMembers = useCallback(async () => {
    const generation = ++rosterGeneration.current;
    const supabase = createClient();
    // A refused refresh keeps the roster already on screen (`if (data)`), so
    // this is a stale list rather than a false empty one — but the error was
    // dropped, and it is now logged. Audit C1-S9-71.
    const { data, error } = await supabase
      .from('family_members')
      .select('*')
      .eq('family_id', value.familyId)
      .eq('is_active', true)
      .order('created_at');
    if (error) console.error('[app-context] member roster refresh failed; keeping the current roster', error);
    if (data && rosterLive.current && generation === rosterGeneration.current) setMembers(data);
  }, [value.familyId]);

  // A roster that failed to load on the server is not an empty family. Left as
  // `[]`, every member picker was empty and `selfMember` was null, which the
  // modules read as "not an active member" and refused to save — for the whole
  // session, since nothing else refreshes the roster. Audit LAYOUT-001.
  useEffect(() => {
    if (rosterReadFailed) void refreshMembers();
  }, [rosterReadFailed, refreshMembers]);

  // Keep the member roster live across the app.
  useEffect(() => {
    // `family_members` is not published: a roster change is an invite being
    // accepted, not two people racing, and a reload picks it up. Holding a
    // socket that can never fire on every screen is the dishonest half.
    if (!isRealtimePublished('family_members')) return;
    const supabase = createClient();
    const channel = ownChannel(supabase, `members:${value.familyId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'family_members', filter: `family_id=eq.${value.familyId}` },
        () => { void refreshMembers(); },
      )
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [value.familyId, refreshMembers]);

  const selfMember = members.find((m) => m.user_id === value.userId) ?? null;

  return (
    <AppContext.Provider value={{ unreadMessages: 0, ...value, members, selfMember, refreshMembers }}>
      {/* The active family's own row is the authoritative zone for every framed
          route: every clock and day below renders in it (TIME-003). */}
      <FamilyTimeZoneProvider timeZone={value.family?.timezone}>
        {children}
      </FamilyTimeZoneProvider>
    </AppContext.Provider>
  );
}
