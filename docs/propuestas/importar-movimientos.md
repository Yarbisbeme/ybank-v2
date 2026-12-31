# Propuesta: Importar movimientos y exportar a Excel

> **Estado:** pedida por el dueño el 2026-12-28 ("subir movimientos de las cuentas, no solo el Excel
> con las cuentas", "al igual que Exportar por Excel"). Implementada en un PR en borrador; las
> decisiones de §5 esperan su aprobación.

## 1. Qué se pide

1. Subir, en la misma plantilla de "Importar cuentas", los **movimientos** de las cuentas.
2. **Exportar a Excel** lo que la persona tiene en YBank.

Lo que había (verificado el 2026-12-28): la plantilla solo traía la hoja Cuentas (`import_accounts`,
saldo actual = saldo inicial, sin movimientos). "Importar estado de cuenta" (`/accounts/import`) sube
movimientos de **una** cuenta desde el archivo de un banco, pero trata como cubierto (y no registra)
todo lo fechado hasta el día en que se fijó el saldo. No había ninguna exportación.

## 2. La plantilla

Una hoja nueva, **Movimientos**, entre Cuentas y "Cómo llenarla". Una fila por ingreso o gasto, hasta 2000:

| Columna | Obligatoria | Cómo se llena |
|---|---|---|
| **Cuenta** | Sí | Lista con tus cuentas de YBank (aviso, no bloqueo: también vale el nombre de una fila de Cuentas) |
| **Fecha** | Sí | dd/mm/aaaa; no posterior a hoy |
| **Tipo** | Sí | Lista: Gasto, Ingreso |
| **Monto** | Sí | Número mayor que 0, sin signo, en la moneda de la cuenta |
| **Descripción** | No | Texto |
| **Categoría** | No | Lista con las categorías de YBank; del mismo tipo que el movimiento |

Cuentas puede quedar vacía (movimientos de cuentas que ya tienes) y Movimientos también (solo cuentas,
como antes). Trae 2 filas de ejemplo en gris de la cuenta de ejemplo.

## 3. La regla del saldo (BD, `import_workbook`)

Es la misma que usan los estados de cuenta desde el 2026-12-08: el saldo de una cuenta ya contiene
todo lo ocurrido hasta su **ancla** (`account_balance_anchor`: el día en que se creó, el anterior a su
`history_from` o su último ajuste de saldo).

- **Cuenta de este mismo archivo:** su ancla es hoy, así que todos sus movimientos son historial. Se
  registran y el saldo inicial se mueve en sentido contrario: el saldo termina en el **Saldo actual**
  escrito en Cuentas.
- **Cuenta que ya está en YBank:** lo fechado hasta su ancla es historial (se registra, el saldo no
  cambia); lo posterior es nuevo y mueve el saldo, como si se anotara a mano.
- **Lo que ya está en YBank** (misma cuenta, fecha, tipo y monto, o esta misma fila importada antes)
  se omite. Subir el mismo archivo dos veces no duplica nada.
- **Datos malos** (cuenta desconocida o repetida, fecha, tipo, monto, categoría) se señalan en su fila
  y columna, y no se guarda nada. Todo o nada, en una transacción.
- No se marca `history_from`: una hoja puede traer solo parte del historial, y el ciclo de la tarjeta
  no debe tomarlo como completo.
- Los movimientos quedan con `origin = 'import'`.

El saldo inicial solo lo mueve `import_shift_opening`, que exige la marca `ybank.import_history` que
pone `import_workbook` en su propia transacción (un cliente no puede ponerla) y solo sobre cuentas
propias. Así `account_balance_check()` sigue en 0.

## 4. Exportar a Excel

En la misma página, debajo de los dos pasos: "Descarga tus datos" → **Exportar a Excel (.xlsx)**.
Un archivo `ybank-datos-AAAA-MM-DD.xlsx` con:

- **Cuentas:** todas, archivadas incluidas (columna Estado), con nombre, tipo, banco, moneda,
  dígitos, saldo actual tal como está en la BD (en tarjeta, la deuda), límite y días.
- **Movimientos:** todos, del más viejo al más nuevo: fecha, cuenta, tipo (Ingreso, Gasto,
  Transferencia, Pago de tarjeta, Ajuste de saldo), monto, moneda, descripción, categoría, cuenta
  destino y monto recibido.

Se lee de la BD al tocar el botón (RLS lo limita a lo propio) y se arma en el navegador con ExcelJS,
como la plantilla. No calcula nada: escribe los importes como los guarda Postgres.

## 5. Decisiones para el dueño (recomendada primero)

1. **Dónde vive:** en la página de Importar cuentas, con la misma plantilla (recomendada: un solo
   archivo, la misma vista previa). Alternativa: una página aparte.
2. **Historial de una cuenta que ya tienes:** se registra sin cambiar el saldo (recomendada; hoy no
   hay otra forma de traer ese historial). Alternativa: rechazarlo como los estados de cuenta.
3. **Lo que ya está en YBank se omite** y se dice en la vista previa (recomendada), en vez de
   bloquear el archivo como hace una cuenta repetida.
4. **Sin transferencias en la hoja** por ahora: necesitan las dos cuentas y su impuesto.
5. **Exportar:** todo (cuentas y movimientos) en un archivo, en la misma página. Sin filtros por
   ahora.

## 6. Escenarios

- E1 *Dado* un archivo con una cuenta nueva (saldo 10,000) y tres movimientos, *cuando* lo subo,
  *entonces* veo la cuenta y "3 movimientos: su saldo actual ya los incluye", y al confirmar la
  cuenta queda en 10,000 con sus 3 movimientos.
- E2 *Dado* una cuenta que tengo desde hace 30 días, *cuando* subo un movimiento de hace 40 días y
  otro de ayer, *entonces* la vista previa dice cuánto pasa el saldo de antes a después, solo por el
  de ayer.
- E3 *Dado* un movimiento igual a uno que ya está en YBank, *entonces* la vista previa dice que ya
  estaba y no se repite.
- E4 *Dado* el mismo archivo otra vez, *entonces* no hay nada que guardar y el botón queda apagado.
- E5 *Dado* una fila con una cuenta que no existe, una fecha futura, un tipo o monto inválido o una
  categoría de otro tipo, *entonces* cada error sale en su fila y columna y no se guarda nada.
- E6 *Dado* que toco "Exportar a Excel", *entonces* descargo un .xlsx con mis cuentas y todos mis
  movimientos.

Pruebas: `supabase/tests/import_workbook.test.sql` (37 comprobaciones, E1–E5 y permisos),
unitarias de lectura, plantilla, vista previa y exportación, y `e2e/audit/118-import-movements.spec.ts`.

## 7. Pasos para la sesión de backend

La app de `dev` llama a `import_workbook`: **la migración va a staging antes de fusionar el PR.**

1. `npx supabase migration list --remote=xmnpqgcrinwuydamrshu` y confirmar que la única pendiente
   nueva es `20261228100000_import_workbook_movements.sql` (si hay otras de PRs ya fusionados, se
   aplican juntas: revísalas).
2. Foto de antes (solo lectura, agregados):
   ```sql
   select count(*) as accounts, sum(current_balance) as total_balance from public.accounts;
   select count(*) as movements from public.transactions;
   select count(*) as drift from public.account_balance_check() where difference <> 0;
   ```
3. `npx supabase db push --remote=xmnpqgcrinwuydamrshu`.
4. Comprobar (solo lectura):
   ```sql
   select proname from pg_proc where proname in ('import_workbook', 'import_shift_opening', 'import_movement_client_id');
   select pg_get_constraintdef(oid) from pg_constraint where conname = 'transactions_origin_check';
   ```
   y repetir la foto de antes: debe dar lo mismo (la migración no toca filas; solo cambia un `CHECK`
   y agrega funciones).
5. Producción: solo en el release, con el mismo orden (foto, `db push`, foto).
