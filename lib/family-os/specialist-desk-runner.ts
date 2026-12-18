// The real specialist desk: the Chief of Staff's hand-off (./specialist-desk)
// bound to the specialist agents (./specialists).
//
// One request, one lead agent. `routeRequest` picks the agent whose work the
// request names (Health for "dentist tomorrow", Calendar only when nothing more
// specific matches, the Personal Assistant for the rest), and that agent runs
// at the level the asker's own bot holds. A child's bot observes, so a child's
// request may only look things up; the specialist's own limits and the
// family's trust settings can make it more careful still, never less.
//
// The desk is built for ONE signed-in caller. It refuses to run for anybody
// else, so a request can never borrow another member's session or level.
//
// PURE: the scope and the runner are passed in. ./server wires the real ones.
import type { ServiceScope } from '@/lib/services/types';
import { fromSpecialistReport, type SpecialistDesk, type SpecialistDeskAnswer, type SpecialistDeskInput } from './specialist-desk';
import { isSpecialistLevel, type SpecialistLevel } from './specialists/guardrails';
import { routeRequest } from './specialists/router';
import type { AgentReport } from './specialists/runner';

export type DeskCaller = {
  familyId: string;
  memberId: string;
  /** auth.users id of the signed-in member. */
  userId: string;
  role: ServiceScope['role'];
  /** The caller's own RLS-bound client, never the service client. */
  db: ServiceScope['db'];
};

export type SpecialistDeskDeps = {
  caller: DeskCaller;
  run: (scope: ServiceScope, agentKey: string, text: string, level: SpecialistLevel) => Promise<AgentReport | { error: string }>;
};

function refused(message: string): SpecialistDeskAnswer {
  return { agentName: 'Bubaly', engine: 'mock', refused: true, message, done: [], waitingForYes: 0, suggested: [] };
}

export function createSpecialistDesk(deps: SpecialistDeskDeps): SpecialistDesk {
  const { caller } = deps;
  return {
    async handle(input: SpecialistDeskInput): Promise<SpecialistDeskAnswer> {
      if (input.familyId !== caller.familyId || input.memberId !== caller.memberId) {
        return refused('Only the person asking can send their request to the specialists, so nothing was done.');
      }
      const level: SpecialistLevel = isSpecialistLevel(input.level) ? input.level : 'observe';
      const scope: ServiceScope = {
        db: caller.db,
        familyId: caller.familyId,
        userId: caller.userId,
        memberId: caller.memberId,
        role: caller.role,
        actorKind: 'ai',
        tz: input.timezone,
      };
      const plan = routeRequest(input.text);
      const report = await deps.run(scope, plan.lead, input.text, level);
      if ('error' in report) return refused(report.error);
      return fromSpecialistReport(report);
    },
  };
}
