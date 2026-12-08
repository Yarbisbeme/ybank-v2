# Propuesta: Tarjeta de débito visible en su cuenta

> **Estado:** pedida por el dueño el 2026-12-03 y aprobada (§6). Modelo corregido por el dueño el
> 2026-12-07: **una tarjeta por cuenta, con historial de dígitos**. **Datos implementados**
> (`20261207100000_debit_cards.sql` y `20261207200000_debit_card_one_per_account.sql`, prueba
> `supabase/tests/debit_cards.test.sql`). La interfaz la toma la sesión de frontend (fase 2).

---

## 1. Qué se pide

Una cuenta de ahorro o corriente puede tener **su** tarjeta de débito, y **sus dígitos pueden ser
distintos** a los de la cuenta. Hoy YBank ya sabe que esos dígitos son de la cuenta. Lo que falta es
ver la tarjeta como tal:

- **Solo en el editor de la cuenta** (no en el inicio ni en la lista de cuentas): la tarjeta de
  débito aparece **al lado de la cuenta**, con el componente `CardStack` que ya existe.
- **Al pasar a la tarjeta, los campos cambian** y agregan o editan los datos de esa tarjeta.
- **Al importar un estado de cuenta**, los dígitos de las tarjetas que aparezcan en él se aprenden
  solos ([`importar-estados-de-cuenta.md`](importar-estados-de-cuenta.md) §4.3).

## 2. Lo que hay hoy (verificado el 2026-12-03)

- ✅ **Tabla `account_digit_aliases`** (`20261130140000_account_digit_aliases.sql`): una cuenta puede
  responder a otros 4 dígitos. Se aprenden al confirmar en la bandeja un correo con dígitos
  desconocidos, o se agregan a mano. Nunca dos cuentas de la misma moneda con los mismos dígitos, y
  cada persona ve solo los suyos. Prueba `supabase/tests/account_digit_aliases.test.sql`.
- ✅ **Campo "dígitos de otras tarjetas"** (`CardDigitsField`) en el editor de cuenta, con el E2E
  `e2e/audit/22-card-digits.spec.ts`.
- La ingesta ya encuentra la cuenta por esos dígitos (`ingest_find_account`). **Nada de eso cambia.**
- `accounts.linked_card_id` es otra cosa: une el lado en dólares de una tarjeta de crédito
  bimoneda. No se usa para débito.

## 3. Cómo

### Reglas de cada tipo (decididas por el dueño el 2026-12-03 y el 2026-12-07)

| | Banco | Dígitos | Red | Vencimiento | Tarjeta de débito |
|---|---|---|---|---|---|
| Cuenta de ahorro / corriente | Sí | Los de la cuenta | **No** | **No** (las cuentas no vencen) | **Opcional: ninguna o una** |
| Tarjeta de débito | La de su cuenta | Los suyos | Sí | **Sí** | — |
| Tarjeta de crédito | Sí | Los suyos | Sí | **Sí** | — |
| Efectivo | **No** | No | No | No | No |

- **Una sola tarjeta de débito por cuenta, y es opcional.** Una cuenta sin tarjeta se ve y se edita
  como hoy.
- **Una tarjeta que vence o se reemplaza es la misma tarjeta:** cambian sus dígitos (y su
  vencimiento), y los dígitos viejos pasan a **historial**. El historial **no se muestra como otra
  tarjeta**, pero la ingesta lo sigue usando: un correo tardío del plástico viejo llega a su cuenta.
- **La tarjeta de crédito es una sola tarjeta.** Al renovarse (cambian sus dígitos), los viejos
  pasan al mismo historial. Una bimoneda se sigue viendo como una tarjeta, no como dos.
- **La red es de la tarjeta, no de la cuenta:** la tarjeta de una cuenta de ahorro o corriente se ve
  sin logo de red; el logo lo lleva su tarjeta de débito.
- Los vencimientos y redes que ya existen en cuentas de ahorro o corrientes **no se borran ni se
  migran**: las columnas se quedan, la UI deja de mostrarlas en esas cuentas, y si la persona agrega
  la tarjeta de débito se usan como valor inicial.
- **Fuera de alcance por ahora:** una tarjeta de débito de dos monedas (un plástico para una cuenta
  en pesos y otra en dólares). El modelo no la impide: los mismos dígitos pueden estar en una cuenta
  DOP y en una USD, cada una con su tarjeta.

### Datos

Se amplía `account_digit_aliases` en vez de crear otra tabla. Cada fila sigue siendo "unos dígitos a
los que responde esta cuenta"; se le agrega:

