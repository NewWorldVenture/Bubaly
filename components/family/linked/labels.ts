'use client';

// Words for the states and answers the linked-families screens show, as
// catalogue keys, and the one way a time slot is written on them.

import { useCallback } from 'react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import type { CareAnswer, ReceivedInvite, SharedEventState, SlotAnswer } from '@/lib/family-os/kin/types';

export const HOSTED_STATE: Record<SharedEventState, { key: string; tone: 'neutral' | 'warning' | 'success' | 'danger' | 'brand' }> = {
  draft: { key: 'linkedFamilies.stateDraft', tone: 'neutral' },
  polling: { key: 'linkedFamilies.statePolling', tone: 'warning' },
  awaiting_lock: { key: 'linkedFamilies.stateAwaitingLock', tone: 'brand' },
  invited: { key: 'linkedFamilies.stateInvited', tone: 'success' },
  cancelled: { key: 'linkedFamilies.stateCancelled', tone: 'danger' },
  done: { key: 'linkedFamilies.stateDone', tone: 'neutral' },
};

export const INVITE_STATE: Record<ReceivedInvite['state'], { key: string; tone: 'neutral' | 'warning' | 'success' | 'danger' | 'brand' }> = {
  poll_pending_review: { key: 'linkedFamilies.invitePollWaiting', tone: 'warning' },
  poll_answered: { key: 'linkedFamilies.invitePollAnswered', tone: 'neutral' },
  invited: { key: 'linkedFamilies.inviteRsvpWaiting', tone: 'brand' },
  rsvp_sent: { key: 'linkedFamilies.inviteRsvpSent', tone: 'success' },
  cancelled: { key: 'linkedFamilies.stateCancelled', tone: 'danger' },
};

export const SLOT_ANSWER: Record<SlotAnswer, string> = {
  works: 'linkedFamilies.answerWorks',
  does_not_work: 'linkedFamilies.answerDoesNotWork',
  unknown: 'linkedFamilies.answerUnknown',
};

export const RSVP_ANSWER: Record<'yes' | 'no' | 'maybe', string> = {
  yes: 'linkedFamilies.rsvpYes',
  no: 'linkedFamilies.rsvpNo',
  maybe: 'linkedFamilies.rsvpMaybe',
};

export const CARE_ANSWER: Record<CareAnswer, { key: string; tone: 'neutral' | 'warning' | 'success' }> = {
  taken: { key: 'linkedFamilies.careTaken', tone: 'success' },
  not_yet: { key: 'linkedFamilies.careNotYet', tone: 'warning' },
  unknown: { key: 'linkedFamilies.careUnknown', tone: 'neutral' },
  not_shared: { key: 'linkedFamilies.careNotShared', tone: 'neutral' },
};

/** "Sat, Jan 2 at 2:00 PM to 4:00 PM", in the reader's language and the family's time zone. */
export function useSlotText() {
  const t = useTranslations();
  const { fmtDateTime, fmtTime } = useFormat();
  return useCallback((slot: { startsAt: string; endsAt: string }) => t('linkedFamilies.slot', { start: fmtDateTime(slot.startsAt), end: fmtTime(slot.endsAt) }), [fmtDateTime, fmtTime, t]);
}

/** Who is coming, as the RSVP says it: first names when shared, otherwise counts. */
export function usePeopleText() {
  const t = useTranslations();
  return useCallback((r: { names: string[]; adults: number; kids: number }) => (r.names.length
    ? r.names.join(', ')
    : t('linkedFamilies.headcount', { adults: r.adults, kids: r.kids })), [t]);
}
