'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Segmented } from '@/components/molecules';
import {
  CARD_PALETTE,
  YCard,
  getCardTextTone,
  hexToWash,
  type CardBase,
  type CardColorKey,
  type CardFinish,
} from '@/components/organisms';

/** A short, varied pick of the real palette: enough to play, not the whole editor. */
const COLORS: CardColorKey[] = ['coral', 'ultramar', 'menta', 'uva', 'oro', 'tinta'];

const BASES: CardBase[] = ['plana', 'degradado', 'materia'];

const FINISHES: CardFinish[] = ['mate', 'metal', 'holo'];

/** The whole section takes the colour you pick, as the app does with the card in front. */
const SECTION_WASH_ALPHA = 0.2;

/**
 * "Hazla tuya": the app's card designer, playable without an account. Local
 * state only: nothing is saved or sent.
 */
export function LandingCardDesigner() {
  const t = useTranslations('landing.designer');
  const tLanding = useTranslations('landing');
  const tCard = useTranslations('accountForm');
  const [color, setColor] = useState<CardColorKey>('coral');
  const [base, setBase] = useState<CardBase>('degradado');
  const [finish, setFinish] = useState<CardFinish>('mate');
  const hex = CARD_PALETTE[color];

  return (
    <section
      aria-label={t('region')}
      style={{ backgroundColor: hexToWash(hex, SECTION_WASH_ALPHA) }}
      className="transition-colors duration-500"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
        <div className="flex flex-col gap-6 order-2 lg:order-1">
          <div className="flex flex-col gap-2">
            <h2 className="title-l text-ink">{t('title')}</h2>
            <p className="title-s text-ink">{t('body')}</p>
          </div>

          <div className="flex flex-wrap gap-3" role="group" aria-label={t('color')}>
            {COLORS.map((key) => {
              const swatch = CARD_PALETTE[key];
              const selected = key === color;
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={tCard('colorAria', { name: tCard(`colors.${key}`) })}
                  aria-pressed={selected}
                  onClick={() => setColor(key)}
                  style={{ backgroundColor: swatch }}
                  className={cn(
                    'h-11 w-11 flex items-center justify-center rounded-control cursor-pointer transition-[scale] duration-150 motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                    selected
                      ? 'border-2 border-ink outline-2 outline-canvas -outline-offset-4'
                      : 'border border-line-strong',
                  )}
                >
                  {selected ? (
                    <Check
                      size={16}
                      strokeWidth={2}
                      className={getCardTextTone(swatch) === 'dark' ? 'text-lime-ink' : 'text-white'}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          <Segmented<CardBase>
            aria-label={t('base')}
            options={BASES.map((value) => ({ value, label: tCard(`bases.${value}.label`) }))}
            value={base}
            onChange={setBase}
            fullWidth
          />
          <Segmented<CardFinish>
            aria-label={t('finish')}
            options={FINISHES.map((value) => ({ value, label: tCard(`finishes.${value}.label`) }))}
            value={finish}
            onChange={setFinish}
            fullWidth
          />
        </div>

        <div className="order-1 lg:order-2 w-full max-w-md mx-auto flex flex-col items-center gap-3">
          <YCard
            name={t('cardName')}
            balance={18500}
            currency="DOP"
            accountType="checking"
            bankName={t('bank')}
            last4="2025"
            color={hex}
            secondaryColor={CARD_PALETTE.tinta}
            base={base}
            finish={finish}
            shape="curve"
            inspectable
            className="w-full"
          />
          <span className="label rounded-chip border border-line-strong bg-surface px-2.5 py-0.5 text-ink-2">
            {tLanding('month.example')}
          </span>
        </div>
      </div>
    </section>
  );
}
