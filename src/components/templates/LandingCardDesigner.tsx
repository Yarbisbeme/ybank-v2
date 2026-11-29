'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Segmented } from '@/components/molecules';
import {
  CARD_PALETTE,
  YCard,
  getCardTextTone,
  type CardBase,
  type CardColorKey,
  type CardFinish,
} from '@/components/organisms';

/** A short, varied pick of the real palette: enough to play, not the whole editor. */
const COLORS: CardColorKey[] = ['ultramar', 'coral', 'menta', 'uva', 'oro', 'tinta'];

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

/**
 * The card designer of the app, playable without an account. It only changes
 * local state: nothing is saved or sent anywhere.
 */
export function LandingCardDesigner() {
  const [color, setColor] = useState<CardColorKey>('coral');
  const [base, setBase] = useState<CardBase>('degradado');
  const [finish, setFinish] = useState<CardFinish>('mate');

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
      <div className="lg:col-span-6 max-w-md w-full mx-auto">
        <YCard
          name="Tu tarjeta"
          balance={18500}
          currency="DOP"
          accountType="checking"
          bankName="Tu banco"
          last4="2025"
          color={CARD_PALETTE[color]}
          secondaryColor={CARD_PALETTE.tinta}
          base={base}
          finish={finish}
          shape="hojas"
          inspectable
        />
      </div>

      <div className="lg:col-span-6 flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <span className="label text-ink-2">Color</span>
          <div className="flex flex-wrap gap-2.5">
            {COLORS.map((key) => {
              const hex = CARD_PALETTE[key];
              const selected = key === color;
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={`Color ${key}`}
                  aria-pressed={selected}
                  onClick={() => setColor(key)}
                  style={{ backgroundColor: hex }}
                  className={cn(
                    'h-10 w-10 flex items-center justify-center rounded-control cursor-pointer transition-[scale] duration-150 motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                    selected ? 'border-2 border-ink' : 'border border-line-strong',
                  )}
                >
                  {selected ? (
                    <Check
                      size={16}
                      strokeWidth={2.5}
                      className={getCardTextTone(hex) === 'dark' ? 'text-lime-ink' : 'text-white'}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <span className="label text-ink-2">Base</span>
          <Segmented<CardBase>
            aria-label="Base de la tarjeta"
            options={BASES}
            value={base}
            onChange={setBase}
            fullWidth
          />
        </div>

        <div className="flex flex-col gap-2">
          <span className="label text-ink-2">Acabado</span>
          <Segmented<CardFinish>
            aria-label="Acabado de la tarjeta"
            options={FINISHES}
            value={finish}
            onChange={setFinish}
            fullWidth
          />
        </div>

        <p className="small text-ink-2">
          Así se ven en tu Inicio y en Cuentas. Esto es solo para probar: no se guarda nada.
        </p>
      </div>
    </div>
  );
}
