import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

export interface SampleTagProps {
  className?: string;
}

/**
 * Marks made-up amounts on the public pages, so nobody reads a sample balance as their own
 * (audit, «Pulido» 9). Quiet on purpose: it labels, it does not compete with the sample.
 */
export function SampleTag({ className }: SampleTagProps) {
  const t = useTranslations('common');
  return (
    <span
      data-testid="sample-tag"
      className={cn(
        'inline-flex h-6 shrink-0 items-center rounded-chip border border-line bg-surface px-2 caption text-ink-2',
        className,
      )}
    >
      {t('example')}
    </span>
  );
}
