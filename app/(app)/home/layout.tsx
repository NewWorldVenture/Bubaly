import { AppFrame } from '@/components/app/app-frame';
import { BotSetupPrompt } from '@/components/onboarding/bot-setup-prompt';

// /home reuses the standard authenticated chrome (sidebar, top bar, mobile nav).
//
// The own-bot setup prompt sits here rather than in the page so it is above
// both of /home's faces (the bot-first home and the classic one) without
// threading through either, and so the page's own render stays as it was. It
// renders nothing once the member has set their bot up, or if it cannot tell.
export default function HomeLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppFrame>
      <BotSetupPrompt next="/home" />
      {children}
    </AppFrame>
  );
}
