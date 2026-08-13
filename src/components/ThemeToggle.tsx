'use client';

import { useI18n } from '@/lib/i18n/provider';
import { useTheme } from '@/lib/theme/provider';
import type { ThemeChoice } from '@/lib/theme/store';
import type { Key } from '@/lib/i18n/dict';

/**
 * Light / dark / follow-the-device, as a segmented control.
 *
 * Three options rather than a two-state switch. A switch has to answer "what does off mean?"
 * and the honest answer here is that neither light nor dark is the app's resting state — the
 * device's preference is. Once a user flips a two-state switch there is no way back to
 * "whatever my phone is doing", which is what most people actually want.
 *
 * The same shape as the language control it sits beside, because they are the same kind of
 * decision and should not look like two different mechanisms.
 */
const OPTIONS: Array<{ id: ThemeChoice; label: Key; icon: React.ReactNode }> = [
  {
    id: 'system',
    label: 'themeSystem',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-4">
        <rect x="2.5" y="4" width="19" height="12.5" rx="2" />
        <path d="M8.5 20h7" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'light',
    label: 'themeLight',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-4">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4"
              strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'dark',
    label: 'themeDark',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-4">
        <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" strokeLinejoin="round" />
      </svg>
    ),
  },
];

export function ThemeToggle({
  className = '',
  /**
   * Icons only.
   *
   * The labels used to appear at `sm:` and up, which is a *viewport* breakpoint being
   * asked to answer a question about the *container*. In the 264px sidebar at desktop
   * width that resolved to "show them", and three Nepali words overflowed the rail and
   * clipped the first option. Narrow containers pass `compact` and rely on the title
   * attribute, which is what the labels were backing up anyway.
   */
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();

  return (
    <div
      role="group"
      aria-label={t('settingTheme')}
      className={`flex rounded-chip bg-paper-inset p-1 ${className}`}
    >
      {OPTIONS.map((option) => {
        const selected = theme === option.id;
        return (
          <button
            key={option.id}
            type="button"
            onClick={() => setTheme(option.id)}
            aria-pressed={selected}
            title={t(option.label)}
            aria-label={compact ? t(option.label) : undefined}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-chip px-2.5 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500 ${
              selected
                ? 'bg-paper-0 text-ink-900 shadow-low'
                : 'text-ink-500 hover:text-ink-700'
            }`}
          >
            <span aria-hidden="true">{option.icon}</span>
            {/* The label is the affordance where there is room and the title where there
                isn't — three icons alone are guessable, three icons with words are not. */}
            {!compact && <span className="hidden sm:inline">{t(option.label)}</span>}
          </button>
        );
      })}
    </div>
  );
}
