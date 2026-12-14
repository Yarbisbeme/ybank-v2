import { forwardRef } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// On touch screens the button keeps its drawn size but takes taps in a 44 px square around
// it (::before), so 32-40 px buttons are still easy to hit with a thumb.
const TOUCH_AREA =
  "pointer-coarse:before:absolute pointer-coarse:before:content-[''] pointer-coarse:before:left-1/2 pointer-coarse:before:top-1/2 pointer-coarse:before:size-11 pointer-coarse:before:-translate-x-1/2 pointer-coarse:before:-translate-y-1/2";

const iconButtonVariants = cva(
  'relative inline-flex items-center justify-center shrink-0 rounded-control transition-[color,background-color,border-color,opacity,scale] duration-150 motion-safe:enabled:active:scale-[0.97] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
  {
    variants: {
      variant: {
        ghost: 'bg-transparent text-ink-2 hover:bg-surface-sunk hover:text-ink',
        surface: 'bg-surface text-ink border border-line-strong hover:bg-surface-sunk',
        primary: 'bg-action text-action-ink hover:bg-action-press',
        danger: 'bg-transparent text-ink-2 hover:bg-surface-sunk hover:text-debit',
      },
      size: {
        sm: 'h-8 w-8',
        md: 'h-9 w-9',
        lg: 'h-10 w-10',
      },
    },
    defaultVariants: {
      variant: 'ghost',
      size: 'md',
    },
  },
);

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'>,
    VariantProps<typeof iconButtonVariants> {
  'aria-label': string;
}

/** Accessible icon-only button; requires an explicit aria-label. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, variant, size, type = 'button', children, ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(iconButtonVariants({ variant, size }), TOUCH_AREA, className)}
        {...props}
      >
        {children}
      </button>
    );
  },
);

IconButton.displayName = 'IconButton';
