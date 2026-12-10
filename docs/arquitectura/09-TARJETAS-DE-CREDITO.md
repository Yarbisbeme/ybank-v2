# 09 — Tarjetas de crédito (bimoneda, corte, pago mínimo)

> Estado: **diseño aprobado** (decisiones del dueño en §8) · Fecha: 2026-11-28
> Origen: caso real en producción. Una tarjeta bimoneda se registró como dos tarjetas independientes. Un pago del saldo en dólares hecho desde pesos dejó la tarjeta USD con saldo a favor, y la app lo mostró como disponible para gastar.

## 1. Cómo funciona una tarjeta de crédito en RD

- **Un plástico, dos saldos.** Las tarjetas internacionales llevan un saldo en **pesos** y otro en **dólares**. Lo que se compra en USD (o en otra moneda extranjera, que el banco convierte a USD) va al saldo en dólares. El resto va al saldo en pesos.
- **Límite compartido** (confirmado por el dueño para su tarjeta): un solo límite, en pesos. Lo gastado en dólares también lo consume, convertido a la tasa del banco. Otras tarjetas tienen **límites separados**; el modelo lo deja previsto (§4.1).
- **Ciclo mensual:**
  1. Día de **corte**: el banco "congela" el saldo y emite el estado de cuenta.
  2. **Fecha límite de pago**: unos ~20 días después.
  3. Si se paga el **balance al corte** completo antes de esa fecha, no hay intereses.
  4. Si se paga menos (mínimo o más), se cobran intereses sobre lo pendiente en el corte siguiente.
- **El saldo en dólares** se puede pagar en dólares (desde una cuenta USD) o en pesos. En pesos, el banco convierte a su tasa.

## 2. Conceptos que la app debe mostrar

| Concepto | En pesos | En dólares | De dónde sale |
|---|---|---|---|
| **Límite de crédito** | ✔ (compartido) | — | Lo ingresa el usuario |
| **Saldo adeudado** (deuda actual) | ✔ | ✔ | **Calculado**: saldo de cada cuenta (negativo = deuda) |
| **Saldo a favor** (sobrepago) | ✔ | ✔ | **Calculado**: saldo positivo. Se muestra aparte, **no** como "disponible" |
| **Disponible para compras** | ✔ | — | **Calculado**: límite − deuda RD$ − deuda US$ × tasa |
| **Balance al corte** (pago para no generar intereses) | ✔ | ✔ | **Calculado** del historial: saldo a la fecha del último corte |
| **Pendiente del corte** | ✔ | ✔ | **Calculado**: balance al corte − pagos recibidos desde el corte |
| **Pago mínimo** | ✔ | ✔ | **Lo ingresa el usuario** desde el estado de cuenta, o llegará por la ingesta de correos (doc 06). Cada banco lo calcula a su manera (porcentaje, intereses, cargos), así que la app no lo inventa |
| **Fecha de corte / fecha límite** | — | — | El usuario ingresa el día de corte (`cutoff_day`, existe) y el día límite (`payoff_day`, **existe en la BD pero la app no lo usa**) |
| **Días para pagar** | — | — | **Calculado** |
| **Intereses y cargos** | ✔ | ✔ | Movimientos de gasto con categoría propia ("Intereses y cargos de tarjeta"). Hoy: a mano o con ajuste. Con la ingesta: desde el correo |

> La **tasa** del disponible es la que la app ya usa (`getSmartRate`, márgenes por banco). Es una aproximación: la pantalla dice "≈". La exacta la aplica el banco.

## 3. Casos de uso

### 3.1 Crear la tarjeta

