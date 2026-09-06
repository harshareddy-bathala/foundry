// Light/dark, remembered per browser.
//
// The light palette has existed in theme.css since Phase 0 and nothing could
// reach it — there was no toggle anywhere in the app, so half the design
// system was dead code. The prototype puts the switch in the user menu, so
// that is where it goes.

const STORAGE_KEY = 'retry.theme';

export type ThemeName = 'dark' | 'light';

/** Dark is the product's default; only an explicit choice moves off it. */
export function readTheme(): ThemeName {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    // Private mode, or storage blocked. A theme is not worth an exception.
    return 'dark';
  }
}

export function applyTheme(theme: ThemeName): void {
  // theme.css keys light off `[data-theme='light']` and treats its absence as
  // dark, so the attribute is removed rather than set to 'dark'.
  if (theme === 'light') document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Non-fatal: the theme simply will not survive a reload.
  }
}
