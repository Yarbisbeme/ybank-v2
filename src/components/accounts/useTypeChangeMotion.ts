'use client';

import { useLayoutEffect, useRef } from 'react';

const EASE = 'cubic-bezier(.2,.8,.2,1)';
const DURATION = 250;

/**
 * Changing the account type changes which fields the editor shows (escenarios, "Cambio el tipo
 * mientras lleno el formulario"): the fields grow or fold to their new height in 250 ms and what
 * enters fades in. Only a type change the person makes animates (call capture() right before it);
 * opening the sheet, switching tabs or "reduce motion" leave everything in place.
 * Items that come and go carry data-motion-id.
 */
export function useTypeChangeMotion(type: string) {
  const ref = useRef<HTMLDivElement>(null);
  const before = useRef<{ height: number; ids: Set<string> } | null>(null);

  const capture = () => {
    const el = ref.current;
    if (!el) return;
    before.current = {
      height: el.getBoundingClientRect().height,
      ids: new Set(
        Array.from(el.querySelectorAll<HTMLElement>('[data-motion-id]')).map((n) => n.dataset.motionId ?? ''),
      ),
    };
  };

  useLayoutEffect(() => {
    const el = ref.current;
    const prev = before.current;
    before.current = null;
    if (!el || !prev || typeof el.animate !== 'function') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const next = el.getBoundingClientRect().height;
    if (Math.abs(next - prev.height) > 1) {
      const overflow = el.style.overflow;
      el.style.overflow = 'hidden';
      const grow = el.animate([{ height: `${prev.height}px` }, { height: `${next}px` }], {
        duration: DURATION,
        easing: EASE,
      });
      const restore = () => {
        el.style.overflow = overflow;
      };
      grow.onfinish = restore;
      grow.oncancel = restore;
    }
    el.querySelectorAll<HTMLElement>('[data-motion-id]').forEach((n) => {
      if (!prev.ids.has(n.dataset.motionId ?? '')) {
        n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION, easing: EASE });
      }
    });
  }, [type]);

  return { ref, capture };
}
