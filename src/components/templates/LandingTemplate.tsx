import Link from 'next/link';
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
import { LICENSE_LABEL, SOURCE_CODE_LABEL, SOURCE_CODE_URL } from '@/shared/config/app';
import { Money, YMark } from '@/components/atoms';
import { MoveRow } from '@/components/organisms';
import { LandingCardDesigner } from './LandingCardDesigner';
import { LandingHero } from './LandingHero';
import { SAMPLE_MOVES } from './landing-samples';

/** What YBank does today: only features verified end to end (E2E suite, doc 07). */
const FEATURES = [
  { icon: Receipt, label: 'Saldos al centavo' },
  { icon: Coins, label: 'Pesos y dólares' },
  { icon: CreditCard, label: 'Crédito sin sorpresas' },
  { icon: ArrowRightLeft, label: 'Impuesto DGII ya calculado' },
  { icon: PieChart, label: 'Tu mes completo' },
];

const TRUST = [
  { icon: Landmark, label: 'No es un banco' },
  { icon: KeyRound, label: 'No pide la clave de tu banco' },
  { icon: Eye, label: 'Tus datos, solo tuyos' },
  { icon: Sparkles, label: 'Gratis y de código abierto' },
];

const SAMPLE_CREDIT_USED_PCT = 22;

/**
 * Public landing page, built as scenes rather than sections: each one shows a
 * part of the real product with a few words, in the app's own visual language
 * (colour washes that follow the card, the 3D stack, big type). Speaks first to
 * a friend in the Dominican Republic. Signed-in visitors never see it
 * (route-gate sends them to Inicio).
 */
export function LandingTemplate() {
  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col overflow-x-hidden">
      <header className="sticky top-0 z-sticky bg-canvas/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-6 lg:px-8">
          <Link
            href="/"
            aria-label="YBank Inicio"
            className="inline-flex items-center rounded-control focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            <YMark lockup size={28} />
          </Link>
          <nav aria-label="Acceso">
            <Link
              href="/sign-in"
              className="inline-flex h-10 items-center rounded-control px-3 body-strong text-ink transition-[background-color,scale] duration-150 hover:bg-black/5 motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              Iniciar sesión
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        <LandingHero />

        {/* Scene: your month, with the real list and amounts. */}
        <section aria-label="Tu mes, al centavo">
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
            <div className="flex flex-col gap-4">
              <span className="self-start label rounded-chip bg-ink px-2.5 py-1 text-canvas">Ejemplo</span>
              <h2 className="title-l text-ink">Tu mes, al centavo</h2>
              <div className="flex flex-col gap-1 pt-2">
                <Money value={48250} currency="DOP" size="hero" className="whitespace-nowrap" />
                <p className="title-s text-ink tabular-nums">
                  + <Money value={1200} currency="USD" size="amount" />
                </p>
              </div>
              <div className="flex flex-col gap-2 max-w-sm pt-2">
                <div className="flex items-baseline justify-between body text-ink">
                  <span>Crédito usado</span>
                  <span className="body-strong tabular-nums">{SAMPLE_CREDIT_USED_PCT}%</span>
                </div>
                <div className="h-2 rounded-chip bg-black/10 overflow-hidden" aria-hidden>
                  <div className="h-full bg-credit" style={{ width: `${SAMPLE_CREDIT_USED_PCT}%` }} />
                </div>
              </div>
            </div>

            <div className="flex flex-col">
              {SAMPLE_MOVES.map((move) => (
                <MoveRow key={move.id} transaction={move} activeAccountId="sample-nomina" />
              ))}
            </div>
          </div>
        </section>

        <LandingCardDesigner />

        {/* What it does today, in a few words each; the rest, honestly labelled. */}
        <section aria-label="Qué hace YBank hoy">
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 flex flex-col gap-8">
            <h2 className="title-l text-ink">Lo que ya hace</h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-5">
              {FEATURES.map(({ icon: Icon, label }) => (
                <li key={label} className="flex items-center gap-3 title-s text-ink">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-action/10 text-action">
                    <Icon size={20} strokeWidth={2} aria-hidden />
                  </span>
                  {label}
                </li>
              ))}
              <li className="flex items-center gap-3 title-s text-ink">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/5 text-ink">
                  <Mail size={20} strokeWidth={2} aria-hidden />
                </span>
                <span className="flex flex-col">
                  <span className="label text-action">Próximamente</span>
                  <span>Desde los correos de tu banco</span>
                </span>
              </li>
            </ul>
          </div>
        </section>

        {/* Trust is the first objection with money: four plain answers. */}
        <section aria-label="Por qué puedes confiar" className="bg-ink text-canvas">
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 flex flex-col gap-10">
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {TRUST.map(({ icon: Icon, label }) => (
                <li key={label} className="flex flex-col gap-3">
                  <Icon size={26} strokeWidth={2} aria-hidden />
                  <span className="title-s">{label}</span>
                </li>
              ))}
            </ul>
            <Link
              href="/sign-up"
              className="self-start inline-flex h-12 items-center justify-center gap-2 rounded-control bg-canvas px-6 body-strong text-ink transition-[opacity,scale] duration-150 hover:opacity-90 motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-canvas focus-visible:outline-offset-2"
            >
              <span>Crear cuenta gratis</span>
              <ArrowRight size={18} strokeWidth={2} />
            </Link>
          </div>
        </section>
      </main>

      <footer className="bg-ink text-canvas/80 border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-4 px-5 sm:px-6 lg:px-8 py-6 body">
          <p>© 2026 YBank</p>
          <div className="flex flex-wrap items-center justify-center gap-5">
            <Link href="/sign-in" className="hover:text-canvas transition-colors">
              Iniciar sesión
            </Link>
            <Link href="/sign-up" className="hover:text-canvas transition-colors">
              Crear cuenta
            </Link>
            <a
              href={SOURCE_CODE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-canvas transition-colors"
            >
              {SOURCE_CODE_LABEL} · {LICENSE_LABEL}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
