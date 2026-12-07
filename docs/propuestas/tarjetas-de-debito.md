# Propuesta: Tarjetas de débito visibles en su cuenta

> **Estado:** pedida por el dueño el 2026-12-03 y aprobada (§6). **Fase 1 (datos) implementada**
> (`20261207100000_debit_cards.sql`, prueba `supabase/tests/debit_cards.test.sql`). Fases 2 y 3 pendientes.

---

## 1. Qué se pide

Una cuenta de ahorro o corriente tiene su tarjeta de débito, y **sus dígitos pueden ser distintos**
a los de la cuenta. Hoy YBank ya sabe que esos dígitos son de la cuenta. Lo que falta es ver la
tarjeta como tal:

- **Solo en el editor de la cuenta** (no en el inicio ni en la lista de cuentas): la tarjeta de
  débito aparece **al lado de la cuenta, en carrusel**.
- **Al pasar a la tarjeta, los campos cambian** y agregan o editan los datos de esa tarjeta.
- **Al importar un estado de cuenta**, los dígitos de las tarjetas que aparezcan en él se aprenden
  solos ([`importar-estados-de-cuenta.md`](importar-estados-de-cuenta.md) §4.3).

## 2. Lo que hay hoy (verificado el 2026-12-03)

- ✅ **Tabla `account_digit_aliases`** (`20261130140000_account_digit_aliases.sql`): una cuenta puede
  tener otros 4 dígitos. Se aprenden al confirmar en la bandeja un correo con dígitos desconocidos, o
  se agregan a mano. Nunca dos cuentas de la misma moneda con los mismos dígitos, y cada persona ve
  solo los suyos. Prueba `supabase/tests/account_digit_aliases.test.sql`: 25 comprobaciones en verde
  contra la BD local.
- ✅ **Campo "dígitos de otras tarjetas"** (`CardDigitsField`) en el editor de cuenta, con el E2E
  `e2e/audit/22-card-digits.spec.ts`.
- La ingesta ya encuentra la cuenta por esos dígitos (`ingest_find_account`). **Nada de eso cambia.**
- `accounts.linked_card_id` es otra cosa: une el lado en dólares de una tarjeta de crédito
  bimoneda. No se usa para débito.

**Lo que falta:** la tarjeta como objeto (red y vencimiento propios, el resto heredado de la cuenta) y verla en el editor.

## 3. Cómo (recomendación)

### Reglas de cada tipo (decididas por el dueño el 2026-12-03)

| | Banco | Dígitos | Red | Vencimiento | Tarjetas de débito |
|---|---|---|---|---|---|
| Cuenta de ahorro / corriente | Sí | Los de la cuenta | **No** | **No** (las cuentas no vencen) | **Opcional**: ninguna, una o varias |
| Tarjeta de débito | La de su cuenta | Los suyos | Sí | **Sí** | — |
| Tarjeta de crédito | Sí | Los suyos | Sí | **Sí** | — |
| Efectivo | **No** | No | No | No | No |

- **La tarjeta de débito es una opción, no una obligación:** muchas cuentas no tienen. Una cuenta sin
  tarjetas se ve y se edita como hoy.
- **La red es de la tarjeta, no de la cuenta** (decidido por el dueño): la tarjeta de una cuenta de
  ahorro o corriente se ve sin logo de red; el logo lo lleva su tarjeta de débito.
- Hoy el editor ya oculta banco y dígitos en efectivo (✅ visto en `AccountFormWrapper.tsx`, y
  `cash_account_institution.test.sql` en verde contra la BD local). Pero **muestra "vencimiento" y "red" en
  ahorro y corriente**: esos campos se quitan de esas cuentas y pasan a sus tarjetas de débito.
- Los vencimientos y redes que ya existen en cuentas de ahorro o corrientes **no se borran ni se
  migran en producción**: las columnas se quedan, la UI deja de mostrarlas en esas cuentas, y si la
  persona agrega una tarjeta de débito se usan como valor inicial de la primera.

### Datos

**Ampliar `account_digit_aliases`** en vez de crear otra tabla. Cada fila ya es "una tarjeta de esta
cuenta, conocida por sus 4 dígitos". Una migración nueva le agrega **solo lo técnico**:

| Columna | Qué | Nota |
|---|---|---|
| `network` | Visa, Mastercard… | Mismos valores que en `accounts`. |
| `expiry_date` | Vencimiento | Texto `MM/AA`, el mismo formato que `accounts.expiry_date` (lo leen ya el editor y la `YCard`). Solo mes y año. **Nunca** el número completo ni el CVV. |

- **Todo lo demás se hereda de la cuenta** y no se guarda en la tarjeta: nombre, banco, colores,
  base, acabado, figura. Si cambias el diseño de la cuenta, sus tarjetas cambian con ella.
- Las filas aprendidas de la bandeja o de un estado son tarjetas con solo dígitos; la persona completa red y vencimiento si quiere.
- Agregar, editar y quitar van por RPC (`save_account_card`, `remove_account_card`), con las mismas
  validaciones de hoy. La tabla sigue sin `INSERT`/`UPDATE` directos.
  - `save_account_card(cuenta, dígitos, red, vencimiento, dígitos_anteriores)`: solo en cuentas de ahorro o
    corrientes. Con `dígitos_anteriores` edita esa tarjeta (si cambian los dígitos, la tarjeta pasa a ser
    `manual`; si no, conserva su origen). Errores: `ybank.debit_card_account_type`, `ybank.card_network_invalid`,
    `ybank.card_expiry_invalid`, `ybank.card_already_added`, `ybank.card_not_found`, `ybank.account_digits_taken`.
  - Igual que al aprender dígitos desde la bandeja, los correos pendientes con esos dígitos **no se reprocesan**
    (decisión del 2026-12-01): siguen esperando confirmación y ya sugieren la cuenta. La RPC devuelve cuántos son.
- **Quitar una tarjeta no cambia ningún saldo**, como hoy. Los movimientos son de la cuenta, no de la tarjeta.
- La ingesta no cambia: sigue buscando por dígitos.

### Interfaz

- **Sin tarjetas de débito:** el editor queda como hoy, con una sola `YCard` arriba y sin carrusel. En
  los campos de una cuenta de ahorro o corriente hay una acción discreta, "Agregar tarjeta de débito".
- **Con una o más:** la zona de arriba pasa a ser **un carrusel**: primero la cuenta y después sus
  tarjetas. Para agregar otra se usa la misma acción. Si se quita la última, vuelve a ser una sola tarjeta.
- **Solo las tarjetas** (decisión del dueño): sin flechas, sin puntos y sin texto debajo. Se cambia
  deslizando o tocando la tarjeta que asoma al lado.
- **Al cambiar de tarjeta, cambian los campos de abajo:** en la cuenta, los de la cuenta (sin
  vencimiento); en una tarjeta de débito, solo lo técnico: dígitos, red y vencimiento. Un solo
  "Guardar" para lo que se esté editando.
- La tarjeta de débito **se ve igual que su cuenta** (mismo diseño heredado) y cambia solo lo técnico:
  sus dígitos, su red, su vencimiento y "Débito" donde la cuenta dice su tipo.
- El campo `CardDigitsField` desaparece: el carrusel lo reemplaza.
- Teclado y lector de pantalla: el carrusel es un `tablist` (flechas para cambiar), cada tarjeta un
  `tab` con nombre accesible ("Tarjeta de débito terminada en 7777").

### Análisis desde el rol

1. **Meta:** "Esta tarjeta es la de mi cuenta; lo que pague con ella sale de aquí".
2. **Concepto:** control y orden. Es la cartera, no un juego.
3. **Objeto:** la cuenta y sus plásticos, **uno detrás de otro** como en una cartera. No son cuentas
   nuevas ni tienen saldo propio.
4. **Materia:** plástico rígido y liviano. Al deslizar, la tarjeta entra de lado y queda alineada.
   La cuenta no se mueve de su sitio: es la base.
5. **Causa:** la persona desliza o toca una tarjeta. Si no lo hace, nada se mueve.
6. **Frecuencia:** rara (al dar de alta una tarjeta o cuando vence). Puede tener algo de gracia al
   cambiar de tarjeta, sin exagerar.
