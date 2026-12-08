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

// Scotiabank checking account: margins carry vertical text (x < 40 and x > 555) and later pages
// repeat the header. Movements: 5,000.00 + 1,200.00 in, 3,000.00 + 70.00 + 1,500.00 out.
export const SCOTIABANK_ACCOUNT: PdfTextItem[] = [
  ...page(1, [
    [743, [[465, 'Page 1'], [497, 'of'], [510, '2']]],
    [712, [[165, 'Su CUENTA CORRIENTE Resumen de la cuenta']]],
    [653, [[13, 'CU'], [465, '20261130'], [562, '7']]],
    [646, [[65, 'CLIENTE'], [117, 'DEMO']]],
    [614, [[371, 'Número de cuenta:'], [492, '11122233344']]],
    [591, [[371, 'Periodo de Estado:'], [461, '31OCT26 a 30NOV26']]],
    [549, [[49, '11122233344 - CUENTA CORRIENTE - DOP']]],
    [512, [[49, 'Número de Depósitos'], [260, '2'], [277, 'Cargos por Servicio'], [498, 'RD$ 70.00']]],
    [496, [[49, 'Depósitos'], [206, 'RD$ 6,200.00'], [277, 'Cargo por Estado de'], [507, 'RD$ 0.00']]],
    [469, [[49, 'Número de Retiros'], [260, '3'], [277, 'Interés Pagado Total'], [507, 'RD$ 0.00']]],
    [453, [[49, 'Retiros'], [206, 'RD$ 4,570.00'], [277, 'Tasa de Interés'], [518, '0.00%']]],
    [40, [[49, '®Marca registrada de The Bank of Nova Scotia']]],
  ]),
  ...page(2, [
    [743, [[465, 'Page 2'], [497, 'of'], [510, '2']]],
    [692, [[48, 'CLIENTE'], [87, 'DEMO'], [439, 'Telescotia 809-000-0000']]],
    [681, [[48, '11122233344']]],
    [666, [[440, 'www.scotiabank.com/do']]],
    [621, [[49, 'Fecha de la'], [113, 'Descripción'], [373, 'Cantidad'], [522, 'Balance']]],
    [594, [[13, 'RRI'], [346, 'CRÉDITO'], [428, 'DÉBITO'], [562, '0']]],
    [580, [[113, 'Balance Inicial'], [490, 'RD$ 1,000.00']]],
    [567, [[49, '02NOV'], [113, 'Deb Transf / Pago'], [411, 'RD$ 3,000.00 -']]],
    [558, [[113, 'E000001.A00001, E000001.A00001']]],
    [521, [[49, '13NOV'], [113, 'CREDITO NOMINA'], [335, 'RD$ 5,000.00 +']]],
    [513, [[113, 'EMPRESA DEMO SRL']]],
    [476, [[49, '16NOV'], [113, 'CARGO POR SERVICIO'], [426, 'RD$ 70.00 -'], [520, 'RD$ 2,930.00']]],
    [467, [[113, 'Para 16NOV26']]],
    [453, [[49, '30NOV'], [113, 'CREDITO SCOTIADIRECT'], [335, 'RD$ 1,200.00 +']]],
    [430, [[49, '30NOV'], [113, 'Deb Retiro'], [411, 'RD$ 1,500.00 -'], [509, 'RD$ 2,630.00']]],
    [421, [[113, 'BANCO DEMO OFICINA'], [204, 'CENTRO 0000001']]],
    [413, [[113, '4000000000000000']]],
    [398, [[113, 'Balance Final'], [496, 'RD$ 2,630.00']]],
    [40, [[49, '®Marca registrada de The Bank of Nova Scotia']]],
  ]),
]

// Scotiabank across a new year, starting below zero: a December statement lists November.
export const SCOTIABANK_NEW_YEAR: PdfTextItem[] = page(1, [
  [614, [[371, 'Número de cuenta:'], [492, '11122233344']]],
  [591, [[371, 'Periodo de Estado:'], [462, '30NOV25 a 31DIC25']]],
  [549, [[49, '11122233344 - CUENTA CORRIENTE - DOP']]],
  [580, [[113, 'Balance Inicial'], [506, 'RD$ -25.59']]],
  [567, [[49, '30NOV'], [113, 'CREDITO SCOTIADIRECT'], [335, 'RD$ 100.00 +']]],
  [544, [[49, '15DIC'], [113, 'CARGO POR SERVICIO'], [426, 'RD$ 45.70 -']]],
  [520, [[113, 'Balance Final'], [510, 'RD$ 28.71']]],
  [40, [[49, '®Marca registrada de The Bank of Nova Scotia']]],
])

