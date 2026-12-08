import type { PdfTextItem } from '../text-rows.ts'

/**
 * Fictitious statements with the layout of each bank's PDF (positions as pdf.js reports them).
 * No real person, card, merchant or amount: values are invented and add up like a real statement.
 */

type Row = [y: number, cells: [x: number, text: string][]]

function page(n: number, rows: Row[]): PdfTextItem[] {
  return rows.flatMap(([y, cells]) => cells.map(([x, text]) => ({ page: n, x, y, text })))
}

export const LAFISE_DUAL: PdfTextItem[] = page(1, [
  [682, [[545, 'Hoja:'], [588, '1']]],
  [664, [[47, 'CLIENTE DEMO'], [377, 'Tipo de tarjeta:'], [443, 'VISA CLASICA']]],
  [652, [[377, 'No. de tarjeta:'], [443, 'XXXXXXXXXXXX4321']]],
  [640, [[377, 'Fecha de corte'], [443, '10/11/2026']]],
  [617, [[35, 'Visitanos en: https://www.lafise.com/BLRD']]],
  [599, [[227, 'ESTADO DE CUENTA']]],
  [572, [[77, 'Crédito'], [161, 'Balance']]],
  [566, [[29, 'Moneda'], [239, 'Pagos/créditos'], [329, 'Compras/Débito'], [432, 'Balance al corte'], [522, 'Pague antes del']]],
  [560, [[77, 'disponible'], [161, 'anterior']]],
  [541, [[29, 'RD$'], [93, '11,265.50'], [183, '10,000.00'], [272, '2,500.00'], [368, '1,234.50'], [464, '8,734.50']]],
  [530, [[538, '7/12/26']]],
  [517, [[29, 'US$'], [112, '87.01'], [212, '5.00'], [296, '5.00'], [384, '12.99'], [480, '12.99']]],
  [480, [[29, 'Fecha'], [173, 'No de']]],
  [474, [[89, 'Fecha entrada'], [312, 'Concepto'], [461, 'Débito'], [539, 'Crédito']]],
  [469, [[29, 'transacción'], [173, 'Referencia']]],
  [458, [[173, 'XXXXXXXXXXXX4321'], [296, 'CLIENTE DEMO']]],
  [437, [[179, 'Transacciones de Dólares US$']]],
  [420, [[26, '12/10/2026'], [100, '12/10/2026'], [191, 'STREAMING DEMO'], [484, '12.99'], [569, '0.00']]],
  [410, [[26, '15/10/2026'], [100, '15/10/2026'], [191, 'ABONO A SU CUENTA .... G; 5.00'], [489, '0.00'], [569, '5.00']]],
  [392, [[239, '**Total transacciones en Dólares US$**'], [483, '12.99'], [568, '5.00']]],
  [374, [[179, 'Transacciones en Pesos RD$']]],
  [357, [[26, '2/10/2026'], [100, '3/10/2026'], [191, 'SUPERMERCADO DEMO'], [479, '734.50'], [569, '0.00']]],
  [347, [[26, '5/10/2026'], [100, '5/10/2026'], [191, 'ABONO A SU CUENTA ..; 2,500.00'], [489, '0.00'], [552, '2,500.00']]],
  [337, [[31, '1/11/2026'], [105, '1/11/2026'], [191, 'CARGO ANUAL DEMO'], [479, '500.00'], [569, '0.00']]],
  [268, [[247, '**Total transacciones en pesos RD$**'], [468, '1,234.50'], [548, '2,500.00']]],
  [242, [[23, '***INFORMACION PUNTOS***'], [311, 'BALANCES PROMEDIOS']]],
  [218, [[23, 'Puntos ganados del mes'], [190, '10'], [215, 'Balance Promedio consumo mes anterior en RD$'], [531, '9,000.00']]],
  [127, [[23, 'Moneda'], [89, 'Tasa anual'], [155, 'Cuotas'], [397, 'Interés si opta por']]],
  [121, [[222, 'Monto vencido'], [317, 'Pago mínimo'], [497, 'Balance total a pagar']]],
  [115, [[98, 'interés'], [155, 'vencidas'], [404, 'financiamiento']]],
  [97, [[29, 'RD$'], [104, '60.00'], [131, '%'], [178, '0'], [280, '0.00'], [344, '1,000.00'], [449, '100.00'], [548, '8,734.50']]],
  [79, [[29, 'US$'], [104, '60.00'], [131, '%'], [178, '0'], [280, '0.00'], [364, '5.00'], [460, '0.30'], [563, '12.99']]],
])

