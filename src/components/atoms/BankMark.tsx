'use client';

import { useState } from 'react';
import Image from 'next/image';
import { cn } from '@/lib/utils';
import { bankMonogram } from '@/lib/bank-emails';
import { resolveCardHex } from '@/components/organisms/y-card';

export interface BankMarkProps {
  name: string;
  logoUrl?: string | null;
  brandColor?: string | null;
  textTheme?: 'light' | 'dark';
  code?: string;
  size?: 'xs' | 'sm' | 'md';
  muted?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BankMarkProps['size']>, string> = {
  xs: 'h-5 w-5 p-0.5 rounded-chip',
  sm: 'h-7 w-7 p-1 rounded-control',
  md: 'h-8 w-8 p-1 rounded-control',
};

const ICON_PX: Record<NonNullable<BankMarkProps['size']>, number> = {
  xs: 16,
  sm: 20,
  md: 24,
};

/**
 * Institution logo badge backed by its real brand color, with grayscale muted state and offline
 * monogram fallback respecting brand luminance.
 */
export function BankMark({
  name,
  logoUrl,
  brandColor,
  textTheme = 'light',
  code,
  size = 'sm',
  muted = false,
  className,
}: BankMarkProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(logoUrl && failedUrl !== logoUrl);
  const monogram = code ?? bankMonogram(name);

  return (
    <span
      aria-hidden="true"
      style={{
        backgroundColor: muted ? undefined : resolveCardHex(brandColor),
      }}
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden transition-[background-color,opacity,filter] duration-150',
        SIZE_CLASSES[size],
        muted && 'border border-line bg-surface-sunk dark:bg-surface-raised',
        className,
      )}
    >
      {showImage && logoUrl ? (
        <Image
          src={logoUrl}
          alt=""
          width={ICON_PX[size]}
          height={ICON_PX[size]}
          unoptimized
          onError={() => setFailedUrl(logoUrl)}
          className={cn(
            'h-full w-full object-contain',
            muted && 'grayscale opacity-55',
          )}
        />
      ) : (
        <span
          className={cn(
            'font-mono font-semibold leading-none tracking-tight select-none',
            size === 'xs' ? 'nav' : 'label',
            muted
              ? 'text-ink-2'
              : textTheme === 'dark'
                ? 'text-lime-ink'
                : 'text-white',
          )}
        >
          {monogram}
        </span>
      )}
    </span>
  );
}
