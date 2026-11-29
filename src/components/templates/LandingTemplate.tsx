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
import { HealthMeter, MoveRow, YCard, type MoveRowData } from '@/components/organisms';
import { LandingCardDesigner } from './LandingCardDesigner';

// Sample data for the demo section. Fictional and labelled "Ejemplo" on the page.
const SAMPLE_MOVES: MoveRowData[] = [
  {
    id: 'demo-1',
    type: 'expense',
    description: 'Supermercado',
    date: '2026-11-24',
    amount: 3420,
    account_id: 'demo-acc',
    category: { name: 'Alimentación', icon: 'mdi-cart' },
    account: { name: 'Ahorro principal', currency: 'DOP' },
  },
  {
    id: 'demo-2',
    type: 'income',
    description: 'Nómina quincenal',
    date: '2026-11-22',
    amount: 42500,
    account_id: 'demo-acc',
    category: { name: 'Salario', icon: 'mdi-cash' },
    account: { name: 'Ahorro principal', currency: 'DOP' },
  },
  {
    id: 'demo-3',
    type: 'expense',
    description: 'Café',
    date: '2026-11-21',
    amount: 385,
    account_id: 'demo-acc',
    category: { name: 'Cafetería', icon: 'mdi-food' },
    account: { name: 'Ahorro principal', currency: 'DOP' },
  },
  {
    id: 'demo-4',
    type: 'expense',
    description: 'Factura de luz',
    date: '2026-11-20',
    amount: 2150,
    account_id: 'demo-acc',
    category: { name: 'Servicios', icon: 'mdi-lightbulb' },
    account: { name: 'Ahorro principal', currency: 'DOP' },
  },
  {
    id: 'demo-5',
    type: 'expense',
    description: 'Gasolina',
    date: '2026-11-18',
    amount: 1800,
    account_id: 'demo-acc',
    category: { name: 'Transporte', icon: 'mdi-car' },
    account: { name: 'Ahorro principal', currency: 'DOP' },
  },
];

/**
 * What YBank does today. Only features verified end to end (E2E suite, doc 07);
 * anything else goes under "Próximamente" or is left out.
 */
const FEATURES = [
  {
    icon: Receipt,
    title: 'Gastos, ingresos y traspasos',
    text: 'Anota cada movimiento y tus saldos se actualizan al centavo.',
  },
  {
    icon: Coins,
    title: 'Pesos y dólares',
    text: 'Cuentas en DOP y en USD, cada una con su saldo en su moneda.',
  },
  {
    icon: CreditCard,
    title: 'Tarjetas de crédito sin sorpresas',
    text: 'Ve lo que te queda disponible, lo que debes y tu límite.',
  },
  {
    icon: ArrowRightLeft,
    title: 'El impuesto de la DGII, ya calculado',
    text: 'Los traspasos a terceros lo incluyen; entre tus propias cuentas, no.',
  },
  {
    icon: PieChart,
    title: 'Tu mes completo',
    text: 'Entradas, salidas y gastos del mes con todos tus movimientos.',
  },
];

const TRUST = [
  {
    icon: Landmark,
    title: 'YBank no es un banco',
    text: 'No guarda ni mueve tu dinero. Es tu libreta de cuentas, mejor organizada.',
  },
  {
    icon: KeyRound,
    title: 'No te pide la clave de tu banco',
    text: 'Tú anotas tus movimientos. Nunca te pediremos usuario ni contraseña de tu banco.',
  },
  {
    icon: Eye,
    title: 'Tus datos son solo tuyos',
    text: 'Cada cuenta la ve únicamente su dueño, y no vendemos ni mostramos anuncios.',
  },
  {
    icon: Sparkles,
    title: 'Gratis y de código abierto',
    text: 'Un proyecto sin fines de lucro. El código es público: cualquiera puede revisarlo.',
  },
];

const linkPrimary =
  'inline-flex items-center justify-center gap-2 rounded-control bg-action text-action-ink hover:bg-action-press transition-[background-color,scale] duration-150 motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2';
const linkSecondary =
  'inline-flex items-center justify-center rounded-control text-ink-2 hover:bg-surface-sunk hover:text-ink transition-[background-color,color,scale] duration-150 motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2';

/**
 * Public landing page. Speaks first to a friend in the Dominican Republic who
 * wonders what YBank is, whether it is free and whether it is safe; shows the
 * real product (live card, sample Inicio, playable card designer) instead of
 * promises. Signed-in visitors never see it (route-gate sends them to Inicio).
 */
