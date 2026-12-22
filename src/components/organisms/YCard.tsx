'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import Image from 'next/image';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AccountType } from '@/types';
import { IconButton, Money, formatMoney, type CurrencyCode } from '@/components/atoms';
import { cardFace, type CreditFace } from '@/lib/credit-card';
import { cardExpired } from '@/lib/debit-card';
import { CardInspectOverlay } from './CardInspectOverlay';
import { useCardInspect } from './useCardInspect';
import {
  accountTypeKey,
  getCardBackgroundStyle,
  getCardHoloStyle,
  getCardInkHex,
  getCardSheenStyle,
  getCardSurfaceTone,
  getCardTextureStyle,
  resolveCardHeader,
  cardNumberText,
  type CardBase,
  type CardFinish,
  type CardNetwork,
  type CardShape,
} from './y-card';

export interface YCardProps {
  name: string;
  balance: number | string;
  /** Credit cards: with a limit the face shows what is left instead of the debt. */
  creditLimit?: number | null;
  /**
   * Credit cards: what the face shows, from credit_card_summary (one card even
   * when it has a dollar side). Takes over from creditLimit when given.
   */
  creditFace?: CreditFace | null;
  currency?: CurrencyCode;
  accountType?: AccountType | string;
  bankName?: string | null;
  bankLogoUrl?: string | null;
  last4?: string | null;
  /** A line at the card's foot where it has no number (cash): its latest expense. */
  footnote?: string | null;
  network?: CardNetwork;
  base?: CardBase;
  color?: string | null;
  secondaryColor?: string | null;
  shape?: CardShape;
  shapeIntensity?: 0 | 1 | 2;
  finish?: CardFinish;
  tilt?: boolean;
  /**
   * 'sm' is the same card in miniature (e.g. "Cuentas archivadas"): tighter padding, its name
   * only (no amount, no card-number row) and no tilt. 'md' (default) is the card everywhere else.
   */
  size?: 'md' | 'sm';
  active?: boolean;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  /**
   * Phones leave the star out (Inicio, owner 2026-12-19: there the cards go alone and the
   * favourite lives in Cuentas). A prop, not a style from outside, so the lifted copy, which
   * spreads these props, leaves it out too and nothing shifts.
   */
  favoriteFromMd?: boolean;
  onClick?: () => void;
  className?: string;
  /**
   * Touch screens: holding the card lifts it to the centre to tilt it with the
   * finger (useCardInspect). Off by default; for cards worth a closer look.
   */
  inspectable?: boolean;
  /** Forces the tilt towards this normalised point (0..1), e.g. the lifted card. */
  tiltPoint?: { x: number; y: number } | null;
  /**
   * The debit card of an account (doc tarjetas-de-debito): it looks like its account and changes
   * only what is technical: "Débito" as its type, no balance (the money is the account's), its expiry.
   */
  debitCard?: { expiry?: string | null } | null;
  /**
   * A card as a bank statement says it, before YBank knows whose it is (phase D): its bank's look,
   * type and digits, and no balance, which would read as the person's money.
   */
  noBalance?: boolean;
  /**
   * Only its bank is known (a statement that came by email, before its PDF is read, phase F): no
   * type and no digits either, which would be invented.
   */
  bankOnly?: boolean;
  /**
   * A card behind another in a stack: only its colour and type show. Its name, amount and digits
   * fade out, because the sliver that peeked past the front card read as a figure (audit P3).
   */
  tucked?: boolean;
}

/** Hover tilt range (desktop). */
const HOVER_MAX_ROTATE_X = 7;
const HOVER_MAX_ROTATE_Y = 9;
/** Lifted card tilt range (touch inspection). */
const INSPECT_MAX_ROTATE_X = 12;
const INSPECT_MAX_ROTATE_Y = 16;

const noop = () => {};

export const SHAPE_OPACITY: Record<0 | 1 | 2, number> = {
  0: 0.12,
  1: 0.22,
  2: 0.4,
};

