import { useLayoutEffect, useRef } from 'react';

/**
 * Grows a textarea with its text, between its CSS min and max heights. Measured by hand because
 * `field-sizing: content` is missing in browsers YBank still serves.
 */
export function useAutoHeight<T extends HTMLTextAreaElement>(value: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      const borders = el.offsetHeight - el.clientHeight;
      el.style.height = `${el.scrollHeight + borders}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [value]);
  return ref;
}
