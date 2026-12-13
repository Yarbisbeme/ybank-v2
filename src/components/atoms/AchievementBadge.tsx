import { cn } from '@/lib/utils';

export interface AchievementBadgeProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, 'children'> {
  /** Text, or text with a short form for narrow spaces. */
  label: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}

/** Static achievement badge; exclusive surface for the --lime accent token. */
export function AchievementBadge({
  label,
  icon,
  className,
  ...rest
}: AchievementBadgeProps) {
  return (
    <span
      {...rest}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-chip bg-lime text-lime-ink px-2 py-0.5 label',
        className,
      )}
    >
      {icon ? <span className="shrink-0 inline-flex">{icon}</span> : null}
      <span>{label}</span>
    </span>
  );
}
