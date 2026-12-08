# Propuesta: Importar todas tus cuentas desde una plantilla

> **Estado:** pedida por el dueño el 2026-12-07, decisiones en §6. **Backend implementado**
> (`import_accounts`, §4). Pantalla y plantilla: sesión de frontend, con los escenarios de §5 por aprobar.

---

## 1. Qué se pide

Alguien que empieza en YBank tiene varias cuentas y tarjetas. Crearlas una a una en el editor es lento.
La persona debe poder:

1. **Descargar una plantilla** desde la app.
2. **Llenarla** en Excel, Google Sheets o Numbers. Banco, tipo y moneda se **eligen de una lista**, no
   se escriben.
3. **Subirla** y ver qué se va a crear antes de confirmar.

Decidido por el dueño (2026-12-07):

- Vive en **Perfil / Ajustes**, no en la página de Cuentas, que ya está muy llena.
- **Saldo actual = saldo inicial**, sin movimientos inventados.
- **Color:** el del banco. **Diseño de la tarjeta:** aleatorio.
- **Tarjeta de débito:** solo los 4 dígitos, sin vencimiento.

## 2. Lo que hay hoy (verificado el 2026-12-07)

- **Importar estados de cuenta** existe, pero solo para una cuenta ya creada (`/accounts/import`,
  `src/features/statements/`). Lee XLSX con SheetJS (`xlsx` 0.20.3, del CDN de SheetJS). **No hay
  plantilla ni creación de cuentas.**
- `save_account(p jsonb)` crea una cuenta por llamada. No es atómica entre varias cuentas.
- `institutions` tiene por banco `brand_color_primary`, `brand_color_secondary`, `card_pattern` y
  `text_theme`. Con eso sale el color "del banco".
