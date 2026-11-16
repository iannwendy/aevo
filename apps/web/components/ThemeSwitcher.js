'use client';

import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { Sun, Moon, Monitor } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { runThemeViewTransition } from '../lib/view-transition';

const THEME_OPTIONS = [
  { value: 'light', labelKey: 'header.themeLight', Icon: Sun },
  { value: 'dark', labelKey: 'header.themeDark', Icon: Moon },
  { value: 'system', labelKey: 'header.themeSystem', Icon: Monitor },
];

export function ThemeSwitcher({ className = '', compact = false, fullWidth = false }) {
  const { theme, setTheme } = useTheme();
  const { t } = useI18n();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // AEVO default rule: Light Mode is the default when no prior selection exists.
  const activeTheme = mounted ? theme || 'light' : 'light';
  const activeIndex = Math.max(
    0,
    THEME_OPTIONS.findIndex((opt) => opt.value === activeTheme)
  );

  return (
    <fieldset
      role="group"
      aria-label={t('header.themeSwitcherAria')}
      data-testid="theme-switcher"
      className={`relative grid grid-cols-3 ${
        fullWidth ? 'w-full' : 'inline-grid'
      } rounded-xl border border-border bg-canvas p-1 m-0 min-w-0 ${className}`}
    >
      <span
        aria-hidden="true"
        data-testid="theme-sliding-pill"
        className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-lg bg-primary shadow-xs transition-transform duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ transform: `translate3d(${activeIndex * 100}%, 0, 0)` }}
      />
      {THEME_OPTIONS.map(({ value, labelKey, Icon }) => {
        const isSelected = activeTheme === value;
        const label = t(labelKey);
        return (
          <button
            key={value}
            type="button"
            aria-pressed={isSelected}
            aria-label={label}
            title={label}
            data-testid={`theme-btn-${value}`}
            onClick={(e) => {
              if (activeTheme === value) return;
              runThemeViewTransition(e, () => setTheme(value));
            }}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-medium tracking-wider transition-gpu duration-200 active:scale-95 focus-ring ${
              isSelected
                ? 'text-primary-foreground'
                : 'text-secondary hover:text-ink'
            }`}
          >
            <Icon
              size={13}
              aria-hidden="true"
              className={`transition-transform duration-200 ${isSelected ? 'scale-110' : ''}`}
            />
            <span className={compact ? 'sr-only' : fullWidth ? 'inline' : 'hidden sm:inline'}>
              {label}
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}

export default ThemeSwitcher;
