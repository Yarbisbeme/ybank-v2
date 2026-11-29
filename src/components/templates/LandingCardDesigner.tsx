'use client';

import { useState } from 'react';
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

const BASES: { value: CardBase; label: string }[] = [
  { value: 'plana', label: 'Plana' },
  { value: 'degradado', label: 'Degradado' },
  { value: 'materia', label: 'Materia' },
];

const FINISHES: { value: CardFinish; label: string }[] = [
  { value: 'mate', label: 'Mate' },
  { value: 'metal', label: 'Metálico' },
  { value: 'holo', label: 'Holográfico' },
];

/** The whole section takes the colour you pick, as the app does with the card in front. */
const SECTION_WASH_ALPHA = 0.2;

/**
 * "Hazla tuya": the app's card designer, playable without an account. Local
 * state only: nothing is saved or sent.
 */
export function LandingCardDesigner() {
  const [color, setColor] = useState<CardColorKey>('coral');
  const [base, setBase] = useState<CardBase>('degradado');
  const [finish, setFinish] = useState<CardFinish>('mate');
  const hex = CARD_PALETTE[color];

  return (
    <section
      aria-label="Diseña tus tarjetas"
      style={{ backgroundColor: hexToWash(hex, SECTION_WASH_ALPHA) }}
      className="transition-colors duration-500"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
        <div className="flex flex-col gap-6 order-2 lg:order-1">
          <div className="flex flex-col gap-2">
            <h2 className="title-l text-ink">Hazla tuya</h2>
            <p className="title-s text-ink">Color, base y acabado. Pruébalo.</p>
          </div>

          <div className="flex flex-wrap gap-3" role="group" aria-label="Color de la tarjeta">
            {COLORS.map((key) => {
              const swatch = CARD_PALETTE[key];
              const selected = key === color;
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={`Color ${key}`}
                  aria-pressed={selected}
                  onClick={() => setColor(key)}
                  style={{ backgroundColor: swatch }}
                  className={cn(
                    'h-11 w-11 flex items-center justify-center rounded-full cursor-pointer transition-[scale] duration-150 motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                    selected ? 'ring-2 ring-ink ring-offset-2 ring-offset-transparent' : 'ring-1 ring-black/10',
                  )}
                >
                  {selected ? (
                    <Check
                      size={18}
                      strokeWidth={2.5}
                      className={getCardTextTone(swatch) === 'dark' ? 'text-lime-ink' : 'text-white'}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          <Segmented<CardBase>
            aria-label="Base de la tarjeta"
            options={BASES}
            value={base}
            onChange={setBase}
            fullWidth
          />
          <Segmented<CardFinish>
            aria-label="Acabado de la tarjeta"
            options={FINISHES}
            value={finish}
            onChange={setFinish}
            fullWidth
          />
        </div>

        <div className="order-1 lg:order-2 w-full max-w-md mx-auto">
          <YCard
            name="Tu tarjeta"
            balance={18500}
            currency="DOP"
            accountType="checking"
            bankName="Tu banco"
            last4="2025"
            color={hex}
            secondaryColor={CARD_PALETTE.tinta}
            base={base}
            finish={finish}
            shape="curve"
            inspectable
          />
        </div>
      </div>
    </section>
  );
}
