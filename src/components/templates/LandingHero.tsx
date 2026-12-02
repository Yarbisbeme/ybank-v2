'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { CardStack, hexToWash } from '@/components/organisms';
import { sampleAccounts } from './landing-samples';

/** Stronger than the app's tonal wash: here the colour is the whole first impression. */
const HERO_WASH_ALPHA = 0.22;

const ctaPrimary =
  'inline-flex h-12 items-center justify-center gap-2 rounded-control bg-action px-6 body-strong text-action-ink transition-[background-color,scale] duration-150 hover:bg-action-hover motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2';
const ctaSecondary =
  'inline-flex h-12 items-center justify-center rounded-control px-4 body-strong text-ink transition-[background-color,scale] duration-150 hover:bg-surface-sunk motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2';

/**
 * Full-bleed first screen, tinted by the card in front, like the app. The stack
 * is the real one: swipe or use the arrows; hold a card on touch to inspect it.
 */
export function LandingHero() {
  const t = useTranslations('landing');
  const SAMPLE_ACCOUNTS = sampleAccounts((key) => t(`samples.${key}`));
  const [activeId, setActiveId] = useState(SAMPLE_ACCOUNTS[0].id);
  const stackProps = {
    accounts: SAMPLE_ACCOUNTS,
    activeAccountId: activeId,
    onSelectAccount: (acc: (typeof SAMPLE_ACCOUNTS)[number]) => setActiveId(acc.id),
    bare: true,
  };
  const active = SAMPLE_ACCOUNTS.find((acc) => acc.id === activeId) ?? SAMPLE_ACCOUNTS[0];

  return (
    <section
      aria-label={t('hero.region')}
      style={{ backgroundColor: hexToWash(active.color, HERO_WASH_ALPHA) }}
      className="transition-colors duration-500"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 pt-10 pb-14 sm:pt-16 sm:pb-20 grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-6 items-center">
        <div className="flex flex-col gap-5">
          <h1 className="display text-ink">{t('hero.title')}</h1>
          <p className="title-s text-ink max-w-md">
            {t('hero.body')}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Link href="/sign-up" className={ctaPrimary}>
              <span>{t('signUpFree')}</span>
              <ArrowRight size={18} strokeWidth={2} />
            </Link>
            <Link href="/sign-in" className={ctaSecondary}>
              {t('haveAccount')}
            </Link>
          </div>
        </div>

        <div className="flex flex-col items-center gap-2">
          {/* One stack per layout, shown by CSS (as in Cuentas): a width chosen in JS
              changed after hydration and the cards slid on load. */}
          <div className="w-full max-w-md md:hidden">
            <CardStack {...stackProps} />
          </div>
          <div className="w-full max-w-xl hidden md:block">
            <CardStack {...stackProps} cardWidth={380} />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="label rounded-chip border border-line-strong bg-surface px-2.5 py-0.5 text-ink-2">
              {t('month.example')}
            </span>
            <p className="body text-ink">
              <span className="hidden [@media(hover:hover)]:inline">{t('hero.swipe')}</span>
              <span className="[@media(hover:hover)]:hidden">{t('hero.swipeTouch')}</span>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
