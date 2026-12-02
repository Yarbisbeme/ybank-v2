'use client';

/// <reference types="react/canary" />
import { ViewTransition } from 'react';

/** Name shared by the same account's card on every screen, for the view transition. */
export function sharedCardName(accountId: string): string {
  return `y2-card-${accountId}`;
}

/**
 * Lets an account card move between screens as the same object. React pairs a
 * named card leaving the old screen with one of the same name entering the new
 * screen and morphs it; without a name, or without a partner, nothing animates.
 *
 * Mount `<ViewTransition>` only while `accountId` is active and key by `name`:
 * React 19 only untracks named ViewTransitions on unmount/hide, not when `name`
 * changes in place to `undefined` or another account id.
 */
export function SharedCard({
  accountId,
  children,
}: {
  /** Account whose card this is when it should take part; null otherwise. */
  accountId: string | null;
  children: React.ReactNode;
}) {
  if (!accountId) {
    return <>{children}</>;
  }

  const name = sharedCardName(accountId);
  return (
    <ViewTransition
      key={name}
      name={name}
      share="y2-card-share"
      default="none"
    >
      {children}
    </ViewTransition>
  );
}
