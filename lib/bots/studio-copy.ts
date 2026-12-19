import type { PersonalizationCopy } from '@/components/onboarding/bot-personalization-step';

export const STUDIO_COPY: PersonalizationCopy = {
  eyebrow: 'The Bubaly Bot Studio', title: 'Make your bot your own',
  description: 'Your family has a new teammate. Give yours a name, pick a look, or let the studio surprise you.',
  name: 'Bot name', nameHint: 'Use 1–32 characters.',
  invalidName: 'Enter a name of 1–32 characters without control characters.',
  preview: 'Your avatar, live in the studio', symbol: 'Choose a shape', palette: 'Pick a color',
  studio: 'First impression', remix: 'Surprise me', remixHint: 'Remix the look. A name you type stays put.', hello: 'Meet', suggestName: 'Name idea',
  nameIdeas: ['Pip', 'Sunny', 'Fern', 'Pixel'],
  symbols: { spark: 'Spark', orbit: 'Orbit', leaf: 'Leaf', bot: 'Bot' },
  palettes: { violet: 'Violet', teal: 'Teal', amber: 'Amber', blue: 'Blue' },
  save: 'Save appearance', applyPreview: 'Update preview', saving: 'Updating…',
  pendingNotice: 'The update is pending. You can continue, but the result is not confirmed yet.',
  skip: 'Skip for now', continue: 'Continue',
  saved: 'Appearance saved for your personal bot.',
  previewUpdated: 'Preview updated. No account was changed.',
  rejected: 'The update was declined. Your changes are still here.',
  conflict: 'This bot changed. Continue and reload its current appearance before trying again.',
  unknown: 'The update is unconfirmed. Continue without resending; check this bot before trying again.',
  unavailable: 'Saving is unavailable. You can preview choices or skip this step.',
  fixtureNotice: 'Synthetic preview only · not live or connected to an account.',
};
