'use client';

// "My bot in this chat": the signed-in member's own switch. On, the bot acts
// and says so under the message; Quiet, it acts without a note; Off, it leaves
// this chat alone. Each member controls only their own bot.

import { useEffect, useState } from 'react';
import { Bot } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { readBotMode, saveBotMode, type BotMode } from '@/components/messages/bot-client';
import { cn } from '@/lib/utils/cn';

const MODES: { mode: BotMode; label: string; help: string }[] = [
  { mode: 'on', label: 'messagesBot.modeOn', help: 'messagesBot.modeOnHelp' },
  { mode: 'muted', label: 'messagesBot.modeMuted', help: 'messagesBot.modeMutedHelp' },
  { mode: 'off', label: 'messagesBot.modeOff', help: 'messagesBot.modeOffHelp' },
];

export function BotModeControl({ familyId, memberId, conversationId, onError }: {
  familyId: string; memberId: string; conversationId: string; onError: (message: string) => void;
}) {
  const tr = useTranslations();
  const [mode, setMode] = useState<BotMode | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let alive = true;
    readBotMode(familyId, memberId, conversationId).then((m) => { if (alive) setMode(m); }).catch(() => { if (alive) setMode('on'); });
    return () => { alive = false; };
  }, [familyId, memberId, conversationId]);

  async function pick(next: BotMode) {
    if (saving || next === mode) return;
    const before = mode;
    setMode(next); setSaving(true);
    try { await saveBotMode(familyId, memberId, conversationId, next); }
    catch { setMode(before); onError(tr('messagesBot.saveFailed')); }
    finally { setSaving(false); }
  }

  const current = MODES.find((m) => m.mode === mode);
  return (
    <fieldset className="rounded-xl border border-border p-3" data-testid="bot-mode">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-semibold"><Bot className="h-4 w-4" aria-hidden />{tr('messagesBot.settingTitle')}</legend>
      <div role="radiogroup" aria-label={tr('messagesBot.settingTitle')} className="grid grid-cols-3 gap-1 rounded-lg bg-elevated p-1">
        {MODES.map((m) => (
          <button key={m.mode} type="button" role="radio" aria-checked={mode === m.mode} disabled={mode === null || saving}
            onClick={() => void pick(m.mode)}
            className={cn('min-h-[40px] rounded-md text-sm font-medium', mode === m.mode ? 'bg-surface text-fg shadow-sm' : 'text-muted hover:text-fg')}>
            {tr(m.label)}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">{current ? tr(current.help) : tr('messagesBot.settingHelp')}</p>
    </fieldset>
  );
}