// APAP savings account (opened with its password): no opening balance is printed.
export const APAP_SAVINGS: PdfTextItem[] = page(1, [
  [749, [[210, 'ESTADO DE CUENTA DE AHORRO'], [533, 'PÁG. 1']]],
  [728, [[49, 'Nombre'], [110, 'Número de Cuenta'], [205, 'Moneda'], [263, 'Número de Cuenta'], [367, 'TAE'], [401, 'Balance Disponible'], [493, 'Fecha de Corte']]],
  [718, [[283, 'Regional']]],
  [700, [[50, 'CLIENTE'], [126, '******9876'], [213, 'DOP'], [251, 'DO00********************'], [363, '0.10%'], [425, '2,350.25'], [499, '30/11/2026']]],
  [689, [[50, 'DEMO'], [291, '9876']]],
  [649, [[49, 'Fecha de'], [116, 'Fecha de entrada'], [217, 'Número de referencia'], [356, 'Concepto'], [447, 'Débito'], [516, 'Crédito']]],
  [638, [[44, 'transacción']]],
  [621, [[44, '02/11/2026'], [126, '02/11/2026'], [211, 'REFDEMO0001'], [343, 'Credito Acuerdo'], [534, '1,500.00']]],
  [607, [[44, '10/11/2026'], [126, '10/11/2026'], [213, 'REFDEMO0002'], [338, 'Retiro Cajero'], [462, '400.00']]],
  [593, [[44, '30/10/2026'], [126, '01/11/2026'], [213, '9876-20261031'], [338, 'INTERES CREDITO'], [543, '0.25']]],
])

// BHD savings account (opened with its password), with two movements in its table.
export const BHD_SAVINGS: PdfTextItem[] = page(1, [
  [744, [[285, 'Ave. Demo Esq. Demo, Sto. Dgo., Rep. Dom.']]],
  [692, [[478, 'Número de cuenta']]],
  [679, [[481, 'XXXXXXX-002-5']]],
  [666, [[465, 'Número de cuenta regional']]],
  [654, [[451, 'DO00BCBH000000000XXXXXXX0025']]],
  [648, [[55, 'CLIENTE DEMO']]],
  [642, [[493, 'Moneda']]],
  [629, [[499, 'RD$']]],
  [617, [[484, 'Fecha de corte']]],
  [604, [[488, '2026-11-30']]],
  [591, [[484, 'Balance inicial']]],
  [579, [[498, '1,000.00']]],
  [568, [[476, 'Cheques en tránsito']]],
  [564, [[281, 'Documento Emitido por el Banco Múltiple BHD, S. A.']]],
  [554, [[498, '0.00']]],
  [531, [[490, '1,300.00']]],
  [525, [[249, 'Estado de cuenta']]],
  [489, [[83, 'Valide en https://verificador.bhd.com.do/validate/']]],
  [470, [[62, 'Fecha'], [121, 'Ref.'], [233, 'Detalles'], [367, 'Débitos'], [441, 'Créditos'], [510, 'Balance']]],
  [455, [[55, '2026-11-05'], [121, 'R0001'], [180, 'DEPOSITO DEMO'], [446, '500.00'], [510, '1,500.00']]],
  [441, [[55, '2026-11-20'], [121, 'R0002'], [180, 'PAGO DEMO'], [372, '200.00'], [510, '1,300.00']]],
  [90, [[117, '0.00 CKS'], [196, '1 DEBITOS'], [406, '200.00']]],
  [78, [[196, '1 CREDITOS'], [476, '500.00']]],
])

// BHD with nothing moved in the month (the only real layout seen so far).
export const BHD_SAVINGS_EMPTY: PdfTextItem[] = BHD_SAVINGS.filter((i) => !['2026-11-05', 'R0001', 'DEPOSITO DEMO', '500.00', '2026-11-20', 'R0002', 'PAGO DEMO', '200.00', '1,500.00'].includes(i.text) || i.y < 100)
  .map((i) => (i.y === 531 ? { ...i, text: '1,000.00' } : i.y === 90 && i.x === 406 ? { ...i, text: '0.00' } : i.y === 78 && i.x === 476 ? { ...i, text: '0.00' } : i.y === 90 && i.x === 196 ? { ...i, text: '0 DEBITOS' } : i.y === 78 && i.x === 196 ? { ...i, text: '0 CREDITOS' } : i))
