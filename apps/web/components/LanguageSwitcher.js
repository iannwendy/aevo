'use client';

import { useI18n } from '../lib/i18n';

export default function LanguageSwitcher({ className = '', fullWidth = false }) {
  const { locale, setLocale, t } = useI18n();
  const activeIndex = locale === 'vi' ? 1 : 0;

  return (
    <div
      role="group"
      aria-label={t('header.languageSwitcherAria')}
      data-testid="language-switcher"
      className={`relative grid grid-cols-2 ${
        fullWidth ? 'w-full' : 'inline-grid'
      } rounded-xl border border-border bg-canvas p-1 ${className}`}
    >
      <span
        aria-hidden="true"
        data-testid="lang-sliding-pill"
        className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/2)] rounded-lg bg-primary shadow-xs transition-transform duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ transform: `translate3d(${activeIndex * 100}%, 0, 0)` }}
      />
      <button
        type="button"
        onClick={() => setLocale('en')}
        aria-pressed={locale === 'en'}
        data-testid="lang-btn-en"
        className={`relative z-10 inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-medium tracking-wider transition-gpu duration-200 active:scale-95 focus-ring ${
          locale === 'en'
            ? 'text-primary-foreground'
            : 'text-secondary hover:text-ink'
        }`}
      >ENG</button>
      <button
        type="button"
        onClick={() => setLocale('vi')}
        aria-pressed={locale === 'vi'}
        data-testid="lang-btn-vi"
        className={`relative z-10 inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-medium tracking-wider transition-gpu duration-200 active:scale-95 focus-ring ${
          locale === 'vi'
            ? 'text-primary-foreground'
            : 'text-secondary hover:text-ink'
        }`}
      >VIE</button>
    </div>
  );
}
