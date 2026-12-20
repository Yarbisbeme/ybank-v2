'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { TOUCH_AREA } from '@/components/atoms';
import AccountCarousel from '@/components/accounts/AccountCarousel';
import CreditHealthBento from '@/components/dashboard/CreditHealthBento';
import CreditRail from '@/components/dashboard/CreditRail';
import { GettingStarted } from '@/components/dashboard/GettingStarted';
import MonthlyCategoryBreakdown from '@/components/dashboard/MonthlyCategoryBreakdown';
import HeroBalance from '@/components/dashboard/NetWorth/HeroBalance';
import PendingReviewPreview from '@/components/dashboard/PendingReviewPreview';
import PendingReviewRow from '@/components/dashboard/PendingReviewRow';
import SavingsGoal from '@/components/dashboard/SavingsGoal';
import ClientTransactionTable from '@/components/Transactions/ClientTransactionTable';
import { useGettingStartedGuiding } from '@/hooks/useGettingStarted';

/**
 * Inicio, in three bands that answer "how am I doing?":
 * 1. What I have: the total and the cards (desktop: one block tinted by the card in focus).
 *    Then, while the person is starting, "Primeros pasos" (gone once done or hidden).
 *    While it has steps left it is Inicio's only invitation: adding a card, setting a goal and
 *    adding a movement wait, and fade in once it is done or hidden (owner 2026-12-17).
 *    Phones put the quiet credit row between the total and the cards, and a "Por revisar" row
 *    under the cards when bank emails are waiting.
 * 2. How I'm doing: the month's savings against the goal and its spending (left) and what asks for attention (right: credit, then to review).
 * 3. What happened: recent activity.
 * Phones read in another order (owner approved the mockup on 2026-12-19): the cards, the month,
 * recent activity, and the savings goal last. The two columns let their children into the page's
 * column there (display: contents) and the goal goes to the end with order, so tablet and desktop
 * keep their layout as is.
 */
export default function DashboardPage() {
  const t = useTranslations('home');
  const guiding = useGettingStartedGuiding();
  return (
    <div className="flex flex-col md:gap-8 lg:gap-10">
      <AccountCarousel
        showFooterSummary={false}
        showArrows={false}
        quietAddAction
        lead={
          <div data-tour="hero-balance">
            <HeroBalance />
          </div>
        }
        between={
          <div className="md:hidden">
            <CreditHealthBento />
          </div>
        }
      />

      {/* Phones: what came from the bank and waits, in one row that opens the inbox. */}
      <PendingReviewRow />

      <GettingStarted />

      <div className="max-md:contents md:grid md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] md:gap-8 lg:gap-10">
        <div className="max-md:contents flex flex-col md:gap-8">
          {/* Phones: last, under recent activity, with the line above it and none below. */}
          <div
            data-testid="home-savings-slot"
            className="max-md:order-last max-md:border-t max-md:border-line max-md:[&>section]:border-b-0"
          >
            <SavingsGoal />
          </div>
          <MonthlyCategoryBreakdown />
        </div>
        <div className="hidden md:flex md:flex-col md:gap-8 md:border-l md:border-line md:pl-8 lg:pl-10">
          <CreditRail />
          <PendingReviewPreview />
        </div>
      </div>

      <section
        aria-label={t('recentActivity')}
        className="py-5 md:py-0 flex flex-col gap-3"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="title text-ink">{t('recentActivity')}</h2>
          <Link
            href="/transactions"
            data-testid="dashboard-see-all"
            className={`${TOUCH_AREA} relative small text-ink-2 hover:text-ink transition-colors inline-flex items-center gap-1 whitespace-nowrap`}
          >
            <span>{t('seeAll')}</span>
            <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
          </Link>
        </div>
        <ClientTransactionTable fixedLimit={5} bare showAccountName quietEmpty={guiding} />
      </section>
    </div>
  );
}