/**
 * Dark ink weighs more on a mid-tone card than white does at the same opacity, so a pattern
 * drawn in dark ink is lighter to keep the card's color in front.
 */
export const DARK_INK_SHAPE_SCALE = 0.55;

/**
 * YBank 2.0 5-layer ISO card component with pointer-driven 3D tilt, specular sheen,
 * auto-contrast ink, and clean borderless typography matching bundle.js.
 */
export function YCard(props: YCardProps) {
  const {
    name,
    balance,
    creditLimit,
    creditFace = null,
    currency = 'DOP',
    accountType = 'savings',
    bankName,
    bankLogoUrl,
    last4,
    footnote = null,
    network = '',
    base = 'materia',
    color,
    secondaryColor,
    shape = 'curve',
    shapeIntensity = 1,
    finish = 'mate',
    tilt = true,
    size = 'md',
    active = false,
    isFavorite = false,
    onToggleFavorite,
    favoriteFromMd = false,
    onClick,
    className,
    inspectable = false,
    tiltPoint = null,
    debitCard = null,
    noBalance = false,
    bankOnly = false,
    tucked = false,
  } = props;
  const patternId = useId();
  const [hover, setPointer] = useState({ on: false, x: 0.3, y: 0.2 });
  const { rootRef, handlers: inspectHandlers, inspection } = useCardInspect(inspectable);
  // A forced point (the lifted card) wins over the mouse.
  const pointer = tiltPoint ? { on: true, ...tiltPoint } : hover;

  // Metal keeps the chosen base and tints the color (plan step 8).
  const effectiveBase: CardBase = base;
  // Judged on the surface under the text, not only the chosen color: a gradient that runs to
  // near-black needs white ink even when its first color takes dark ink.
  const textTone = getCardSurfaceTone({ base: effectiveBase, color, secondaryColor, finish });
  const inkColor = getCardInkHex(color, finish, effectiveBase, secondaryColor);
  const t = useTranslations('cards');
  const tAccounts = useTranslations('accounts');
  const typeLabel = debitCard ? t('debit') : tAccounts(`types.${accountTypeKey(accountType)}`);
  const expiry = debitCard?.expiry ?? null;
  const header = resolveCardHeader({ bankName, bankLogoUrl, typeLabel, name });
  const numberText = cardNumberText({ last4, debitCard: Boolean(debitCard), accountType });
  const face = cardFace(accountType, Number(balance), creditLimit);

  const inkClass = textTone === 'dark' ? 'text-lime-ink' : 'text-white';
  const mutedInkClass =
  textTone === 'dark' ? 'text-lime-ink opacity-80' : 'text-white opacity-85';

  const px = Math.round(pointer.x * 100);
  const py = Math.round(pointer.y * 100);
  // Flat cards do not tilt on hover, but the lifted card tilts whatever its base:
  // looking at it closely is the point of inspecting.
  const isSmall = size === 'sm';
  const shouldTilt =
    Boolean(tiltPoint) || (tilt && !isSmall && effectiveBase !== 'plana' && pointer.on);

  // The lifted card is bigger and held in the hand: it turns further than on hover.
  const maxRotateX = tiltPoint ? INSPECT_MAX_ROTATE_X : HOVER_MAX_ROTATE_X;
  const maxRotateY = tiltPoint ? INSPECT_MAX_ROTATE_Y : HOVER_MAX_ROTATE_Y;
  const transformStyle = shouldTilt
    ? `rotateX(${((0.5 - pointer.y) * 2 * maxRotateX).toFixed(2)}deg) rotateY(${((pointer.x - 0.5) * 2 * maxRotateY).toFixed(2)}deg)`
    : 'none';

  // Faded, not removed: the card keeps its layout, so nothing jumps when it comes to the front.
  const tuckedClass = cn(
    'transition-opacity duration-250 ease-[var(--ease-standard)] motion-reduce:transition-none',
    tucked && 'opacity-0',
  );

  const textureStyle = getCardTextureStyle(finish);
  const sheenStyle = getCardSheenStyle(effectiveBase, finish, px, py);

  return (
    <div
      ref={rootRef}
      className={cn('y2-card-perspective w-full', className)}
      {...inspectHandlers}
      onPointerMove={(e) => {
        inspectHandlers.onPointerMove?.(e);
        // Hover tilt is for a mouse only. Touch used to go through emulated
        // mouse events with no "leave", leaving the card tilted after a tap.
        if (!tilt || e.pointerType !== 'mouse') {
          return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) {
          return;
        }
        setPointer({
          on: true,
          x: (e.clientX - rect.left) / rect.width,
          y: (e.clientY - rect.top) / rect.height,
        });
      }}
      onPointerLeave={() => setPointer({ on: false, x: 0.3, y: 0.2 })}
    >
      {inspection ? (
        <CardInspectOverlay
          inspection={inspection}
          renderCard={(point) => (
            // Identical to this card (same star, labels, ring) so nothing shifts;
            // only the actions go, and the overlay makes it unpressable.
            <YCard
              {...props}
              className={undefined}
              onClick={undefined}
              onToggleFavorite={props.onToggleFavorite ? noop : undefined}
              inspectable={false}
              tiltPoint={point}
            />
          )}
        />
      ) : null}
      <article
        style={{
          ...getCardBackgroundStyle({ base, color, secondaryColor, finish }),
          transform: transformStyle,
          // The lifted copy is this card: leave its place empty meanwhile.
          visibility: inspection ? 'hidden' : undefined,
        }}
        className={cn(
          'y2-card-press relative w-full aspect-iso-card rounded-card overflow-hidden select-none flex flex-col justify-between',
          isSmall ? 'p-3' : 'p-5',
          // The lifted card is eased frame by frame (CardInspectOverlay); a CSS
          // transition on top restarts on every touch event and makes it jerky.
          tiltPoint ? 'transition-none' : 'transition-transform duration-200',
          effectiveBase === 'materia'
            ? 'y2-card-materia-shadow'
            : 'shadow-card-flat',
          active && 'y2-card-active-ring',
          inkClass,
        )}
      >
        {shape !== 'none' ? (
          <CardShapeLayer
            patternId={patternId}
            shape={shape}
            opacity={SHAPE_OPACITY[shapeIntensity] * (textTone === 'dark' ? DARK_INK_SHAPE_SCALE : 1)}
            inkColor={inkColor}
          />
        ) : null}

        {textureStyle ? (
          <div
            aria-hidden="true"
            style={textureStyle}
            className="pointer-events-none absolute inset-0 z-0"
          />
        ) : null}

        {finish === 'holo' ? (
          <div
            aria-hidden="true"
            style={getCardHoloStyle(px, py)}
            className="y2-card-holo-blend pointer-events-none absolute inset-0 z-0"
          />
        ) : null}

        {sheenStyle ? (
          <div
            aria-hidden="true"
            style={sheenStyle}
            className="pointer-events-none absolute inset-0 z-0"
          />
        ) : null}

        {onClick ? (
          <button
            type="button"
            onClick={onClick}
            aria-label={t('open', { name })}
            data-testid="card-open"
            className="y2-card-hit absolute inset-0 z-10 rounded-card cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          />
        ) : null}

        <div className="relative z-10 flex items-start justify-between gap-3 pointer-events-none">
          <div className="flex items-center gap-2 min-w-0">
            {bankLogoUrl ? (
              <Image
                src={bankLogoUrl}
                alt={bankName ?? t('institution')}
                width={84}
                height={22}
                unoptimized
                data-testid="card-bank-logo"
                className="h-5 w-auto max-w-24 object-contain object-left"
              />
            ) : header.leftLabel ? (
              <span className="label truncate opacity-90" data-testid={header.showRightType ? 'card-bank-name' : 'card-type'}>
                {header.leftLabel}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {header.showRightType && !bankOnly ? (
              <span className={cn('nav', mutedInkClass)} data-testid="card-type">{typeLabel}</span>
            ) : null}

            {onToggleFavorite ? (
              <IconButton
                data-testid="card-favorite"
                size="sm"
                variant="ghost"
                aria-label={
                  isFavorite
                    ? t('favoriteRemove', { name })
                    : t('favoriteAdd', { name })
                }
                aria-pressed={isFavorite}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFavorite();
                }}
                className={cn(
                  'relative z-20 pointer-events-auto h-7 w-7',
                  favoriteFromMd && 'max-md:hidden',
                  textTone === 'light' ? 'hover:bg-white/15' : 'hover:bg-black/15',
                  inkClass,
                )}
              >
                <Star
                  size={15}
                  strokeWidth={2}
                  className={isFavorite ? 'fill-current' : 'opacity-80'}
                />
              </IconButton>
            ) : null}
          </div>
        </div>

        <div
          data-testid="card-face"
          data-tucked={tucked || undefined}
          className={cn('relative z-10 my-auto flex flex-col gap-0.5 pointer-events-none', tuckedClass)}
        >
          <p className={cn(isSmall ? 'body-strong' : 'title-s', 'truncate', mutedInkClass)}>{name}</p>
          {/* The miniature names the card; its money lives in Cuentas (an unlabelled figure on a
              sleeping card read as real money: art-direction exam, honest data). */}
          {isSmall || debitCard || noBalance || bankOnly ? null : creditFace ? (
            <CreditFaceAmounts face={creditFace} mutedInkClass={mutedInkClass} />
          ) : (
            <Money
              value={face.amount}
              currency={currency}
              size="card"
              className="text-inherit block truncate"
            />
          )}
        </div>

        <div className={cn('relative z-10 flex items-end justify-between gap-3 pointer-events-none', isSmall && 'hidden', tuckedClass)}>
          <span className="flex items-baseline gap-2.5 min-w-0">
            {bankOnly ? null : numberText ? (
              <span className={cn('card-number whitespace-nowrap', mutedInkClass)} data-testid="card-number">
                {numberText}
              </span>
            ) : footnote ? (
              // Cash has no number: its foot says when you last spent from it, so the card keeps
              // the three lines of a bank card (Cuentas critique point 5, approved 2026-12-21).
              <span className={cn('small truncate', mutedInkClass)} data-testid="card-footnote">
                {footnote}
              </span>
            ) : null}
            {expiry ? (
              <span className={cn('nav truncate', mutedInkClass)}>
                {cardExpired(expiry) ? t('expired', { date: expiry }) : t('expires', { date: expiry })}
              </span>
            ) : null}
          </span>

          {network ? (
            <span
              className={cn(
                'title-s font-extrabold tracking-tight',
                network === 'VISA' && 'italic',
                inkClass,
              )}
            >
              {network}
            </span>
          ) : null}
        </div>
      </article>
    </div >
  );
}

