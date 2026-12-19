'use client';

// Settings → Display comfort. Lets anyone override the role-default density
// (which <RoleDensity/> applies app-wide). Persisted in localStorage and applied
// instantly via the comfort-change event. "Auto" follows the member's role.
import { useEffect, useState } from 'react';
import { Check, Type } from 'lucide-react';
import { useApp } from './app-context';
import {
  roleSurface, DENSITY_OPTIONS, DENSITY_LABEL_KEYS, DENSITY_DESCRIPTION_KEYS, type Density,
} from '@/lib/ui/role-surface';
import { COMFORT_STORAGE_KEY, COMFORT_CHANGE_EVENT } from './role-density';
import { cn } from '@/lib/utils/cn';
import { useTranslations } from '@/components/i18n/locale-provider';

type Choice = 'auto' | Density;

export function DisplayComfort() {
  const t = useTranslations();
  const { role } = useApp();
  const roleDefault = roleSurface(role).density;
  const [choice, setChoice] = useState<Choice>('auto');
  const [notSaved, setNotSaved] = useState(false);

  useEffect(() => {
    const read = () => {
      try {
        const v = localStorage.getItem(COMFORT_STORAGE_KEY);
        if (v === 'comfortable' || v === 'cozy' || v === 'playful') setChoice(v);
        else setChoice('auto');
      } catch { /* storage blocked */ }
    };
    read();
    // <RoleDensity/> rescales this tab when another tab changes the choice;
    // the tick has to follow it, or the card names a density the app left.
    window.addEventListener('storage', read);
    return () => window.removeEventListener('storage', read);
  }, []);

  const select = (next: Choice) => {
    // The stored value is what <RoleDensity/> applies. If the browser refuses
    // to store it, nothing changed: say so rather than tick a choice the app
    // is not using and will not remember.
    try {
      if (next === 'auto') localStorage.removeItem(COMFORT_STORAGE_KEY);
      else localStorage.setItem(COMFORT_STORAGE_KEY, next);
    } catch {
      setNotSaved(true);
      return;
    }
    setNotSaved(false);
    setChoice(next);
    window.dispatchEvent(new CustomEvent(COMFORT_CHANGE_EVENT));
  };

  const options: { key: Choice; label: string; desc: string }[] = [
    {
      key: 'auto',
      label: t('displayComfort.auto'),
      // A template literal, so the scanner only ever saw "Auto" — the English
      // sentence around it was invisible to the gate and to every translator.
      desc: t('displayComfort.followYourRole', { density: t(DENSITY_LABEL_KEYS[roleDefault]) }),
    },
    ...DENSITY_OPTIONS.map((d) => ({
      key: d as Choice,
      label: t(DENSITY_LABEL_KEYS[d]),
      desc: t(DENSITY_DESCRIPTION_KEYS[d]),
    })),
  ];

  return (
    <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand/10 text-brand-text"><Type className="h-4 w-4" /></span>
        <div>
          <h2 className="text-sm font-bold">{t('displayComfort.displayComfort')}</h2>
          <p className="text-[11px] text-muted">{t('displayComfort.textSizeAmpSpacingAcrossThe')}</p>
        </div>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {options.map((o) => {
          const active = choice === o.key;
          return (
            <button
              key={o.key}
              onClick={() => select(o.key)}
              aria-pressed={active}
              className={cn(
                'flex items-start justify-between gap-2 rounded-xl border p-3 text-left transition',
                active ? 'border-brand bg-brand/10' : 'border-border hover:bg-elevated',
              )}
            >
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{o.label}</span>
                <span className="block text-xs text-muted">{o.desc}</span>
              </span>
              {active && <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-text" />}
            </button>
          );
        })}
      </div>
      {notSaved && (
        <p role="alert" className="mt-3 text-xs text-danger">{t('displayComfort.couldNotSaveChoice')}</p>
      )}
    </section>
  );
}
