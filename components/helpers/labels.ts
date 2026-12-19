// components/helpers/labels.ts — catalogue keys for the helper pass vocabulary
// (templates, sections, the never-shared list, answer topics, event kinds) and
// the length choices the create form offers. Pure data: no React.

import type { HelperSection, HelperTemplate, NeverShared } from '@/lib/helpers/templates';
import type { HelperTopic } from '@/lib/helpers/types';

export const TEMPLATE_LABEL_KEYS: Record<HelperTemplate, string> = {
  babysitter: 'helpers.templateBabysitter',
  grandparent: 'helpers.templateGrandparent',
  tutor: 'helpers.templateTutor',
  house_sitter: 'helpers.templateHouseSitter',
};

export const TEMPLATE_WHAT_KEYS: Record<HelperTemplate, string> = {
  babysitter: 'helpers.templateBabysitterWhat',
  grandparent: 'helpers.templateGrandparentWhat',
  tutor: 'helpers.templateTutorWhat',
  house_sitter: 'helpers.templateHouseSitterWhat',
};

export const SECTION_LABEL_KEYS: Record<HelperSection, string> = {
  children: 'helpers.sectionChildren',
  allergies: 'helpers.sectionAllergies',
  medications: 'helpers.sectionMedications',
  conditions: 'helpers.sectionConditions',
  bedtime: 'helpers.sectionBedtime',
  schedule: 'helpers.sectionSchedule',
  emergency: 'helpers.sectionEmergency',
  house_notes: 'helpers.sectionHouseNotes',
  wifi: 'helpers.sectionWifi',
  access_codes: 'helpers.sectionAccessCodes',
  pets: 'helpers.sectionPets',
};

export const NEVER_LABEL_KEYS: Record<NeverShared, string> = {
  money: 'helpers.neverMoney',
  documents: 'helpers.neverDocuments',
  locations: 'helpers.neverLocations',
  messages: 'helpers.neverMessages',
  journals: 'helpers.neverJournals',
  health_records: 'helpers.neverHealthRecords',
  other_calendars: 'helpers.neverOtherCalendars',
  bot_settings: 'helpers.neverBotSettings',
};

export const TOPIC_LABEL_KEYS: Record<HelperTopic, string> = {
  emergency: 'helpers.topicEmergency',
  allergies: 'helpers.sectionAllergies',
  medications: 'helpers.sectionMedications',
  conditions: 'helpers.sectionConditions',
  bedtime: 'helpers.sectionBedtime',
  food: 'helpers.topicFood',
  schedule: 'helpers.sectionSchedule',
  contacts: 'helpers.topicContacts',
  wifi: 'helpers.sectionWifi',
  access_codes: 'helpers.sectionAccessCodes',
  house: 'helpers.sectionHouseNotes',
  pets: 'helpers.sectionPets',
  pass: 'helpers.topicPass',
  unknown: 'helpers.topicUnknown',
};

export const EVENT_LABEL_KEYS: Record<string, string> = {
  opened: 'helpers.eventOpened',
  asked: 'helpers.eventAsked',
  forwarded: 'helpers.eventForwarded',
  emergency: 'helpers.eventEmergency',
  note: 'helpers.eventNote',
  ended_by_helper: 'helpers.eventEndedByHelper',
  created: 'helpers.eventCreated',
  extended: 'helpers.eventExtended',
  revoked: 'helpers.eventRevoked',
  link_rotated: 'helpers.eventLinkRotated',
  child_concern: 'helpers.eventChildConcern',
};

/** The lengths the form offers, in minutes; each template shows those within its ceiling. */
export const LENGTH_CHOICES = [60, 90, 120, 180, 240, 300, 360, 480, 720, 1440, 2 * 1440, 3 * 1440, 5 * 1440, 7 * 1440, 10 * 1440, 14 * 1440, 21 * 1440, 30 * 1440];

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** "90 minutes", "5 hours", "1 day", "3 days". */
export function durationLabel(t: Translate, minutes: number): string {
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 1 ? t('helpers.durationOneDay') : t('helpers.durationDays', { count: days });
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? t('helpers.durationOneHour') : t('helpers.durationHours', { count: hours });
  }
  return t('helpers.durationMinutes', { count: minutes });
}
