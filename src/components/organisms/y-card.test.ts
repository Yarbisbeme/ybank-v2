import { describe, expect, it } from 'vitest';
import {
  CARD_METAL_HEX,
  getMetalTintHex,
  CARD_PALETTE,
  getAccountCardStyle,
  accountTypeKey,
  getCardBackgroundStyle,
  getCardSheenStyle,
  getCardTextTone,
  getCardSurfaceTone,
  getCardInkHex,
  getContrastRatio,
  defaultPatternForType,
  getNavTileColor,
  getNavMarkColor,
  hexToWash,
  mapDbPatternToCardShape,
  mixHex,
  resolveCardHeader,
  cardNumberText,
  resolveCardHex,
  toDbCardStyle,
} from './y-card';
import { createAccountSchema } from '@/lib/validation';

// Regression: the card designer kept base, second colour, intensity, finish and
// network in form state only, so every save dropped them.
describe('card style persistence mapping', () => {
  it('reads stored English values into the designer tokens', () => {
    expect(
      getAccountCardStyle({
        card_base: 'gradient',
        card_shape_intensity: 2,
        card_finish: 'metal',
        network: 'mastercard',
        color_secondary: '#e4572e',
      }),
    ).toEqual({
      base: 'degradado',
      secondaryColor: '#e4572e',
      shapeIntensity: 2,
      finish: 'metal',
      network: 'Mastercard',
    });
  });

  it('falls back to the column defaults and the institution colour', () => {
    expect(
      getAccountCardStyle({
        institution: { brand_color_secondary: '#0e0e10' },
      }),
    ).toEqual({
      base: 'materia',
      secondaryColor: '#0e0e10',
      shapeIntensity: 1,
      finish: 'mate',
      network: '',
    });
  });

  it('round-trips every designer option through the database values', () => {
    const bases = ['plana', 'degradado', 'materia'] as const;
    const finishes = ['mate', 'metal', 'holo'] as const;
    const networks = ['VISA', 'Mastercard', ''] as const;
    for (const base of bases) {
      for (const finish of finishes) {
        for (const network of networks) {
          const style = {
            base,
            finish,
            network,
            shapeIntensity: 0 as const,
            secondaryColor: base === 'degradado' ? '#1f4bff' : null,
          };
          expect(getAccountCardStyle(toDbCardStyle(style))).toEqual(style);
        }
      }
    }
  });

  it('produces values the server schema accepts', () => {
    const payload = toDbCardStyle({
      base: 'degradado',
      secondaryColor: '#1f4bff',
      shapeIntensity: 2,
      finish: 'holo',
      network: 'VISA',
    });
    const parsed = createAccountSchema.safeParse({
      name: 'Test',
      type: 'credit_card',
      currency: 'DOP',
      initial_balance: 0,
      credit_limit: 1000,
      is_active: true,
      ...payload,
    });
    expect(parsed.success).toBe(true);
  });

  it('only writes the second colour for gradient cards', () => {
    const common = {
      secondaryColor: '#1f4bff',
      shapeIntensity: 1 as const,
      finish: 'mate' as const,
      network: '' as const,
    };
    expect(toDbCardStyle({ ...common, base: 'materia' })).not.toHaveProperty(
      'color_secondary',
    );
    expect(toDbCardStyle({ ...common, base: 'degradado' }).color_secondary).toBe(
      '#1f4bff',
    );
    expect(
      toDbCardStyle({ ...common, base: 'degradado', secondaryColor: 'navy' }),
    ).not.toHaveProperty('color_secondary');
  });

  it('clears the network for cash accounts', () => {
    expect(
      toDbCardStyle(
        {
          base: 'plana',
          secondaryColor: null,
          shapeIntensity: 1,
          finish: 'mate',
          network: 'VISA',
        },
        { isCash: true },
      ).network,
    ).toBeNull();
  });
});

