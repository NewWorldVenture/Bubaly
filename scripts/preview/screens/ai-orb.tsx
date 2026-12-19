// The floating "Ask AI" orb (components/app/ai-orb.tsx), bare on the page
// background where it sits above the quick-capture button.
import { AIOrb } from '@/components/app/ai-orb';
import { defineScreen } from '../harness/define-screen';
import { supabaseEmpty } from '../harness/fixtures/supabase';

export default defineScreen([
  {
    name: 'ai-orb',
    description: 'Floating Ask AI orb on an empty page',
    element: <AIOrb />,
    frame: 'none',
    pathname: '/home',
  },
  {
    name: 'ai-orb-open',
    description: 'Phone: the orb pressed, the assistant sheet over the page (no family data)',
    element: <AIOrb />,
    frame: 'none',
    pathname: '/home',
    viewports: ['phone'],
    // The assistant reads the family's rail and history from Supabase; every
    // read answers no rows, as for a brand-new family.
    api: { ...supabaseEmpty() },
    async play(root, { click, waitFor }) {
      click(root.querySelector('button[aria-haspopup="dialog"]'));
      await waitFor('[role="dialog"]');
    },
  },
]);
