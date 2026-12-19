// lib/snap/catalog.ts — what families photograph, and what "taken care of"
// means for each (pure, no I/O).
//
// "Snap it and Bubaly takes care of it" only works if every kind of photo has
// a clear, boring definition of done. This catalog is that definition. Each
// kind names the specialist who owns it (lib/agents/roster.ts) and the steps
// Bubaly may take on its own versus the ones a parent has to say yes to.
//
// The rule that never bends: Bubaly does not spend money, sign anything or
// spread health information on its own. Those steps become an approval card
// for a parent, and even an approved card only puts the job on the parent's
// list. Bubaly never pays or signs for anyone.

import type { AgentId } from '@/lib/agents/roster';

export type SnapKind =
  | 'school_event'
  | 'permission_slip'
  | 'bill'
  | 'receipt'
  | 'prescription'
  | 'appointment_card'
  | 'sports_schedule'
  | 'business_card'
  | 'shopping_list'
  | 'todo_list'
  | 'product_reorder'
  | 'other';

export const SNAP_KINDS: readonly SnapKind[] = [
  'school_event', 'permission_slip', 'bill', 'receipt', 'prescription', 'appointment_card',
  'sports_schedule', 'business_card', 'shopping_list', 'todo_list', 'product_reorder', 'other',
];

/** Why a step waits for a parent. Shown on the approval card. */
export type ParentReason = 'money' | 'signature' | 'health';

export type SnapKindInfo = {
  kind: SnapKind;
  /** What a person would call the photo: "School flyer". */
  label: string;
  /** The specialist who owns it. */
  agent: AgentId;
  /** Examples of what people snap, for help text and tests. */
  examples: string[];
  /** What Bubaly does on its own (safe, reversible, one tap to undo). */
  auto: string[];
  /** What waits for a parent's yes on an approval card, and why. */
  needsParent: { what: string; why: ParentReason }[];
};

export const SNAP_CATALOG: Record<SnapKind, SnapKindInfo> = {
  school_event: {
    kind: 'school_event',
    label: 'School flyer or notice',
    agent: 'school_coordinator',
    examples: ['Book fair flyer', 'Picture day notice', 'Early dismissal letter', 'Concert invitation'],
    auto: ['Add the event to the family calendar', 'Set a reminder the evening before'],
    needsParent: [{ what: 'Pay any fee it asks for', why: 'money' }],
  },
  permission_slip: {
    kind: 'permission_slip',
    label: 'Permission slip',
    agent: 'school_coordinator',
    examples: ['Field trip slip', 'Consent form to sign and return'],
    auto: ['Add the trip or activity to the calendar'],
    needsParent: [
      { what: 'Sign and send it back by the due date', why: 'signature' },
      { what: 'Pay the trip fee', why: 'money' },
    ],
  },
  bill: {
    kind: 'bill',
    label: 'Bill or invoice',
    agent: 'budget_coach',
    examples: ['Utility bill', 'Tuition invoice', 'Doctor bill', 'Club dues'],
    auto: ['Set a reminder three days before it is due'],
    needsParent: [{ what: 'Pay it', why: 'money' }],
  },
  receipt: {
    kind: 'receipt',
    label: 'Receipt',
    agent: 'budget_coach',
    examples: ['Store receipt', 'Restaurant receipt', 'Order confirmation'],
    auto: ['Log it as an expense in the family budget'],
    needsParent: [],
  },
  prescription: {
    kind: 'prescription',
    label: 'Prescription or medicine label',
    agent: 'health_guide',
    examples: ['Pharmacy bottle label', 'Prescription printout'],
    auto: [],
    needsParent: [{ what: 'Set the refill reminder for the right person', why: 'health' }],
  },
  appointment_card: {
    kind: 'appointment_card',
    label: 'Appointment card',
    agent: 'health_guide',
    examples: ['Dentist reminder card', 'Doctor follow-up card', 'Haircut or vet appointment'],
    auto: ['Add a non-medical appointment to the calendar'],
    needsParent: [{ what: 'Add a medical or dental appointment to the calendar', why: 'health' }],
  },
  sports_schedule: {
    kind: 'sports_schedule',
    label: 'Sports schedule',
    agent: 'scheduler',
    examples: ['Season game schedule', 'Practice calendar', 'Tournament bracket'],
    auto: ['Add each game or practice to the calendar'],
    needsParent: [{ what: 'Pay team fees', why: 'money' }],
  },
  business_card: {
    kind: 'business_card',
    label: 'Business card',
    agent: 'household_manager',
    examples: ['Plumber card', 'Tutor card', 'Babysitter number'],
    auto: ['Save the contact so anyone in the family can find it'],
    needsParent: [],
  },
  shopping_list: {
    kind: 'shopping_list',
    label: 'Shopping list',
    agent: 'meal_planner',
    examples: ['Handwritten grocery list', 'Fridge list'],
    auto: ['Add every item to the shopping list'],
    needsParent: [],
  },
  todo_list: {
    kind: 'todo_list',
    label: 'To-do list or whiteboard',
    agent: 'household_manager',
    examples: ['Handwritten to-do list', 'Kitchen whiteboard', 'Chore chart'],
    auto: ['Turn each line into a to-do, for the person it names'],
    needsParent: [],
  },
  product_reorder: {
    kind: 'product_reorder',
    label: 'Product to buy again',
    agent: 'meal_planner',
    examples: ['Empty shampoo bottle', 'Cereal box', 'Printer ink cartridge'],
    auto: ['Put it on the shopping list'],
    needsParent: [{ what: 'Order it online', why: 'money' }],
  },
  other: {
    kind: 'other',
    label: 'Something else',
    agent: 'chief_of_staff',
    examples: ['Anything Bubaly cannot place yet'],
    auto: ['Keep it in Paperwork with the text read out'],
    needsParent: [],
  },
};

export function isSnapKind(value: unknown): value is SnapKind {
  return typeof value === 'string' && (SNAP_KINDS as readonly string[]).includes(value);
}

/**
 * The paperwork_items.kind a snap is filed under. The table's CHECK constraint
 * (0169) predates snaps, so the closest stored kind is used and the real kind
 * rides in meta.snap.kind. No schema change needed.
 */
export function storedKindForSnap(kind: SnapKind):
  'permission_slip' | 'school_notice' | 'medical_form' | 'sports' | 'bill_or_payment' | 'event_flyer' | 'other' {
  switch (kind) {
    case 'school_event': return 'school_notice';
    case 'permission_slip': return 'permission_slip';
    case 'bill': case 'receipt': return 'bill_or_payment';
    case 'prescription': case 'appointment_card': return 'medical_form';
    case 'sports_schedule': return 'sports';
    default: return 'other';
  }
}
