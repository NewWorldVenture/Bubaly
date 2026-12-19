// Which specialist agents a request belongs to (spec §4 and the orchestration
// section: Bubaly, the Chief of Staff, hands work to the right specialists).
//
// PURE and deterministic. A model may later rank requests better, but the
// routing a family can predict, test and audit comes first: each agent has a
// short list of words that mark its work, a request goes to every agent whose
// words it uses, ranked by how many, and a request no agent recognises goes to
// the Personal Assistant, who handles the odds and ends.

export type RouteScore = { agentKey: string; score: number; matched: string[] };

/** Words that mark each agent's work. Lowercase; matched on word boundaries. */
export const ROUTING_WORDS: Record<string, string[]> = {
  calendar: ['calendar', 'schedule', 'reschedule', 'event', 'events', 'meeting', 'appointment', 'free time', 'free slot', 'conflict', 'clash', 'busy', 'this week', 'weekend', 'tomorrow', 'tonight'],
  school: ['school', 'teacher', 'homework', 'field trip', 'permission slip', 'form', 'class', 'classes', 'report card', 'parent-teacher', 'conference', 'practice', 'game', 'tryout', 'tryouts', 'activity', 'activities', 'semester'],
  health: ['doctor', 'dentist', 'pediatrician', 'checkup', 'check-up', 'vaccine', 'vaccination', 'prescription', 'refill', 'medicine', 'medication', 'allergy', 'allergies', 'therapy', 'therapist', 'eye exam', 'orthodontist', 'clinic', 'sick', 'fever'],
  finance: ['bill', 'bills', 'budget', 'spending', 'spent', 'subscription', 'subscriptions', 'bank', 'invoice', 'tax', 'taxes', 'savings', 'expense', 'expenses', 'payment', 'due', 'money', 'cost'],
  travel: ['trip', 'travel', 'vacation', 'flight', 'flights', 'hotel', 'passport', 'passports', 'itinerary', 'packing', 'pack', 'visa', 'airport'],
  home: ['repair', 'repairs', 'plumber', 'electrician', 'contractor', 'hvac', 'furnace', 'leak', 'warranty', 'maintenance', 'gutter', 'gutters', 'roof', 'appliance', 'lawn', 'insurance', 'filter'],
  shopping: ['grocery', 'groceries', 'shopping list', 'meal plan', 'meals', 'dinner', 'recipe', 'recipes', 'supplies', 'diapers', 'snacks', 'restock', 'pantry'],
  transport: ['pickup', 'pick up', 'pick-up', 'drop off', 'drop-off', 'carpool', 'drive', 'driver', 'ride', 'car', 'oil change', 'registration', 'tires', 'vehicle', 'commute'],
  assistant: ['todo', 'to-do', 'to do', 'chore', 'chores', 'task', 'tasks', 'remind', 'reminder', 'follow up', 'follow-up', 'errand', 'errands', 'plan my day', 'list'],
  memory: ['birthday', 'birthdays', 'anniversary', 'milestone', 'milestones', 'tradition', 'traditions', 'photo', 'photos', 'memory', 'memories', 'remember when', 'first', 'document', 'documents', 'keepsake'],
};

/** The agent that takes what nobody else recognises. */
export const FALLBACK_AGENT = 'assistant';

function escape(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const PATTERNS: Record<string, Array<{ word: string; re: RegExp }>> = Object.fromEntries(
  Object.entries(ROUTING_WORDS).map(([key, words]) => [
    key,
    words.map((word) => ({ word, re: new RegExp(`(^|[^a-z0-9])${escape(word)}($|[^a-z0-9])`, 'i') })),
  ]),
);

/** Every agent whose words the request uses, most matches first; ties keep roster order. */
export function scoreRequest(text: string): RouteScore[] {
  const scores: RouteScore[] = [];
  for (const [agentKey, patterns] of Object.entries(PATTERNS)) {
    const matched = patterns.filter(({ re }) => re.test(text)).map(({ word }) => word);
    if (matched.length > 0) scores.push({ agentKey, score: matched.length, matched });
  }
  return scores.sort((a, b) => b.score - a.score);
}

export type RoutePlan = {
  /** The agent that answers and owns the request. */
  lead: string;
  /** Other agents the lead hands a part to, best first, at most `maxHelpers`. */
  helpers: string[];
  /** True when no agent recognised the request and it went to the fallback. */
  fallback: boolean;
  scores: RouteScore[];
};

/**
 * The delegation plan for one request: one lead, a few helpers. Calendar is
 * never a lead when a more specific agent also matched, because nearly every
 * family request mentions a day ("dentist tomorrow" is Health's, with Calendar
 * helping).
 */
export function routeRequest(text: string, opts: { maxHelpers?: number } = {}): RoutePlan {
  const maxHelpers = opts.maxHelpers ?? 2;
  const scores = scoreRequest(text);
  if (scores.length === 0) return { lead: FALLBACK_AGENT, helpers: [], fallback: true, scores };
  const specific = scores.filter((s) => s.agentKey !== 'calendar');
  const lead = (specific[0] ?? scores[0]).agentKey;
  const helpers = scores.map((s) => s.agentKey).filter((key) => key !== lead).slice(0, maxHelpers);
  return { lead, helpers, fallback: false, scores };
}