describe('YCard contrast and color helpers', () => {
  it('picks the card ink with the higher WCAG contrast', () => {
    expect(getCardTextTone(CARD_PALETTE.hueso)).toBe('dark');
    expect(getCardTextTone(CARD_PALETTE.lima)).toBe('dark');
    expect(getCardTextTone(CARD_PALETTE.ultramar)).toBe('light');
    expect(getCardTextTone(CARD_PALETTE.tinta)).toBe('light');
    // Regression: white text on these was 2.6–3.7:1 under the old luminance > 150 cut.
    expect(getCardTextTone(CARD_PALETTE.menta)).toBe('dark');
    expect(getCardTextTone(CARD_PALETTE.turquesa)).toBe('dark');
    expect(getCardTextTone(CARD_PALETTE.coral)).toBe('dark');
  });

  it('gives every palette color and the metal finish at least 4.5:1 with its ink', () => {
    const colors = [...Object.values(CARD_PALETTE), CARD_METAL_HEX];
    for (const hex of colors) {
      const ink = getCardTextTone(hex) === 'dark' ? '#0e0e10' : '#ffffff';
      expect(getContrastRatio(ink, hex), hex).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('gives every palette color tinted by the metal finish at least 4.5:1 with its ink', () => {
    expect(getMetalTintHex('ultramar')).toBe('#4d6ce8');
    for (const key of Object.keys(CARD_PALETTE)) {
      const tinted = getMetalTintHex(key);
      const ink = getCardInkHex(key, 'metal', 'plana');
      expect(getContrastRatio(ink, tinted), key).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Regression (2026-12-14): a coral or teal gradient that runs to near-black took dark ink from
  // its first color alone, and the balance and last four disappeared in the dark corner.
  it('judges the ink on the gradient under the text, not only the first color', () => {
    expect(getCardSurfaceTone({ base: 'degradado', color: 'coral' })).toBe('light');
    expect(getCardSurfaceTone({ base: 'degradado', color: 'turquesa', secondaryColor: 'tinta' })).toBe('light');
    expect(getCardSurfaceTone({ base: 'degradado', color: 'hueso', secondaryColor: 'rosa' })).toBe('dark');
    expect(getCardSurfaceTone({ base: 'plana', color: 'coral' })).toBe('dark');
    expect(getCardSurfaceTone({ base: 'materia', color: 'menta' })).toBe('dark');
    expect(getCardInkHex('coral', 'mate', 'degradado')).toBe('#ffffff');
    expect(getCardInkHex('coral')).toBe('#0e0e10');
  });

  it('resolves palette keys and computes 12% section washes', () => {
    expect(resolveCardHex('coral')).toBe(CARD_PALETTE.coral);
    expect(resolveCardHex('#abc')).toBe('#aabbcc');
    expect(resolveCardHex('invalid')).toBe(CARD_PALETTE.ultramar);
    expect(hexToWash('#1f4bff')).toBe('rgba(31, 75, 255, 0.12)');
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('rgb(128, 128, 128)');
  });

  it('computes material, metallic override, and pointer sheen styles', () => {
    const materia = getCardBackgroundStyle({ base: 'materia', color: CARD_PALETTE.ultramar });
    expect(String(materia.backgroundImage)).toContain('linear-gradient(155deg');

    const metal = getCardBackgroundStyle({
      base: 'plana',
      color: CARD_PALETTE.coral,
      finish: 'metal',
    });
    // Metal tints the chosen color and keeps the chosen base (plan step 8).
    expect(metal.backgroundColor).toBe(getMetalTintHex(CARD_PALETTE.coral));
    expect(metal.backgroundColor).not.toBe(CARD_METAL_HEX);
    expect(metal.backgroundColor).not.toBe(CARD_PALETTE.coral);
    const metalGradient = getCardBackgroundStyle({
      base: 'degradado',
      color: 'ultramar',
      secondaryColor: 'tinta',
      finish: 'metal',
    });
    expect(String(metalGradient.backgroundImage)).toContain(getMetalTintHex('ultramar'));
    expect(String(metalGradient.backgroundImage)).toContain(getMetalTintHex('tinta'));

    expect(getCardSheenStyle('plana', 'mate', 30, 20)).toBeNull();
    expect(String(getCardSheenStyle('materia', 'mate', 30, 20)?.backgroundImage)).toContain(
      'radial-gradient(circle at 30% 20%',
    );
  });

  it('labels savings accounts cleanly as Ahorro (U1) and maps DB patterns', () => {
    expect(accountTypeKey('savings')).toBe('savings');
    expect(accountTypeKey('checking')).toBe('checking');
    expect(accountTypeKey('credit_card')).toBe('credit_card');
    expect(accountTypeKey('cash')).toBe('cash');
    expect(accountTypeKey('investment')).toBe('investment');
    expect(accountTypeKey('weird')).toBe('other');

    expect(mapDbPatternToCardShape('solid')).toBe('none');
    expect(mapDbPatternToCardShape('geometric')).toBe('geo');
    expect(mapDbPatternToCardShape('mesh')).toBe('malla');
  });

  // Owner's decision (2026-11): soft curves by default instead of the busy logo pattern; a
  // shape someone chose is always kept.
  it('a card without a stored shape gets curves, never the logo pattern', () => {
    expect(mapDbPatternToCardShape(undefined)).toBe('curve');
    expect(mapDbPatternToCardShape(null)).toBe('curve');
    expect(mapDbPatternToCardShape('not-a-shape')).toBe('curve');
  });

  // Owner's decision (2026-12-14): the logo-leaf pattern is retired; a leftover value gets curves.
  it('the retired leaf pattern falls back to curves', () => {
    expect(mapDbPatternToCardShape('hojas')).toBe('curve');
  });

  // B2: three new accounts of different kinds should not look alike.
  it('with no stored shape, the account type picks the default', () => {
    expect(mapDbPatternToCardShape(null, 'savings')).toBe('curve');
    expect(mapDbPatternToCardShape(null, 'checking')).toBe('lines');
    expect(mapDbPatternToCardShape(null, 'credit_card')).toBe('geo');
    expect(mapDbPatternToCardShape(undefined, 'cash')).toBe('dots');
    expect(mapDbPatternToCardShape('hojas', 'credit_card')).toBe('curve');
    const shapes = new Set(['savings', 'credit_card', 'cash'].map((type) => mapDbPatternToCardShape(null, type)));
    expect(shapes.size).toBe(3);
    expect(defaultPatternForType('credit_card')).toBe('geometric');
    expect(defaultPatternForType(undefined)).toBe(defaultPatternForType('other'));
  });

  it('a chosen shape is kept, whatever the account type', () => {
    expect(mapDbPatternToCardShape('waves', 'credit_card')).toBe('waves');
    expect(mapDbPatternToCardShape('solid', 'cash')).toBe('none');
  });

  it('a chosen shape is kept', () => {
    expect(mapDbPatternToCardShape('dots')).toBe('dots');
    expect(mapDbPatternToCardShape('waves')).toBe('waves');
    expect(mapDbPatternToCardShape('lines')).toBe('lines');
    expect(mapDbPatternToCardShape('curve')).toBe('curve');
  });

  it('never duplicates the account type in both top corners when there is no bank', () => {
    expect(
      resolveCardHeader({ bankName: null, bankLogoUrl: null, typeLabel: 'Ahorro' }),
    ).toEqual({ leftLabel: 'Ahorro', showRightType: false });

    expect(
      resolveCardHeader({ bankName: '  ', bankLogoUrl: null, typeLabel: 'Efectivo' }),
    ).toEqual({ leftLabel: 'Efectivo', showRightType: false });

    expect(
      resolveCardHeader({ bankName: 'Banco Popular', bankLogoUrl: null, typeLabel: 'Ahorro' }),
    ).toEqual({ leftLabel: 'Banco Popular', showRightType: true });

    expect(
      resolveCardHeader({ bankName: 'BHD', bankLogoUrl: '/banks/bhd.svg', typeLabel: 'Crédito' }),
    ).toEqual({ leftLabel: null, showRightType: true });
  });

  it('does not repeat a name that is already the type (a cash account called «Efectivo»)', () => {
    expect(
      resolveCardHeader({ bankName: null, bankLogoUrl: null, typeLabel: 'Efectivo', name: ' efectivo ' }),
    ).toEqual({ leftLabel: null, showRightType: false });
    expect(
      resolveCardHeader({ bankName: null, bankLogoUrl: null, typeLabel: 'Efectivo', name: 'Billetera' }),
    ).toEqual({ leftLabel: 'Efectivo', showRightType: false });
  });
});

describe('cardNumberText', () => {
  it('cash shows no invented number; a debit card keeps its dots; digits win', () => {
    expect(cardNumberText({ last4: null, debitCard: false, accountType: 'cash' })).toBeNull();
    expect(cardNumberText({ last4: null, debitCard: true, accountType: 'checking' })).toBe('•••• ····');
    expect(cardNumberText({ last4: '4821', debitCard: false, accountType: 'cash' })).toBe('•••• 4821');
    expect(cardNumberText({ last4: null, debitCard: false, accountType: 'savings' })).toBe('•••• 0000');
  });
});

// B1: the bottom bar's active tab is marked in the colour of the card in focus.
describe('getNavMarkColor', () => {
  it('uses the card colour when it stands out on the bar', () => {
    expect(getNavMarkColor('ultramar', 'light')).toBe(CARD_PALETTE.ultramar);
    expect(getNavMarkColor('#e4572e', 'dark')).toBe('#e4572e');
  });

  it('falls back to ink when there is no card or its colour would vanish on the bar', () => {
    expect(getNavMarkColor(null, 'light')).toBeNull();
    expect(getNavMarkColor('tinta', 'dark')).toBeNull();
    expect(getNavMarkColor('hueso', 'light')).toBeNull();
  });

  it('every colour it returns has at least 3:1 against the bar', () => {
    for (const theme of ['light', 'dark'] as const) {
      const surface = theme === 'light' ? '#ffffff' : '#202024';
      for (const hex of Object.values(CARD_PALETTE)) {
        const mark = getNavMarkColor(hex, theme);
        if (mark) expect(getContrastRatio(mark, surface)).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

// The active tab sits on a tile tinted with the card colour, and its icon stays readable on it.
describe('getNavTileColor', () => {
  it('mixes a little of the mark colour into the bar', () => {
    expect(getNavTileColor('#1f4bff', 'light')).toBe('#dbe2ff');
    expect(getNavTileColor('#1f4bff', 'dark')).toBe('#202a59');
  });

  it('uses a quiet ink when there is no card colour', () => {
    expect(getNavTileColor(null, 'light')).toBe('#ececec');
    expect(getNavTileColor(null, 'dark')).toBe('#39393c');
  });

  it('keeps the icon readable on every tile', () => {
    for (const theme of ['light', 'dark'] as const) {
      const ink = theme === 'light' ? '#0e0e10' : '#f4f3ef';
      for (const hex of Object.values(CARD_PALETTE)) {
        const tile = getNavTileColor(getNavMarkColor(hex, theme), theme);
        expect(getContrastRatio(ink, tile)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
