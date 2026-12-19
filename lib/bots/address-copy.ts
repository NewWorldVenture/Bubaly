// English copy for the bot addresses panel in Bot Studio, kept beside
// STUDIO_COPY so a translated build can swap both together.
export const ADDRESS_COPY = {
  title: 'Addresses and numbers',
  intro: 'Your family has one address and number for its Chief of Staff bot. Each person\'s own bot can have its own too. Messages to a person\'s bot reach only that person, and a parent for a teen or child. The Chief of Staff hears who wrote to each bot, never what they said.',
  chiefOfStaff: 'Chief of Staff (whole family)',
  noFamilyEmail: 'No family address yet',
  noFamilyPhone: 'No family number yet',
  email: 'Email',
  phone: 'Phone',
  none: 'None yet',
  tryDemo: 'Try a demo',
  requestReal: 'Request a real one',
  release: 'Remove',
  parentManages: 'Only a parent, or this person, can change this.',
  loading: 'Loading…',
  unavailable: 'Addresses could not be loaded. Try again in a moment.',
  failed: 'That did not work. Nothing changed.',
  errors: {
    family_address_first: 'Set up the family address first, in Contact Center.',
    plan: 'Real addresses and numbers come with the Family plan. Demo ones are free.',
    not_allowed: 'Only a parent, or the person themselves, can change this.',
  } as Record<string, string>,
  status: {
    demo: 'Demo, reaches nobody',
    requested: 'Requested, waiting for a phone provider',
    provisioning: 'Setting up',
    active: 'Working',
    failed: 'Failed',
  } as Record<string, string>,
} as const;
