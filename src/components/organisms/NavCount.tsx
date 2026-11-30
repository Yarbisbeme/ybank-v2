import { cn } from '@/lib/utils';

/**
 * Small count next to a navigation item for things waiting for the person (bank emails to
 * review). Nothing when there is nothing to do; `pending` is the "needs attention" colour.
 */
export function NavCount({ count, className }: { count?: number; className?: string }) {
  if (!count || count <= 0) return null;
  return (
    <span
      data-nav-count
      aria-label={`${count} por revisar`}
      className={cn(
        'nav font-semibold tabular-nums rounded-chip bg-pending text-white px-1.5 min-w-5 h-5 inline-flex items-center justify-center',
        className,
      )}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}