export function LandingTemplate() {
  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col overflow-x-hidden">
      <header className="sticky top-0 z-sticky border-b border-line bg-surface">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link
            href="/"
            aria-label="YBank Inicio"
            className="inline-flex items-center rounded-control focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            <YMark lockup size={26} />
          </Link>

          <nav aria-label="Acceso" className="flex items-center gap-1 sm:gap-2">
            <Link href="/sign-in" className={`${linkSecondary} h-9 px-3 small`}>
              Iniciar sesión
            </Link>
            <Link href="/sign-up" className={`${linkPrimary} h-9 px-3.5 small`}>
              Crear cuenta
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero: what it is, that it is free and safe, and the real card. */}
        <section
          aria-label="Presentación"
          className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 pt-12 pb-16 sm:pt-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center"
        >
          <div className="lg:col-span-7 flex flex-col gap-5">
            <p className="label text-action">Gratis · Sin anuncios · Código abierto</p>
            <h1 className="display text-ink">Tu dinero en pesos y dólares, claro de un vistazo.</h1>
            <p className="body text-ink-2 max-w-xl">
              Anota tus gastos, ingresos y traspasos, y mira cuánto tienes de verdad en cada
              cuenta y tarjeta. YBank no es un banco: no mueve tu dinero ni te pide la clave de
              tu banco.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link href="/sign-up" className={`${linkPrimary} h-12 px-5 body-strong`}>
                <span>Crear cuenta gratis</span>
                <ArrowRight size={16} strokeWidth={2} />
              </Link>
              <Link href="/sign-in" className={`${linkSecondary} h-12 px-4 body-strong`}>
                Ya tengo cuenta
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col items-center gap-3">
            <div className="w-full max-w-sm">
              <YCard
                name="Ahorro principal"
                balance={48250}
                currency="DOP"
                accountType="savings"
                bankName="Tu banco"
                last4="4821"
                color="#1f4bff"
                base="materia"
                shape="hojas"
                inspectable
              />
            </div>
            {/* The hint matches the input: hover where there is a mouse, hold on touch. */}
            <p className="small text-ink-2 text-center">
              <span className="hidden [@media(hover:hover)]:inline">Pasa el cursor por la tarjeta</span>
              <span className="[@media(hover:hover)]:hidden">Mantén presionada la tarjeta para verla de cerca</span>
            </p>
          </div>
        </section>

        {/* A sample Inicio: the value without signing up. */}
        <section aria-label="Tu mes de un vistazo" className="border-y border-line bg-surface">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-14 flex flex-col gap-8">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div className="flex flex-col gap-2 max-w-xl">
                <h2 className="title-l text-ink">Tu mes de un vistazo</h2>
                <p className="body text-ink-2">
                  Al entrar ves cuánto tienes en total, en qué se fue tu dinero y cómo va tu
                  crédito.
                </p>
              </div>
              <span className="label rounded-chip border border-line-strong px-2.5 py-1 text-ink-2">
                Ejemplo
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 flex flex-col gap-5 rounded-panel border border-line bg-canvas p-5">
                <div className="flex flex-col gap-1">
                  <span className="small text-ink-2">Tienes en total</span>
                  <Money value={48250} currency="DOP" size="l" className="whitespace-nowrap" />
                  <span className="small text-ink-2 tabular-nums">
                    + <Money value={1200} currency="USD" size="amount" /> · 3 cuentas
                  </span>
                </div>
                <HealthMeter totalLimit={120000} totalUsed={26400} currency="DOP" nearestCutoffDays={11} />
              </div>

              <div className="lg:col-span-7 flex flex-col rounded-panel border border-line bg-canvas p-5">
                <h3 className="title-s text-ink pb-3 border-b border-line">Actividad reciente</h3>
                {SAMPLE_MOVES.map((move) => (
                  <MoveRow key={move.id} transaction={move} activeAccountId="demo-acc" />
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* The most playful part of the product, without an account. */}
        <section aria-label="Diseña tus tarjetas" className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-16 flex flex-col gap-8">
          <div className="flex flex-col gap-2 max-w-xl">
            <h2 className="title-l text-ink">Diseña tus tarjetas</h2>
            <p className="body text-ink-2">
              Dale a cada cuenta su color, su base y su acabado para reconocerla de un vistazo.
              Pruébalo aquí mismo.
            </p>
          </div>
          <LandingCardDesigner />
        </section>

        {/* Only what is verified today; the rest, honestly labelled. */}
        <section aria-label="Qué hace YBank hoy" className="border-t border-line">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-16 flex flex-col gap-8">
            <h2 className="title-l text-ink">Qué hace YBank hoy</h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {FEATURES.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex flex-col gap-2">
                  <Icon size={20} strokeWidth={2} className="text-action" aria-hidden />
                  <h3 className="title-s text-ink">{title}</h3>
                  <p className="small text-ink-2">{text}</p>
                </li>
              ))}
              <li className="flex flex-col gap-2 rounded-panel border border-dashed border-line-strong p-4">
                <div className="flex items-center gap-2">
                  <Mail size={20} strokeWidth={2} className="text-ink-2" aria-hidden />
                  <span className="label rounded-chip bg-surface-sunk px-2 py-0.5 text-ink-2">
                    Próximamente
                  </span>
                </div>
                <h3 className="title-s text-ink">Movimientos desde los correos de tu banco</h3>
                <p className="small text-ink-2">
                  Estamos trabajando para que los avisos que te llegan por correo se registren
                  solos.
                </p>
              </li>
            </ul>
          </div>
        </section>

        {/* Trust is the first objection with money: answer it plainly. */}
        <section aria-label="Por qué puedes confiar" className="border-t border-line bg-surface">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-16 flex flex-col gap-8">
            <h2 className="title-l text-ink">Por qué puedes confiar</h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {TRUST.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex gap-3">
                  <Icon size={20} strokeWidth={2} className="mt-0.5 shrink-0 text-action" aria-hidden />
                  <div className="flex flex-col gap-1">
                    <h3 className="title-s text-ink">{title}</h3>
                    <p className="small text-ink-2">{text}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3">
              <Link href="/sign-up" className={`${linkPrimary} h-12 px-5 body-strong`}>
                <span>Crear cuenta gratis</span>
                <ArrowRight size={16} strokeWidth={2} />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 py-6 small text-ink-2">
          <p>© 2026 YBank · Tus finanzas en DOP y USD</p>
          <div className="flex flex-wrap items-center justify-center gap-5">
            <Link href="/sign-in" className="hover:text-ink transition-colors">
              Iniciar sesión
            </Link>
            <Link href="/sign-up" className="hover:text-ink transition-colors">
              Crear cuenta
            </Link>
            <a
              href={SOURCE_CODE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-ink transition-colors"
            >
              {SOURCE_CODE_LABEL} · {LICENSE_LABEL}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
