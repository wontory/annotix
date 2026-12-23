import { useLayoutEffect } from 'react';
import type { ReactNode } from 'react';

export type Theme = 'light' | 'dark';

/**
 * Applies a theme to the whole document, so portalled layers (menus, dialogs) get it too.
 * `color-scheme` makes what the tokens do not paint (native scrollbars, caret, autofill)
 * follow it as well.
 */
export function ThemeProvider({ theme, children }: { theme: Theme; children?: ReactNode }) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.pandaTheme = theme;
    root.style.colorScheme = theme;
  }, [theme]);
  return children;
}
