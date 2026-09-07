import { useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { applyTheme, readTheme, type ThemeName } from '../lib/theme.js';

/**
 * The header's light/dark switch.
 *
 * A first-class control rather than a menu item, because the light palette
 * shipped with the Phase 0 tokens and nothing in the app could reach it — half
 * a design system was dead code. A student reading in a bright lab should not
 * have to find a setting to fix that.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeName>(() => readTheme());

  const toggle = (): void => {
    const next: ThemeName = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    setTheme(next);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
      title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
      className="press inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-pill text-ink-muted transition-colors hover:bg-well hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {theme === 'dark' ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}
    </button>
  );
}
