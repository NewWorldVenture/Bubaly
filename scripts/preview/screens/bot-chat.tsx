// The member's chat with their own bot (components/family-os/bot-chat.tsx).
// /api/bot/chat is answered from fixtures: two lines of history, and a send that
// the bot is still working on.
import { BotChat } from '@/components/family-os/bot-chat';
import { defineScreen } from '../harness/define-screen';

const history = {
  lines: [
    { id: 'fixture-1', role: 'member', text: 'What do we have on Saturday?', createdAt: '2026-12-19T14:00:00.000Z' },
    { id: 'fixture-2', role: 'bot', text: 'Soccer at 9:00 at Riverside Park, then Grandma’s birthday lunch at 12:30. Want me to remind everyone Friday night?', createdAt: '2026-12-19T14:00:05.000Z' },
  ],
};

export default defineScreen([
  {
    name: 'bot-chat',
    description: 'Member chat with their own bot, two lines of history',
    element: <BotChat />,
    pathname: '/dashboard/family-os',
    api: { 'GET /api/bot/chat': { json: history } },
  },
  {
    name: 'bot-chat-sending',
    description: 'Member chat right after a send, while the bot is still writing',
    element: <BotChat />,
    pathname: '/dashboard/family-os',
    viewports: ['phone'],
    api: {
      'GET /api/bot/chat': { json: history },
      'POST /api/bot/chat': {
        json: { task: { id: 'fixture-task', status: 'working', settled: false, output: '', question: null, error: null } },
      },
    },
    async play(root, { fill, click, sleep }) {
      fill(root.querySelector('#bot-chat-input'), 'Yes please, and add juice boxes to the list');
      await sleep(100);
      click(root.querySelector('button[type="submit"]'));
    },
  },
]);