/** The same card with dollars unused: only the peso statement comes out. */
export const LAFISE_PESOS_ONLY: PdfTextItem[] = LAFISE_DUAL
  .filter((i) => !(i.y === 420 || i.y === 410 || i.y === 392))
  .map((i) =>
    i.y === 517 && i.x > 100 ? { ...i, text: i.x === 112 ? '100.00' : '0.00' }
      : i.y === 79 && i.x > 300 ? { ...i, text: '0.00' }
        : i,
  )

const QIK_FOOTER = (n: number, of: number): Row[] => [
  [58, [[30, 'www.qik.com.do']]],
  [51, [[30, 'Qik Banco Digital Dominicano, S.A. - Banco Múltiple. RNC: 0-00-00000-0']]],
  [43, [[30, 'Av. Demo, #1, Santo Domingo'], [517, `Pág ${n} - ${of}`]]],
]

export const QIK_CARD: PdfTextItem[] = [
  ...page(1, [
    [762, [[487, 'Período: 16 oct - 15 nov 2026']]],
    [752, [[30, 'Hola,'], [69, 'Cliente Demo'], [486, 'Fecha de corte: 15 nov 2026']]],
    [739, [[476, 'Límite Aprobado: RD$ 20,000.00']]],
    [731, [[30, 'Este es tu estado de cuenta de'], [162, 'Octubre.']]],
    [711, [[30, 'Número de tarjeta:']]],
    [701, [[30, '************4321']]],
    [658, [[209, 'Balance al corte'], [334, 'Monto mínimo a pagar'], [464, 'Balance al corte anterior']]],
    [652, [[69, 'Fecha Límite de Pago']]],
    [640, [[195, 'RD$ 1,520.00'], [337, 'RD$ 150.00'], [480, '500.00']]],
    [633, [[71, '11 dic 2026']]],
    [575, [[215, 'Resumen de lo que pasó en el período']]],
    [541, [[59, 'Compras y retiros'], [243, 'Pagos realizados en el mes'], [428, 'Cashback ganado']]],
    [529, [[59, 'RD$ 1,550.00'], [243, 'RD$ 530.00'], [428, 'RD$ 30.00']]],
    [477, [[46, 'Fecha'], [134, 'Entrada'], [224, 'Descripción'], [527, 'Monto']]],
    [457, [[46, '13/10/2026'], [134, '16/10/2026'], [224, 'Supermercado Demo Santo Domingododom'], [503, 'RD$ 1,000.00']]],
    [436, [[46, '21/10/2026'], [134, '21/10/2026'], [224, 'Payment Return/prepaid Activation And Load/prepaid Load -'], [513, '- RD$ 30.00']]],
    [428, [[224, 'Recompensas Qik Rebate Modom']]],
    ...QIK_FOOTER(1, 2),
  ]),
  ...page(2, [
    [770, [[46, 'Fecha'], [133, 'Entrada'], [221, 'Descripción'], [527, 'Monto']]],
    [750, [[46, '31/10/2026'], [133, '31/10/2026'], [221, 'Pago A Tarjeta - Cuenta De Ahorro Qik'], [499, '- RD$ 500.00']]],
    [730, [[46, '04/11/2026'], [133, '05/11/2026'], [221, 'Tienda Demo Santo Domingododom'], [510, 'RD$ 550.00']]],
    [373, [[251, 'Información Adicional']]],
    [343, [[252, 'Balance promedio diario del mes:']]],
    [325, [[264, 'RD$ 1,000.00'], [454, 'RD$ 50.00']]],
    ...QIK_FOOTER(2, 2),
  ]),
]
