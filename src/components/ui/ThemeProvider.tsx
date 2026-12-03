'use client';

import { useEffect, type ComponentProps } from 'react';
import { ThemeProvider as NextThemesProvider, useTheme } from '@teispace/next-themes';
import { resolveThemeColor } from '@/lib/theme-color';

function ThemeColorSync() {
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    if (resolvedTheme !== 'light' && resolvedTheme !== 'dark') {
      return;
    }

    const color = resolveThemeColor(resolvedTheme);
    document.documentElement.style.colorScheme = resolvedTheme;

    const syncMetas = () => {
      const metas = Array.from(
        document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'),
      );

      if (metas.length === 0) {
        const meta = document.createElement('meta');
        meta.name = 'theme-color';
        meta.content = color;
        document.head.appendChild(meta);
        return;
      }

      // Keep React/Next-managed meta nodes attached in <head> and update attributes idempotently.
      for (const meta of metas) {
        if (meta.hasAttribute('media')) {
          meta.removeAttribute('media');
        }
        if (meta.getAttribute('content') !== color) {
          meta.setAttribute('content', color);
        }
      }
    };

    syncMetas();

    const observer = new MutationObserver(syncMetas);
    observer.observe(document.head, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['content', 'media'],
    });

    return () => observer.disconnect();
  }, [resolvedTheme]);

  return null;
}

export function ThemeProvider({
  children,
  ...props
}: ComponentProps<typeof NextThemesProvider>) {
  return (
    <NextThemesProvider {...props}>
      <ThemeColorSync />
      {children}
    </NextThemesProvider>
  );
}