| Columna | Qué | Nota |
|---|---|---|
| `network` | Visa o Mastercard | Mismos valores que en `accounts`. |
| `expiry_date` | Vencimiento | Texto `MM/AA`, el formato de `accounts.expiry_date`. **Nunca** el número completo ni el CVV. |
| `is_current` | Es la tarjeta de débito de la cuenta | Un índice único parcial garantiza **una por cuenta**. Las demás filas son historial o dígitos aprendidos. |

- `source` dice de dónde salen los dígitos: `learned` (bandeja), `statement` (estado de cuenta),
  `manual` (la persona) o `replaced` (los dígitos propios que tenía la cuenta antes de cambiarlos).
- **Todo lo demás se hereda de la cuenta** y no se guarda en la tarjeta: nombre, banco, colores,
  base, acabado y figura.
- La tabla sigue sin `INSERT`/`UPDATE` directos. Todo pasa por RPC:

**`save_account_card(p_account_id, p_last4, p_network?, p_expiry_date?) → integer`**
- Solo en cuentas de ahorro o corrientes activas de la persona.
- Con los mismos dígitos de la tarjeta actual, **edita** red y vencimiento (un texto vacío significa
  "no se sabe").
- Con otros dígitos, es un **reemplazo**: la tarjeta actual pasa a historial y estos quedan como la
  tarjeta. Si la cuenta ya respondía a esos dígitos (aprendidos o de historial), esa fila se
  promueve con su origen; no se duplica.
- Devuelve cuántos correos pendientes usan esos dígitos. **No se reprocesan** (decisión del
  2026-12-01): siguen esperando confirmación y ya sugieren la cuenta.
- Errores: `ybank.last4_required`, `ybank.account_not_found`, `ybank.debit_card_account_type`,
  `ybank.card_network_invalid`, `ybank.card_expiry_invalid`, `ybank.account_digits_taken` (otra
  cuenta de esa moneda ya responde a esos dígitos, historial incluido).

**`remove_account_card(p_account_id) → void`**
- La cuenta se queda sin tarjeta. Sus dígitos pasan a historial: los correos con ellos siguen
  llegando a la cuenta.
- **Deshacer** es llamar `save_account_card` con los mismos dígitos, red y vencimiento.
- Error: `ybank.debit_card_not_found` si la cuenta no tiene tarjeta.

**Disparador `trg_accounts_keep_replaced_digits`:** cuando cambian los dígitos propios de una cuenta
(sobre todo al renovar una tarjeta de crédito), los viejos quedan como historial (`replaced`). No se
guardan si otra cuenta activa de esa moneda ya responde a ellos.

- **Nada de esto cambia saldos ni crea movimientos.** Los movimientos son de la cuenta, no de la tarjeta.
- La ingesta no cambia: busca por dígitos en la cuenta y en todas sus filas de `account_digit_aliases`.

### Interfaz (fase 2, sesión de frontend)

- Se usa **`CardStack`**, el componente que ya existe (`src/components/organisms/card-stack.ts`).
- **Sin tarjeta de débito:** el editor queda como hoy, con una sola `YCard` arriba. En los campos de
  una cuenta de ahorro o corriente hay una acción discreta, "Agregar tarjeta de débito".
- **Con tarjeta:** arriba están la cuenta y su tarjeta en el `CardStack`. Nunca hay más de dos.
- **Solo las tarjetas** (decisión del dueño): sin flechas, sin puntos y sin texto debajo.
- **Al cambiar de tarjeta, cambian los campos de abajo:** en la cuenta, los de la cuenta (sin
  vencimiento); en la tarjeta de débito, solo dígitos, red y vencimiento.
- La tarjeta de débito **se ve igual que su cuenta** (diseño heredado) y cambia solo lo técnico: sus
  dígitos, su red, su vencimiento y "Débito" donde la cuenta dice su tipo.
- **El historial no se muestra como tarjetas.** Si se muestra, es texto discreto en los campos de
  la tarjeta ("También reconoce •••• 7777").
- **Tarjeta de crédito:** una sola tarjeta en el editor, también la bimoneda.
- El campo `CardDigitsField` desaparece.
- Teclado y lector de pantalla: el `CardStack` es un `tablist` y cada tarjeta un `tab` con nombre
  accesible ("Tarjeta de débito terminada en 7777").

### Análisis desde el rol

1. **Meta:** "Esta tarjeta es la de mi cuenta; lo que pague con ella sale de aquí".
2. **Concepto:** control y orden. Es la cartera, no un juego.
3. **Objeto:** la cuenta y su plástico, uno detrás del otro como en una cartera. La tarjeta no es
   una cuenta nueva ni tiene saldo propio.
