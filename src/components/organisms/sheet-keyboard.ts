'use client';

import { useSyncExternalStore } from 'react';

/** Below this the visual viewport only lost a browser bar, not room to a keyboard. */
const KEYBOARD_MIN_PX = 120;

/**
 * How much of the bottom of the screen the on-screen keyboard covers. Android Chrome and iOS
 * Safari lay the keyboard over the page and shrink only the visual viewport, so a sheet pinned to
 * the bottom of the window stays under the keyboard. 0 when there is no keyboard.
 */
export function keyboardInset(view: { innerHeight: number; height: number; offsetTop: number }): number {
  const covered = Math.round(view.innerHeight - view.height - view.offsetTop);
  return covered >= KEYBOARD_MIN_PX ? covered : 0;
}

function subscribe(onChange: () => void) {
  const view = window.visualViewport;
  if (!view) return () => {};
  view.addEventListener('resize', onChange);
  view.addEventListener('scroll', onChange);
  return () => {
    view.removeEventListener('resize', onChange);
    view.removeEventListener('scroll', onChange);
  };
}

/** "inset:room" as a string, so React can compare two reads by value. */
function snapshot(): string {
  const view = window.visualViewport;
  if (!view) return '0:';
  const inset = keyboardInset({ innerHeight: window.innerHeight, height: view.height, offsetTop: view.offsetTop });
  return inset > 0 ? `${inset}:${Math.round(view.height)}` : '0:';
}

const serverSnapshot = () => '0:';
const quietSubscribe = () => () => {};

/**
 * The keyboard's height and the room left above it while `active`, read from the visual viewport.
 * Null room when there is no keyboard (or no visual viewport): the sheet keeps its usual size.
 */
export function useKeyboardRoom(active: boolean): { inset: number; room: number | null } {
  const value = useSyncExternalStore(active ? subscribe : quietSubscribe, active ? snapshot : serverSnapshot, serverSnapshot);
  const [inset, room] = value.split(':');
  return { inset: Number(inset), room: room ? Number(room) : null };
}
