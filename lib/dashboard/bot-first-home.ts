import { isManager, type MemberRole } from '@/lib/constants/roles';

// Hard off. Not an environment variable, client option, or query flag.
export const BOT_FIRST_HOME_ENABLED: boolean = false;
export const BOT_FIRST_LEGACY_VIEW = 'overview';
export const BOT_FIRST_ASSISTANT_ROUTE = '/dashboard/assistant';

export async function shouldShowBotFirstHome(input: {
  enabled: boolean;
  requestedView: unknown;
  role: MemberRole;
  preferenceKnown: boolean;
  checkAssistantAccess: () => Promise<boolean>;
}): Promise<boolean> {
  if (!input.enabled || input.requestedView !== undefined ||
      !input.preferenceKnown || !isManager(input.role)) return false;
  try {
    return (await input.checkAssistantAccess()) === true;
  } catch {
    return false;
  }
}
