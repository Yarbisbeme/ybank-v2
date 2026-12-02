import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  ArrowRight,
  ArrowRightLeft,
  Coins,
  CreditCard,
  Eye,
  KeyRound,
  Landmark,
  Mail,
  PieChart,
  Receipt,
  Sparkles,
} from 'lucide-react';
import { LICENSE_LABEL, SOURCE_CODE_URL } from '@/shared/config/app';
import { Money, YMark } from '@/components/atoms';
import { MoveRow } from '@/components/organisms';
import { LandingCardDesigner } from './LandingCardDesigner';
import { LandingHero } from './LandingHero';
import { sampleMoves } from './landing-samples';

/** What YBank does today: only features verified end to end (E2E suite, doc 07). */
const FEATURES = [
  { icon: Receipt, key: 'cents' },
  { icon: Coins, key: 'currencies' },
  { icon: CreditCard, key: 'credit' },
  { icon: ArrowRightLeft, key: 'tax' },
  { icon: PieChart, key: 'month' },
] as const;

const TRUST = [
  { icon: Landmark, key: 'notBank' },
  { icon: KeyRound, key: 'noPassword' },
  { icon: Eye, key: 'private' },
  { icon: Sparkles, key: 'free' },
] as const;

const SAMPLE_CREDIT_USED_PCT = 22;

/**
 * Public landing page, built as scenes rather than sections: each one shows a
 * part of the real product with a few words, in the app's own visual language
 * (colour washes that follow the card, the 3D stack, big type). Speaks first to
 * a friend in the Dominican Republic. Signed-in visitors never see it
 * (route-gate sends them to Inicio).
 */
export function LandingTemplate() {
  const t = useTranslations('landing');
  const tFooter = useTranslations('footer');
  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col overflow-x-hidden">
      <header className="sticky top-0 z-sticky bg-canvas border-b border-line">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-6 lg:px-8">
          <Link
            href="/"
            aria-label={t('home')}
            className="inline-flex items-center rounded-control focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            <YMark lockup size={28} />
          </Link>
          <nav aria-label={t('access')}>
            <Link
              href="/sign-in"
              className="inline-flex h-10 items-center rounded-control px-3 body-strong text-ink transition-[background-color,scale] duration-150 hover:bg-surface-sunk motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {t('signIn')}
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        <LandingHero />

        {/* Scene: your month, with the real list and amounts. */}
        <section aria-label={t('month.title')}>
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
            <div className="flex flex-col gap-4">
              <span className="self-start label rounded-chip border border-line-strong bg-surface px-2.5 py-0.5 text-ink-2">
                {t('month.example')}
              </span>
              <h2 className="title-l text-ink">{t('month.title')}</h2>
              <div className="flex flex-col gap-1 pt-2">
                <Money value={48250} currency="DOP" size="hero" className="whitespace-nowrap" />
                <p className="title-s text-ink tabular-nums">
                  + <Money value={1200} currency="USD" size="amount" />
                </p>
              </div>
              <div className="flex flex-col gap-2 max-w-sm pt-2">
                <div className="flex items-baseline justify-between body text-ink">
                  <span>{t('month.creditUsed')}</span>
                  <span className="body-strong tabular-nums">{SAMPLE_CREDIT_USED_PCT}%</span>
                </div>
                <div className="h-2 rounded-chip bg-surface-sunk border border-line overflow-hidden" aria-hidden>
                  <div className="h-full bg-credit" style={{ width: `${SAMPLE_CREDIT_USED_PCT}%` }} />
                </div>
              </div>
            </div>

            <div className="flex flex-col">
              {sampleMoves((key) => t(`samples.${key}`)).map((move) => (
                <MoveRow key={move.id} transaction={move} activeAccountId="sample-nomina" />
              ))}
            </div>
          </div>
        </section>

        <LandingCardDesigner />

        {/* What it does today, in a few words each; the rest, honestly labelled. */}
        <section aria-label={t('features.region')}>
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 flex flex-col gap-8">
            <h2 className="title-l text-ink">{t('features.title')}</h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-0 sm:gap-y-6">
              {FEATURES.map(({ icon: Icon, key }) => (
                <li
                  key={key}
                  className="border-t border-line pt-4 pb-4 sm:pb-0 flex items-start gap-3 title-s text-ink"
                >
                  <Icon size={20} strokeWidth={2} className="mt-0.5 shrink-0 text-ink-2" aria-hidden />
                  <span>{t(`features.${key}`)}</span>
                </li>
              ))}
              <li className="border-t border-line pt-4 pb-4 sm:pb-0 flex items-start gap-3 title-s text-ink">
                <Mail size={20} strokeWidth={2} className="mt-0.5 shrink-0 text-ink-2" aria-hidden />
                <span className="flex flex-col gap-1.5">
                  <span className="self-start label rounded-chip border border-line-strong bg-surface px-2 py-0.5 text-ink-2">
                    {t('features.soon')}
                  </span>
                  <span>{t('features.emails')}</span>
                </span>
              </li>
            </ul>
          </div>
        </section>

        {/* Trust is the first objection with money: four plain answers. */}
        <section aria-label={t('trust.region')} className="ink-band border-t">
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 flex flex-col gap-10">
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {TRUST.map(({ icon: Icon, key }) => (
                <li key={key} className="flex flex-col gap-3">
                  <Icon size={26} strokeWidth={2} aria-hidden />
                  <span className="title-s">{t(`trust.${key}`)}</span>
                </li>
              ))}
            </ul>
            <Link
              href="/sign-up"
              className="self-start inline-flex h-12 items-center justify-center gap-2 rounded-control bg-action px-6 body-strong text-action-ink transition-[background-color,scale] duration-150 hover:bg-action-hover motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              <span>{t('signUpFree')}</span>
              <ArrowRight size={18} strokeWidth={2} />
            </Link>
          </div>
        </section>
      </main>

      <footer className="ink-band ink-band-muted border-t ink-band-border">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-4 px-5 sm:px-6 lg:px-8 py-6 body">
          <p>© 2026 YBank</p>
          <div className="flex flex-wrap items-center justify-center gap-5">
            <Link href="/sign-in" className="hover:text-current hover:underline underline-offset-4 transition-colors">
              {t('signIn')}
            </Link>
            <Link href="/sign-up" className="hover:text-current hover:underline underline-offset-4 transition-colors">
              {t('signUp')}
            </Link>
            <a
              href={SOURCE_CODE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-current hover:underline underline-offset-4 transition-colors"
            >
              {tFooter('sourceCode')} · {LICENSE_LABEL}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