| # | Caso | Qué pide la app | Qué crea |
|---|---|---|---|
| C1 | Tarjeta **solo en pesos** | Banco, nombre, últimos 4, red, **límite**, **día de corte**, **día límite**, **disponible hoy** | 1 cuenta `credit_card` DOP |
| C2 | Tarjeta **bimoneda** (lo normal) | Lo de C1, más el interruptor "Tiene saldo en dólares" y **lo que debe hoy en US$** | 2 cuentas enlazadas: principal DOP (con el límite) + secundaria USD (sin límite) |
| C3 | Tarjeta **solo en dólares** (poco común) | Como C1, en USD | 1 cuenta USD |
| C4 | **Convertir** una tarjeta existente en bimoneda / **enlazar** dos existentes (el caso del dueño) | Elegir la tarjeta en pesos y la de dólares | Enlaza; el límite queda solo en la principal |
| C5 | **Desenlazar / archivar** | — | Archivar la principal archiva las dos |

Reglas:
- Deuda inicial en pesos = límite − disponible − deuda US$ × tasa.
- La apertura no es un gasto: se guarda como saldo inicial, como hoy.

### 3.2 Gastar con la tarjeta

| # | Caso | Cómo se registra |
|---|---|---|
| G1 | Compra en pesos | Gasto en la cuenta DOP de la tarjeta |
| G2 | Compra en dólares o en otra moneda (online, viaje) | Gasto en la cuenta **USD**, por el monto que cobra el banco en US$ |
| G3 | Avance de efectivo | Transferencia tarjeta → cuenta propia o efectivo, más el cargo por avance como gasto. Exenta del 0.15/0.20 % (retiro del titular, doc 03) |
| G4 | Intereses, comisiones, seguros, ITBIS de cargos | Gasto con categoría "Intereses y cargos de tarjeta", en la moneda en que lo cobran |
| G5 | Devolución del comercio | Reduce la deuda. **Decisión pendiente** (§8): cómo cuenta en los reportes |
| G6 | Compras en cuotas o extrafinanciamiento | **Fuera de alcance** en esta etapa. Se registra la compra completa |

En la UI se elige **la tarjeta** y luego **la moneda** (RD$ / US$). La app usa la cuenta correspondiente, y el usuario nunca ve "dos tarjetas".

### 3.3 Pagarle a la tarjeta

| # | Caso | Cómo se registra | Impuesto DGII |
|---|---|---|---|
| P1 | Pago del saldo en **pesos** desde cuenta en pesos | Pago → cuenta DOP de la tarjeta | Grava (pago de tarjeta propia) |
| P2 | Pago del saldo en **dólares** desde cuenta en dólares | Pago → cuenta USD | Grava |
| P3 | Pago del saldo en **dólares desde pesos** (el caso de hoy) | Sale RD$ (+ impuesto), llega US$ a la tasa del banco. **La tasa debe poder editarse** con la que aparece en el comprobante | Grava, en pesos |
| P4 | Pago desde **otro banco** | Igual que P1–P3 | Grava |
| P5 | Pago en **efectivo** en sucursal | Pago desde la cuenta de efectivo | **No grava** (no es transferencia electrónica). Hoy la app lo grava: hay que agregar la exención |
| P6 | Atajos: **pagar mínimo / pagar balance al corte / pagar todo** | El formulario precarga el monto | — |
| P7 | **Sobrepago** | Queda saldo a favor, se muestra como tal | — |

### 3.4 Durante el mes

- **Recordatorio:** "Tu pago vence en N días: RD$ X y US$ Y". Ya existe una alerta de corte básica.
- **Después del corte:** el balance al corte se fija y se "consume" con los pagos que llegan.
- **Conciliar con el banco:** si no cuadra, el usuario edita los saldos y se registra un "Ajuste de saldo" (ya existe).

## 4. Modelo de datos propuesto

