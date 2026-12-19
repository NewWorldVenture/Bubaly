// The four Bot Studio shapes, drawn once. Plain SVG with no hooks and no
// i18n import, so the client-side studio and the server-rendered homepage can
// both draw the same avatar a person will actually pick.
import type { SymbolChoice } from '../../lib/bots/personalization';

export function BotSymbol({ value, size = 64 }: { value: SymbolChoice; size?: number }) {
  return <svg viewBox="0 0 64 64" width={size} height={size} fill="none"
    stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true" focusable="false">
    {value === 'spark' && <><path d="M32 8l6 17 18 7-18 6-6 18-7-18-17-6 17-7z" /><path d="M49 8v10M44 13h10" /></>}
    {value === 'orbit' && <><circle cx="32" cy="32" r="12" /><ellipse cx="32" cy="32" rx="27" ry="10" transform="rotate(-35 32 32)" /><circle cx="50" cy="15" r="3" fill="currentColor" /></>}
    {value === 'leaf' && <><path d="M16 48C3 21 29 10 52 12c1 27-9 42-28 37" /><path d="M13 55l29-30M25 43l-1-13M34 34h11" /></>}
    {value === 'bot' && <><rect x="12" y="20" width="40" height="33" rx="12" /><path d="M32 20V10M7 31v11M57 31v11M25 43h14" /><circle cx="32" cy="8" r="2" /><circle cx="24" cy="32" r="2" fill="currentColor" /><circle cx="40" cy="32" r="2" fill="currentColor" /></>}
  </svg>;
}