const SECONDARY_CURRENCY: CurrencyCode = 'USD';

/**
 * Credit card face from credit_card_summary: one big number ("how much can I
 * spend?"). Money in favour shows on its own line; redundant "Debes" is omitted
 * when an available limit figure leads the face.
 */
function CreditFaceAmounts({
  face,
  mutedInkClass,
}: {
  face: CreditFace;
  mutedInkClass: string;
}) {
  const t = useTranslations('cards');
  const currency = face.currency as CurrencyCode;
  // Past the limit, a negative «Disponible» made you think: the face says it in words, on an amber
  // tag that reads on any card colour, and shows the amount without a sign (owner 2026-12-20).
  const overLimit = face.kind === 'available' && face.available < 0;
  const favors = [
    face.favorPrimary > 0 ? formatMoney(face.favorPrimary, { currency }) : null,
    face.favorSecondary > 0 ? formatMoney(face.favorSecondary, { currency: SECONDARY_CURRENCY }) : null,
  ].filter(Boolean);

  const lead =
    face.kind === 'available'
      ? overLimit
        ? { label: face.hasSecondary ? t('overLimitApprox') : t('overLimit'), value: Math.abs(face.available), currency }
        : { label: t('available'), value: face.available, currency }
      : { label: t('owe'), value: face.debtPrimary, currency };
  const detail =
    face.kind === 'debt' && face.hasSecondary && face.debtSecondary > 0
      ? `+ ${formatMoney(face.debtSecondary, { currency: SECONDARY_CURRENCY })}`
      : null;

  return (
    <div
      className="flex flex-col gap-0.5 min-w-0"
      data-testid="card-face-lead"
      data-kind={face.kind}
      data-over-limit={overLimit || undefined}
    >
      <span
        data-testid="card-face-label"
        className={cn(
          'nav',
          overLimit
            ? 'self-start rounded-chip bg-card-alert px-1.5 font-semibold text-lime-ink'
            : mutedInkClass,
        )}
      >
        {lead.label}
      </span>
      <Money value={lead.value} currency={lead.currency} size="card" className="text-inherit block truncate" />
      {detail ? <span className={cn('nav truncate', mutedInkClass)}>{detail}</span> : null}
      {favors.length > 0 ? (
        <span className={cn('nav truncate', mutedInkClass)} data-testid="card-face-favor">{t('inFavor', { amounts: favors.join(' · ') })}</span>
      ) : null}
    </div>
  );
}

