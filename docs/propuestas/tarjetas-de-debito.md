# Propuesta: Tarjetas de débito visibles en su cuenta

> **Estado:** Propuesta (**no implementada**), pedida por el dueño el 2026-12-03. Falta su aprobación
> (decisiones de §6) antes del código.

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

**Lo que falta:** la tarjeta como objeto (nombre, red, vencimiento) y verla en el editor.

## 3. Cómo (recomendación)

### Datos

**Ampliar `account_digit_aliases`** en vez de crear otra tabla. Cada fila ya es "una tarjeta de esta
cuenta, conocida por sus 4 dígitos". Una migración nueva le agrega columnas opcionales:

| Columna | Qué | Nota |
|---|---|---|
| `label` | Nombre ("Débito Visa", "Adicional de mamá") | Opcional. Sin nombre: "Tarjeta •••• 7777". |
| `network` | Visa, Mastercard… | Mismos valores que en `accounts`. |
| `expiry_month`, `expiry_year` | Vencimiento | Solo mes y año. **Nunca** el número completo ni el CVV. |

- Las filas aprendidas de la bandeja o de un estado son tarjetas sin datos; la persona las completa si quiere.
- Agregar, editar y quitar van por RPC (`save_account_card`, `remove_account_card`), con las mismas
  validaciones de hoy. La tabla sigue sin `INSERT`/`UPDATE` directos.
- **Quitar una tarjeta no cambia ningún saldo**, como hoy. Los movimientos son de la cuenta, no de la tarjeta.
- La ingesta no cambia: sigue buscando por dígitos.

### Interfaz

- El editor hoy muestra una `YCard` de la cuenta arriba. Esa zona pasa a ser **un carrusel**: primero
  la cuenta, después sus tarjetas de débito y al final un hueco "Agregar tarjeta".
- **Al cambiar de tarjeta, cambian los campos de abajo:** en la cuenta, los de la cuenta; en una
  tarjeta, sus dígitos, nombre, red y vencimiento. Un solo "Guardar" para lo que se esté editando.
- La tarjeta de débito **hereda el color de su cuenta** y se distingue con el rótulo "Débito" y sus
  dígitos. Así se lee "es de esta cuenta" sin otra decoración (decisión 1 de §6).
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

- *Dado* una cuenta sin tarjetas de débito, *cuando* abro su editor, *entonces* veo la cuenta y el
  hueco "Agregar tarjeta" a su lado.
- *Dado* que deslizo al hueco y escribo 7777, *cuando* guardo, *entonces* la tarjeta aparece en el
  carrusel y un correo pendiente con esos dígitos sigue esperando mi confirmación en la bandeja.
- *Dado* unos dígitos que la app aprendió de un correo o de un estado, *cuando* abro el editor,
  *entonces* veo "Tarjeta •••• 7777" en el carrusel, sin nombre ni red, y puedo completarla.
- *Dado* que estoy en una tarjeta de débito, *entonces* los campos son los de esa tarjeta (dígitos,
  nombre, red, vencimiento), no los de la cuenta, y la tarjeta no muestra saldo.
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
| **1. Datos** | Migración (columnas nuevas), RPC `save_account_card` / `remove_account_card`, pruebas SQL. Sin UI nueva todavía. |
| **2. Carrusel en el editor** | La UI y sus E2E. Reemplaza `CardDigitsField`. |
| **3. Aprender del estado** | Llega con la fase B o C de la importación de estados. |

## 6. Decisiones del dueño

1. **Diseño de la tarjeta de débito:** heredar el color de la cuenta, con el rótulo "Débito"
   (**recomendado**: deja claro que es de esa cuenta), o un diseño propio como el de la cuenta.
2. **Red y vencimiento de la cuenta:** hoy una cuenta de ahorro también tiene `network` y
   `expiry_date`, que en la práctica son los de su tarjeta de débito. ¿Se quedan en la cuenta (como
   hoy) o pasan a la primera tarjeta de débito? Recomendado: **quedarse como están**, para no
   migrar datos de producción por esto.
