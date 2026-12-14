'use client';

/// <reference types="react/canary" />
import { ViewTransition, useState } from 'react';
import { usePathname } from 'next/navigation';
import { navDirection } from '@/components/organisms/nav-items';

/**
 * Animates the page content when the route changes, so a navigation reads as a
 * move instead of an abrupt swap. The shell (sidebar, navbar) stays still to
 * keep the user's bearings.
 *
 * Keyed by pathname only: query-string changes on the same page (for example
 * ?accountId= while swiping cards on /accounts) are updates, and update="none"
 * keeps them from animating the whole page.
 *
 * Between the main routes the entering page also carries the direction of the
 * move along the bottom bar (y2-page-forward / y2-page-back), so on phones it
 * comes in from the side of the tab that was tapped. Elsewhere it rises as before.
 *
 * Uses the browser View Transitions API through React; where it is unsupported
 * the page simply swaps as before.
 */
export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  // The route before this one, kept with the current one so a change can tell where it came from.
  const [route, setRoute] = useState({ current: pathname, previous: pathname });
  if (route.current !== pathname) {
    setRoute({ current: pathname, previous: route.current });
  }
  const direction = navDirection(route.previous, route.current);

  return (
    <ViewTransition
      key={pathname}
      enter={direction ? `y2-page-enter y2-page-${direction}` : 'y2-page-enter'}
      exit="y2-page-exit"
      update="none"
      default="none"
    >
      {children}
    </ViewTransition>
  );
}
