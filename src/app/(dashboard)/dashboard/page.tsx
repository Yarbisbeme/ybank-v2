'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import AccountCarousel from '@/components/accounts/AccountCarousel';
import CreditHealthBento from '@/components/dashboard/CreditHealthBento';
import MonthlyCategoryBreakdown from '@/components/dashboard/MonthlyCategoryBreakdown';
import HeroBalance from '@/components/dashboard/NetWorth/HeroBalance';
import ClientTransactionTable from '@/components/Transactions/ClientTransactionTable';

export default function DashboardPage() {
  const t = useTranslations('home');
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-0 lg:gap-6 items-stretch">
      <div data-tour="hero-balance" className="order-1 lg:order-1 lg:col-span-8">
        <HeroBalance />
      </div>

      <div className="order-3 lg:order-2 lg:col-span-4">
        <CreditHealthBento />
      </div>

      <div className="order-2 lg:order-3 lg:col-span-12">
        <AccountCarousel showFooterSummary={false} showArrows={false} quietAddAction />
      </div>

      <div className="order-4 lg:order-4 lg:col-span-5">
        <MonthlyCategoryBreakdown />
      </div>

      <section
        aria-label={t('recentActivity')}
        className="order-5 lg:order-5 lg:col-span-7 py-5 lg:py-0 flex flex-col gap-3"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="title text-ink">{t('recentActivity')}</h2>
          <Link
            href="/transactions"
            className="small text-ink-2 hover:text-ink transition-colors inline-flex items-center gap-1 whitespace-nowrap"
          >
            <span>{t('seeAll')}</span>
            <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
          </Link>
        </div>
        <ClientTransactionTable fixedLimit={5} bare showAccountName />
      </section>
    </div>
  );
}