4. **Materia:** plástico rígido y liviano. La cuenta es la base y no se mueve.
5. **Causa:** la persona desliza o toca la tarjeta. Si no lo hace, nada se mueve.
6. **Frecuencia:** rara (al dar de alta la tarjeta o cuando vence).
7. **Alcance:** solo en el editor de cuenta.
8. **Fracaso:** se ve mal si la tarjeta parece una cuenta (con saldo), si una tarjeta vencida
   aparece como otra tarjeta, o si al cambiar de tarjeta no queda claro qué campos se editan.

## 4. Escenarios (borrador para aprobar)

- *Dado* una cuenta sin tarjeta de débito, *cuando* abro su editor, *entonces* lo veo como hoy: una
  sola tarjeta, sin red ni vencimiento, y la acción "Agregar tarjeta de débito".
- *Dado* que nunca agrego una, *entonces* nada me la pide ni me recuerda que falta.
- *Dado* que agrego la tarjeta 7777 y guardo, *entonces* veo la cuenta y la tarjeta en el
  `CardStack`, ya no está la acción de agregar, y un correo pendiente con esos dígitos sigue
  esperando mi confirmación en la bandeja.
- *Dado* que mi tarjeta vence y escribo los dígitos de la nueva, *cuando* guardo, *entonces* sigo
  viendo una sola tarjeta de débito, con los dígitos nuevos, y un correo tardío de la vieja llega a
  la misma cuenta.
- *Dado* que quito la tarjeta de débito, *entonces* el editor vuelve a una sola tarjeta, se me
  ofrece "Deshacer" y ningún saldo cambia.
- *Dado* unos dígitos que la app aprendió de un correo, *cuando* agrego la tarjeta con esos dígitos,
  *entonces* se guarda sin error de "ya existe".
- *Dado* que estoy en la tarjeta de débito, *entonces* los campos son solo dígitos, red y
  vencimiento, y la tarjeta no muestra saldo.
- *Dado* que cambio el color de la cuenta, *entonces* su tarjeta de débito cambia con ella.
- *Dado* que escribí algo en la tarjeta y paso a la cuenta sin guardar, *entonces* no pierdo lo
  escrito; o, si se descarta, se me avisa antes.
- *Dado* dígitos que ya son de otra cuenta en la misma moneda, *cuando* guardo, *entonces* el error
  de la BD aparece en el campo y no se guarda nada.
- *Dado* una tarjeta de crédito que renuevo con otros dígitos, *entonces* sigue siendo una sola
  tarjeta, y un correo tardío con los dígitos viejos llega a ella.
- *Dado* la cuenta de efectivo o una tarjeta de crédito, *entonces* no hay tarjeta de débito.
- *Dado* el inicio o la lista de cuentas, *entonces* la tarjeta de débito no aparece.
- *Dado* un vencimiento pasado, *entonces* la tarjeta lo dice ("Venció en 10/26"). No se borra.

## 5. Fases

| Fase | Qué entrega |
|---|---|
| **1. Datos** ✅ | Columnas, una tarjeta por cuenta, historial, RPC y disparador, pruebas SQL. Sin UI nueva. |
| **2. Tarjeta en el editor** | La UI en `CardStack` y sus E2E. Reemplaza `CardDigitsField`. Sesión de frontend. |
| **3. Aprender del estado** | Llega con la fase B o C de la importación de estados. |

## 6. Decisiones del dueño

2026-12-03:
- ✅ **Diseño:** la tarjeta de débito hereda todo de su cuenta, salvo lo técnico (dígitos, red,
  vencimiento, tipo).
- ✅ **Solo las tarjetas:** sin flechas, puntos ni información debajo.
- ✅ **Vencimiento:** lo tienen las tarjetas (débito y crédito), no las cuentas. El efectivo no tiene banco.
- ✅ **Opcional:** una cuenta puede no tener tarjeta de débito; agregarla es una acción, no un paso.
- ✅ **Red:** es de la tarjeta, no de la cuenta.

2026-12-07:
- ✅ **Una sola tarjeta de débito por cuenta**, en cuentas de ahorro y corrientes.
- ✅ **Una tarjeta vencida o reemplazada es la misma tarjeta:** sus dígitos viejos son historial y no
  se ven como otra tarjeta.
- ✅ **Componente:** el `CardStack` que ya existe.
- ✅ **Tarjeta de crédito:** se ve como una sola tarjeta.