/** The card's pattern layer, drawn at card size (342 × 216). CardThumb scales it down whole. */
export function CardShapeLayer({
  patternId,
  shape,
  opacity,
  inkColor,
}: {
  patternId: string;
  shape: Exclude<CardShape, 'none'>;
  opacity: number;
  inkColor: string;
}) {
  if (shape === 'geo') {
    return (
      <div
        aria-hidden="true"
        style={{ opacity, color: inkColor }}
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
      >
        <div className="absolute -top-6 left-7 h-28 w-28 rotate-12 rounded-card bg-current opacity-45" />
        <div className="absolute -bottom-12 right-5 h-36 w-36 rotate-45 rounded-sheet border-2 border-current" />
        <div className="absolute top-16 right-10 h-14 w-14 -rotate-12 rounded-tile border border-current" />
      </div>
    );
  }

  return (
    <svg
      aria-hidden="true"
      viewBox={shape === 'waves' ? '0 0 342 216' : undefined}
      preserveAspectRatio={shape === 'waves' ? 'none' : undefined}
      style={{ opacity, color: inkColor }}
      className="pointer-events-none absolute inset-0 z-0 h-full w-full"
    >
      {shape === 'dots' ? (
        <>
          <defs>
            <pattern
              id={patternId}
              width="16"
              height="16"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="2" cy="2" r="1.6" fill="currentColor" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${patternId})`} />
        </>
      ) : null}

      {shape === 'lines' ? (
        <>
          <defs>
            <pattern
              id={patternId}
              width="14"
              height="14"
              patternTransform="rotate(25)"
              patternUnits="userSpaceOnUse"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="14"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${patternId})`} />
        </>
      ) : null}

      {shape === 'malla' ? (
        <>
          <defs>
            <pattern
              id={patternId}
              width="22"
              height="22"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 22 0 L 0 0 0 22"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${patternId})`} />
        </>
      ) : null}

      {shape === 'curve' ? (
          <g fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="105%" cy="125%" r="36%" />
            <circle cx="105%" cy="125%" r="58%" />
            <circle cx="105%" cy="125%" r="80%" />
          </g>
      ) : null}

          {shape === 'waves' ? (
              <g fill="currentColor">
                <path d="M0 150 Q85 110 171 150 T342 150 V216 H0Z" opacity="0.5" />
                <path d="M0 172 Q85 136 171 172 T342 172 V216 H0Z" opacity="0.7" />
              </g>
      ) : null}
            </svg>
          );
}