7. **Alcance:** solo en el editor de cuenta. En el inicio y en la lista de cuentas, una tarjeta de
   débito al lado de la cuenta haría pensar que es otra cuenta con su propio dinero.
8. **Fracaso:** se ve mal si la tarjeta de débito parece una cuenta (con saldo), si al cambiar de
   tarjeta no queda claro qué campos se están editando, o si se pierde lo escrito al deslizar.

## 4. Escenarios (borrador para aprobar)

- *Dado* una cuenta sin tarjetas de débito, *cuando* abro su editor, *entonces* lo veo como hoy: una
  sola tarjeta, sin carrusel, sin red ni vencimiento, y la acción "Agregar tarjeta de débito".
- *Dado* que nunca agrego una, *entonces* nada me la pide ni me recuerda que falta.
- *Dado* que toco "Agregar tarjeta de débito" y escribo 7777, *cuando* guardo, *entonces* aparece el
  carrusel con la cuenta y la tarjeta, y un correo pendiente con esos dígitos sigue esperando mi
  confirmación en la bandeja.
- *Dado* que quito la única tarjeta de débito, *entonces* el editor vuelve a una sola tarjeta.
- *Dado* unos dígitos que la app aprendió de un correo o de un estado, *cuando* abro el editor,
  *entonces* veo la tarjeta •••• 7777 en el carrusel con el diseño de la cuenta, sin red ni vencimiento, y puedo completarlos.
- *Dado* que estoy en una tarjeta de débito, *entonces* los campos son solo los técnicos de esa
  tarjeta (dígitos, red, vencimiento), la tarjeta se ve con el diseño de su cuenta y no muestra saldo.
- *Dado* que cambio el color de la cuenta, *entonces* sus tarjetas de débito cambian con ella.
- *Dado* el carrusel, *entonces* no hay flechas, puntos ni texto debajo: solo las tarjetas.
- *Dado* una cuenta de ahorro o corriente, *entonces* su editor no tiene vencimiento ni red, y su
  tarjeta no muestra logo de red. *Dado* que ya
  tenía uno guardado, *cuando* agrego su primera tarjeta de débito, *entonces* ese vencimiento aparece
  ya puesto en la tarjeta.
- *Dado* que escribí algo en la tarjeta y deslizo a la cuenta sin guardar, *entonces* no pierdo lo
  escrito; o, si se descarta, se me avisa antes.
- *Dado* dígitos que ya son de otra cuenta en la misma moneda, *cuando* guardo, *entonces* el error
  de la BD aparece en el campo y no se guarda nada.
- *Dado* que quito una tarjeta, *entonces* desaparece del carrusel y ningún saldo cambia.
- *Dado* una tarjeta de crédito o la cuenta de efectivo, *entonces* no hay carrusel de débito.
- *Dado* el inicio o la lista de cuentas, *entonces* las tarjetas de débito no aparecen.
- *Dado* un vencimiento pasado, *entonces* la tarjeta lo dice ("Venció en 10/26"). No se borra.

## 5. Fases

| Fase | Qué entrega |
|---|---|
| **1. Datos** ✅ | Migración (columnas nuevas), RPC `save_account_card` / `remove_account_card`, pruebas SQL. Sin UI nueva todavía. |
| **2. Carrusel en el editor** | La UI y sus E2E. Reemplaza `CardDigitsField`. |
| **3. Aprender del estado** | Llega con la fase B o C de la importación de estados. |

## 6. Decisiones del dueño

Decididas (2026-12-03):
- ✅ **Diseño:** la tarjeta de débito hereda todo de su cuenta, salvo lo técnico (dígitos, red,
  vencimiento, tipo).
- ✅ **Carrusel:** solo las tarjetas, sin flechas, puntos ni información debajo.
- ✅ **Vencimiento:** lo tienen las tarjetas (débito y crédito), no las cuentas. El efectivo no tiene banco.

- ✅ **Opcional:** una cuenta puede no tener tarjeta de débito; agregarla es una acción, no un paso.
- ✅ **Red:** es de la tarjeta, no de la cuenta.