- `save_account_card` (#199) guarda la tarjeta de débito de una cuenta.
- Tipos de cuenta en la BD: `savings`, `checking`, `credit_card`, `investment`, `cash`.

### El problema de las listas desplegables

- **SheetJS gratis (el que usamos) no escribe validación de datos**: las listas desplegables son de su
  versión de pago. Con SheetJS solo saldría una plantilla sin listas.
- **[ExcelJS](https://github.com/exceljs/exceljs) (MIT, compatible con la AGPL) sí las escribe.** Pesa
  cerca de 1 MB, pero se cargaría **solo al tocar "Descargar plantilla"** (`import()` dinámico), sin
  afectar el resto de la app.
- Un `.xlsx` con listas **conserva sus listas al abrirlo en Google Sheets** (Archivo → Importar) y en
  Excel. Así, un solo archivo sirve para todos. No hace falta mantener una hoja de Google aparte con
  bancos que se queden viejos.

**Recomendación:** generar la plantilla en el navegador con ExcelJS, con la lista de bancos **leída
de la BD en ese momento**. La lectura del archivo subido sigue con SheetJS, como en estados de cuenta.

## 3. La plantilla

Un `.xlsx` con tres hojas:

1. **"Cuentas"**: la que se llena. Encabezados fijos, una fila por cuenta, con 3 filas de ejemplo en gris
   que se pueden borrar.
2. **"Cómo llenarla"**: qué va en cada columna, en lenguaje simple.
3. **"Listas"** (oculta): bancos, tipos y monedas para las listas.

| Columna | Obligatoria | Cómo se llena | Notas |
|---|---|---|---|
| **Nombre** | Sí | Texto | "Nómina Popular", "Visa BHD"… |
| **Tipo** | Sí | Lista: Ahorro, Corriente, Tarjeta de crédito, Inversión, Efectivo | |
| **Banco** | Sí, salvo Efectivo | Lista con los bancos de YBank | El efectivo no tiene banco. |
| **Moneda** | Sí | Lista: DOP, USD | |
| **Últimos 4 dígitos** | No | 4 números | Los de la cuenta o de la tarjeta de crédito. Se guarda como texto para no perder el 0 inicial. |
| **Saldo actual** | Sí, salvo tarjeta | Número | Ahorro, corriente, inversión o efectivo. Pasa a ser el saldo inicial. |
| **Límite de crédito** | Sí en tarjeta | Número | Solo tarjeta de crédito. |
| **Disponible** | Sí en tarjeta | Número | Solo tarjeta de crédito. La deuda inicial es disponible − límite, igual que en el editor. |
| **Día de corte** / **Día de pago** | No | Número 1–31 | Solo tarjeta de crédito. |
| **Tarjeta de débito** | No | 4 números | Solo ahorro o corriente. Sin vencimiento. |

- **Las listas evitan errores, pero no se confía en ellas.** El archivo se puede editar con cualquier
  programa, así que todo se valida de nuevo en la BD.
- **Tarjeta bimoneda (crédito con saldo en USD):** fuera de la plantilla. Se importa la tarjeta en su
  moneda y luego se le activa el saldo en dólares en el editor. Así la plantilla sigue siendo de una
  fila por cuenta.

## 4. Cómo funciona

### En la app (Perfil / Ajustes → "Importar cuentas")

1. **Descargar plantilla** (genera el `.xlsx` en el navegador).
2. **Subir el archivo.** Se lee en el navegador y se muestra **una vista previa**: cada cuenta como
   quedará (nombre, banco, tipo, saldo) y los errores **en su fila y su columna** ("Fila 4 · Banco: no
   existe en YBank").
3. **"Crear N cuentas"**: solo cuando no hay errores. Todo se crea o nada.
4. Al terminar, se dice cuántas se crearon y se ofrece ir a Cuentas.

### En la BD (atómico, doc 04 §5)

✅ Implementado: `import_accounts(p_rows jsonb, p_dry_run boolean DEFAULT false) → jsonb`
(`20261207220000_import_accounts.sql`). Es una sola transacción: se crean todas las cuentas o ninguna.

**Cada fila** es un objeto con lo que trae la celda (texto o número), sin traducir más que el tipo:

```json
{ "row": 4, "name": "Visa BHD", "type": "credit_card", "institution": "Banco BHD", "currency": "DOP",
  "last4": "4321", "balance": null, "credit_limit": "50000", "available": "42000",
  "cutoff_day": "5", "payoff_day": "28", "debit_last4": null }
```

- `row`: el número de fila de la hoja, para señalar el error donde la persona lo ve.
- `type`: el código (`savings`, `checking`, `credit_card`, `investment`, `cash`). La pantalla traduce
  "Ahorro" → `savings`. Un texto que no reconozca lo envía tal cual y la BD lo marca.
- `institution`: el **nombre** del banco, tal como sale de la lista. Se busca sin distinguir
  mayúsculas. En efectivo se ignora: va a "Efectivo / Cartera", como la cuenta de efectivo de cada perfil.
- Montos: el número de la celda. Se redondea a centavos **en la BD**.

**Respuesta:** `{ ok, errors: [{ row, field, code, params? }], count, created: [ids] }`.
- Con `p_dry_run = true` (la vista previa) **valida sin crear**.
- Si hay errores, devuelve **todos** con su fila y su columna (`field` = la clave de la fila), y no crea
  nada. `code` es la clave de `errors.db` en la i18n.
- Si no hay errores, crea todo y devuelve los ids en `created`.

**Reglas**, además de las de `save_account`:
- **La misma cuenta** (decisión del dueño): coinciden **nombre** (sin distinguir mayúsculas),
  **moneda**, **banco**, **tipo** y **últimos 4 dígitos**. Si ya está en YBank → `import_account_exists`;
  si está en una fila anterior del archivo → `import_row_repeated`. Si cambia uno solo de esos datos, es
  otra cuenta. Así, subir el mismo archivo dos veces no duplica nada.
- Los dígitos (de la cuenta o de la tarjeta de débito) no se repiten en la misma moneda, ni en el archivo
  ni con lo que ya tienes, historial de tarjetas incluido → `account_digits_taken`.
- Entre 1 y 100 filas → si no, `import_rows_invalid` (error de la llamada, no de una fila).
- Otros errores por fila: `name_required`, `import_type_invalid`, `import_currency_invalid`,
  `institution_required`, `import_bank_unknown` (`{bank}`), `last4_required`, `import_amount_invalid`,
  `credit_limit_required`, `import_day_invalid`, `debit_card_account_type`.

**Al crear:**
- El saldo es el saldo inicial, sin movimientos. En tarjeta, la deuda inicial es disponible − límite.
- **Colores:** `brand_color_primary` y `brand_color_secondary` del banco, con su `text_theme`.
- **Diseño:** aleatorio en el servidor (`card_base`, `card_finish`, `custom_pattern`, intensidad).
- La **tarjeta de débito** se guarda con `save_account_card`: solo dígitos.

**Prueba:** `supabase/tests/import_accounts.test.sql`, 41 comprobaciones contra la BD local:
- la vista previa y la creación;
- colores, tema y saldos;
- la tarjeta de débito;
- que no se crea ningún movimiento y que `account_balance_check()` cuadra;
- el mismo archivo dos veces y todos los errores a la vez con su fila;
- límites de filas, otra persona y sin sesión.

## 5. Escenarios (borrador para aprobar)

- *Dado* que estoy en Ajustes, *cuando* toco "Importar cuentas", *entonces* veo una explicación breve,
  "Descargar plantilla" y "Subir archivo".
- *Dado* que descargo la plantilla y la abro en Excel o en Google Sheets, *entonces* Tipo, Banco y
  Moneda tienen lista desplegable, y Banco tiene todos los bancos de YBank.
- *Dado* un archivo con 6 cuentas correctas, *cuando* lo subo, *entonces* veo las 6 como van a quedar,
  con el color de su banco, y "Crear 6 cuentas".
- *Dado* un archivo con un banco mal escrito en la fila 4, *entonces* la fila 4 marca "Banco" con el
  error, y no puedo crear nada hasta corregirlo.
- *Dado* que confirmo, *entonces* se crean todas, cada saldo es el saldo inicial, no aparece ningún
  movimiento y el patrimonio sube en la suma de esos saldos.
- *Dado* que subo el mismo archivo otra vez, *entonces* cada fila dice "Ya tienes esta cuenta en YBank" y no se
  duplica nada.
- *Dado* una cuenta de ahorro con "Tarjeta de débito" 7777, *entonces* esa cuenta queda con su tarjeta
  de débito •••• 7777, sin vencimiento.
- *Dado* una tarjeta de crédito sin límite, *entonces* su fila marca el límite como obligatorio.
- *Dado* que la conexión falla al confirmar, *entonces* no se crea ninguna cuenta y lo puedo reintentar.

## 6. Decisiones del dueño

2026-12-07:
- ✅ **Plantilla con ExcelJS** (MIT), cargado solo al descargarla, con listas de banco, tipo y moneda.
  La lista de bancos sale de la BD en ese momento.
- ✅ **Tarjeta de crédito:** límite + disponible, como el editor.
- ✅ **La misma cuenta** es la que coincide en nombre, moneda, banco, tipo y últimos 4 dígitos. Esa
  fila se marca y no se crea nada.
- ✅ **La pantalla la hace la sesión de frontend.** El backend (este documento, §4) es de Claude Code.