### 4.1 Tarjeta bimoneda = dos cuentas enlazadas
- `accounts.linked_card_id uuid` → apunta a la cuenta principal. La secundaria (USD) apunta a la principal (DOP).
- Reglas en la BD: ambas `credit_card`, mismo usuario, monedas distintas, un solo nivel, como máximo una secundaria por moneda.
- **Límite compartido:** solo la principal tiene `credit_limit`, y la secundaria lo tiene en NULL. El requisito "límite obligatorio" (#33) se exige solo a la principal. Para límites separados (otras tarjetas), la secundaria podría tener el suyo, y se decide con una columna `limit_mode` cuando haga falta. No ahora.

**Por qué dos cuentas y no una cuenta con dos saldos:**
- Todo el motor trabaja con una moneda por cuenta: saldos, impuesto, métricas, ajustes, `save_transaction`.
- Con dos cuentas no se reescribe nada y cada movimiento sigue en su moneda.
- La "tarjeta única" es una vista y una regla de negocio encima.

### 4.2 Corte y pago mínimo
- `payoff_day` ya existe: se usa como **día límite de pago**.
- Nueva tabla `card_statements` (un registro por corte), con lo que la app **no puede calcular sola**:
  `card_id, cutoff_date, due_date, minimum_payment_dop, minimum_payment_usd, statement_balance_dop?, statement_balance_usd?, source ('manual' | 'bank_email')`.
  - Si el usuario o el correo dan el balance al corte, **manda el banco**. Si no, se calcula del historial.

### 4.3 Funciones (en la BD, para web y móvil)
- `credit_card_summary(card_id, usd_rate)` devuelve:
  - deuda RD$ / US$ y saldo a favor RD$ / US$;
  - límite, disponible ≈ RD$ y % usado;
  - último corte, fecha límite, días restantes;
  - balance al corte RD$ / US$ y pendiente RD$ / US$;
  - pago mínimo RD$ / US$, si hay estado de cuenta.
- `link_credit_cards(primary, secondary)` para el caso C4.
- La creación de una tarjeta bimoneda (C2) va en una sola llamada atómica, que crea las dos cuentas y las enlaza.
- La exención de impuesto para pagos desde efectivo (P5) va en `classify_transfer` / `tax_rule_exemptions`.

## 5. Pantallas (para la sesión de UI)

- **Tarjeta (frente):**
  - "Disponible ≈ RD$ X" en grande.
  - Debajo: "Debes RD$ A · US$ B".
  - Si hay saldo a favor: "Saldo a favor US$ C".
- **Resumen de la tarjeta:**
  - Bloque **"Próximo pago"**: fecha límite y días restantes, balance al corte RD$ / US$, pendiente, pago mínimo RD$ / US$.
  - Botones **Pagar mínimo / Pagar al corte / Pagar todo**.
- **Crear / editar:**
  - Límite, día de corte, día límite.
  - Disponible RD$, más (si es bimoneda) deuda US$.
  - Interruptor "Tiene saldo en dólares".
- **Registrar gasto / pago:** al elegir una tarjeta bimoneda aparece el selector **RD$ / US$**. En pagos entre monedas, la **tasa se puede editar**.
- **Estado de cuenta:** "Registrar corte": pago mínimo y balance al corte, opcionales, desde el estado de cuenta.

## 6. Qué NO cubre esta etapa

- Cuotas y extrafinanciamiento (G6).
- Cálculo propio de intereses (los da el banco).
- Tarjetas adicionales / suplementarias.
- Varias monedas extranjeras: todo lo extranjero se trata como USD, como hacen los bancos.

## 7. Fases

| Fase | Qué | Quién |
|---|---|---|
| T1 ✅ | Enlace bimoneda + límite compartido + `credit_card_summary` (deudas, saldo a favor, disponible) + creación atómica + enlazar existentes (C4) | Backend (`20261129100000_dual_currency_cards.sql`) |
| T2 ✅ | Corte: `payoff_day` en uso, `card_statements`, balance al corte, pendiente, pago mínimo manual (`credit_card_cycle`, `record_card_statement`). Los atajos de pago van en T4 | Backend (`20261129120000_card_statement_cycle.sql`) |
| T3 ✅ | Exención de impuesto para pagos desde efectivo (P5, `cash_deposit`); el servidor acepta la tasa corregida (`exchangeRate`) en pagos entre monedas (P3). El campo en el formulario va en T4 | Backend (`20261129140000_cash_card_payments.sql`) |
| T4 | Pantallas de §5 | UI |
| T5 | Corte y pago mínimo desde el correo del banco | Ingesta (doc 06) |

Datos del dueño:
- Enlazar sus dos tarjetas (C4) cuando esté T1, con su autorización.
- La tarjeta USD ya se puso en 0 con un ajuste (2026-11-28).

## 8. Decisiones del dueño (2026-11-28)

1. **Cashback:** cuenta como **ingreso** (dinero que entró) y se registra en la tarjeta, que baja la deuda. **Devolución de una compra** (sugerido, a confirmar): resta del gasto del mes, porque deshace una compra.
2. **Pago en efectivo en sucursal:** **no lleva el impuesto**. Confirmado con la guía de la DGII: lo gravado es el "débito a cuenta para pago de tarjeta de crédito" (transferencias, cheques, débitos automáticos). Un pago en efectivo no debita ninguna cuenta. La misma guía confirma que los **consumos con tarjeta están exentos**. Fuente: [DGII, Guía 21 — Impuesto a la emisión de cheques](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/Otros/Documents/1-Guia%2021-Impuesto%20a%20la%20emisi%C3%B3n%20de%20cheques.pdf). La tasa vigente es 0.20 % (Ley 30-26).
3. **Fecha límite de pago:** el **mismo día cada mes** (`payoff_day`).
4. **Tasa en pagos US$ desde pesos:** la app **propone** su tasa y el usuario **puede corregirla** con la del comprobante.
5. **Orden:** T1 → T2 → T3 → T4.

## Salud de crédito en Inicio (`credit_health`, `20261201280000_credit_health.sql`) ✅

Auditoría H1 (doc 07): el navegador sumaba los límites, convertía dólares con la tasa en TypeScript y contaba los días al corte por su cuenta (un corte hoy decía "30 días"; sin día de corte inventaba el 30). `rpc('credit_health', { p_currency })` lo devuelve calculado en Postgres, igual para web y móvil: `total_limit`, `total_used`, `used_percent`, `cards_counted`, `cards_without_limit`, `rate_missing`, `next_cutoff`, `days_to_cutoff`, `next_cutoff_account_id`.

Escenarios (pruebas: `supabase/tests/credit_health.test.sql`):
- **H1** Tarjetas en pesos y en dólares se suman en la moneda pedida, la otra convertida a la tasa de su banco; el % es usado / límite.
- **H2** Una tarjeta sin límite no entra en el medidor; se cuenta aparte (`cards_without_limit`).
- **H3** Un corte que cae **hoy** es hoy (0 días), no el mes siguiente.
- **H4** En dólares, las de pesos se convierten al revés.
- **H5** Sin tasa no se inventan totales mezclando monedas (`rate_missing`, totales NULL); el corte sí se conoce.
- **H6** Cada persona ve solo sus tarjetas; sin día de corte no se inventa uno (NULL).
- **H7** El próximo corte es el de una tarjeta **con deuda**: una tarjeta que no debe nada no anuncia su corte (escenario aprobado por el dueño; `20261201300000_credit_health_cutoff_with_debt.sql`).

## Lo pendiente del corte: sin inventar y con devoluciones (`20261209700000_card_cycle_unknown_and_credits.sql`)

Aprobado por el dueño el 2026-12-09. `credit_card_cycle` ya calculaba el corte, la fecha límite, el balance al corte y lo pendiente (la propuesta `docs/propuestas/pago-tarjeta-por-corte.md` quedó reemplazada por ella). Dos huecos, medidos el mismo día:

1. **Corte inventado en tarjetas nuevas.** Una tarjeta agregada **después** de su último corte tomaba como balance al corte la deuda con que se creó, aunque parte de ella fueran compras posteriores al corte. En producción le pasaba a las 2 tarjetas activas.
2. **Las devoluciones no bajaban lo pendiente.** Solo contaban los pagos (transferencias a la tarjeta); una devolución del comercio o un cashback después del corte dejaban "te faltan" por encima de lo necesario.

Reglas:
- Si la historia de la tarjeta (`history_from`, o el día en que se creó) empieza **después** del último corte y el banco no dio el balance de ese corte (`card_statements`), el balance al corte y lo pendiente son **desconocidos**: `statement_source = 'unknown'` y esos campos en NULL. Lo pagado sí se cuenta. La pantalla pide el dato del estado (anotarlo o importarlo); nunca muestra "al día" ni un monto inventado. Desde el corte siguiente se calcula del historial.
- Cuenta como **pagado** todo lo que entra a la tarjeta después del corte: pagos (transferencias) y abonos (`income` en la tarjeta: devoluciones, cashback). Un **ajuste de saldo** no es un pago.

Escenarios (pruebas: `supabase/tests/card_cycle_unknown_and_credits.test.sql`):
- **K1** *Dado* una tarjeta que corta el 5 y se agrega el 9 debiendo 3,000, *cuando* se pide su ciclo, *entonces* el balance al corte y lo pendiente son desconocidos (`unknown`), y la fecha límite sí se conoce.
- **K2** *Dado* K1, *cuando* se paga 1,000 el día 10, *entonces* lo pagado es 1,000 y lo pendiente sigue desconocido.
- **K3** *Dado* K1, *cuando* se anota el balance del estado del banco (2,500), *entonces* manda el banco: pendiente 1,500 tras el pago de K2.
- **K4** *Dado* K1, *cuando* llega el corte siguiente, *entonces* el ciclo se calcula del historial (`computed`).
- **K5** *Dado* una tarjeta bimoneda nueva en la que el banco solo dio el balance en pesos, *entonces* los pesos se conocen y los dólares son desconocidos.
- **K6** *Dado* una tarjeta con historia desde antes del corte que cortó con 4,000, *cuando* el comercio devuelve 1,000 después del corte, *entonces* lo pagado es 1,000 y lo pendiente 3,000.
- **K7** *Dado* K6, *cuando* se ajusta el saldo después del corte, *entonces* lo pagado no cambia.
- **K8** *Dado* K6, una devolución **antes** del corte ya está dentro del balance al corte: no cuenta como pagada.
- **K9** Una tarjeta creada desde su estado de cuenta (historia desde antes del corte) se calcula normal, no queda desconocida.

**Tope: lo que se debe hoy** (`20261209800000_card_cycle_pending_capped_by_debt.sql`, aprobado por el dueño el 2026-12-09). En staging, una LAFISE bimoneda saldada (debe 0 en pesos y en dólares) decía "venció hace 2 días": se agregó después de su corte y solo se anotó el balance en pesos, así que el lado en dólares quedaba desconocido y la fecha límite ya había pasado. Regla: lo pendiente de un corte, y el mínimo pendiente, **nunca pasan de lo que la tarjeta debe hoy** en esa moneda; **sin deuda hoy, lo pendiente es 0**, aunque el balance del corte sea desconocido.

Escenarios (pruebas: `supabase/tests/card_cycle_pending_capped_by_debt.test.sql`):
- **L1** *Dado* una bimoneda agregada después de su corte, con el balance del banco solo en pesos, *cuando* se salda en las dos monedas, *entonces* no queda nada pendiente en ningún lado (no "vencido").
- **L2** *Dado* un corte desconocido y una deuda hoy, *entonces* lo pendiente sigue desconocido.
- **L3** *Dado* un corte de 4,000 y un ajuste que deja 2,500 de deuda hoy, *entonces* quedan 2,500.
- **L4** *Dado* L3, *cuando* se compra después del corte, *entonces* lo pendiente es el del corte (4,000), no la deuda nueva.
- **L5** Un estado anotado y sin pagar, dentro de la deuda de hoy, se debe completo (también el mínimo).
