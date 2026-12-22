# Propuesta: Movimientos programados

> **Estado:** pedida en el buzón de ideas y planificada con el dueño el 2026-12-15. Dirección elegida:
> **B, vive en Movimientos** (sin pestaña nueva). Escenarios aprobados el 2026-12-15.
> **Fase 1, datos:** `20261215100000_scheduled_transactions.sql`, prueba
> `supabase/tests/scheduled_transactions.test.sql`. La interfaz va en las fases 2 a 4.

---

## 1. Qué se pide

Movimientos que se repiten solos: un gasto diario de transporte, una transferencia a un familiar, un
ingreso extra cada semana. La persona los crea desde el mismo formulario de un movimiento, con
**Repetir**, y los ve en Movimientos.

## 2. Cómo se ve (dirección B)

- **Formulario:** fila "Repetir" (No, Diario, Semanal, Quincena, Mensual). Al elegir una frecuencia
  aparecen los días, las **5 próximas fechas** y "Cuando llegue el día": **Preguntarme** o
  **Registrarlo solo**. El efectivo empieza en "Registrarlo solo"; las cuentas de banco en
  "Preguntarme", porque el banco ya avisa por correo y no queremos un movimiento doble.
- **Movimientos:** bloque **Próximos** arriba de la lista (hoy y los próximos días), con "Ver todos".
- **Pantalla Programados** (desde Movimientos): cada regla con su próxima fecha; al tocarla, una hoja
  con sus fechas, Pausar, Editar y Terminar.
- **Inicio:** los pendientes de confirmar se suman a lo que ya pide revisión.
- **Movimiento:** "Viene de una programación" en el detalle de lo que registró una regla.

### Movimiento y pruebas

- Nada aparece ni desaparece de golpe: altura animada al abrir los campos de Repetir, entrada suave
  de filas nuevas, resalte breve del movimiento recién registrado y colapso de la fila al confirmar u
  omitir. Con movimiento reducido, sin animación. Atributo `data-motion`: `none`, `enter`,
  `highlight`, `collapse`.
- Las pruebas nuevas ubican cada elemento por su `data-testid` (nunca por clase ni texto):
  `form-repeat`, `form-repeat-none|daily|weekly|biweekly|monthly`, `form-weekday-1..7`,
  `form-month-day`, `form-next-dates`, `form-next-date-0..4`, `form-due-mode-ask|auto`,
  `form-repeat-end`, `scheduled-entry`, `upcoming-block`, `upcoming-row`, `upcoming-see-all`,
  `due-row`, `due-confirm`, `due-skip`, `due-amount`, `scheduled-page`, `scheduled-back`,
  `scheduled-summary`, `scheduled-row`, `scheduled-empty`, `schedule-sheet`, `schedule-date-0..4`,
  `schedule-pause`, `schedule-edit`, `schedule-end`, `review-scheduled`, `move-from-schedule`,
  `inbox-trigger` (su `data-count` cuenta los programados por confirmar; Inicio ya no tiene la fila
  `home-review-row` desde el 2026-12-20). En la base, "Quincena" es `semimonthly` (el 15 y el último día del mes).

## 3. Reglas del motor (fase 1)

| Caso | Qué pasa |
|---|---|
| Mensual el 31 | Cae el último día de los meses más cortos (28 o 29 de febrero, 30 de abril) |
| Diario | Por días de la semana (lunes a viernes, por ejemplo); sin días elegidos = todos |
| Al crear | Si hoy toca, el movimiento de hoy se registra al guardar (la persona lo acaba de escribir) |
| Inicio en el pasado | Empieza hoy. **Nunca** se rellenan fechas viejas |
| Cada día a las 6:05 (RD) | `scheduled_tick` crea la fecha de hoy: "Registrarlo solo" la registra; "Preguntarme" la deja pendiente |
| No alcanza el dinero | Queda pendiente con `insufficient_balance {accountId, accountName}`; en tarjeta, `credit_limit_exceeded`. No se mueve nada |
| Días que el motor no corrió | Quedan pendientes (`missed_day`), hasta 14 días atrás. Nunca se registran solos con fecha vieja |
| Confirmar | Se puede cambiar el monto de ese día; la regla conserva el suyo. Confirmar dos veces da el mismo movimiento |
| Deshacer | Borra el movimiento y la fecha vuelve a pendiente |
| Omitir | Una fecha futura u hoy; deshacer una omisión futura la devuelve al plan |
| Borrar el movimiento | Esa fecha queda omitida y no se vuelve a crear |
| Pausar / Terminar | No se crea nada; lo pendiente sigue visible. Reanudar empieza hoy |
| Archivar la cuenta | Sus reglas se pausan (`account_archived`) y no se reanudan mientras siga archivada |
| Editar | Cambia lo que viene; lo ya registrado queda igual |
| Impuesto DGII | Lo calcula `save_transaction` con la fecha del día, igual que a mano |

El id del movimiento es el id de su fecha (`client_id`), así que un reintento nunca registra dos veces.
El `origin` del movimiento es `scheduled`.

## 4. Datos

- `scheduled_transactions`: la regla (tipo, cuenta, destino, monto, categoría, descripción, tags,
  método de pago, `mode` ask|auto, `frequency`, `weekdays` ISO 1..7, `month_day`, `starts_on`,
  `ends_on`, `generate_from`, `paused_at` + `pause_reason`, `ended_at`).
- `scheduled_occurrences`: una fila por fecha que ya llegó o que la persona tocó (`pending`,
  `recorded`, `skipped`), con `transaction_id`, `amount` si cambió y `reason_code` + `reason_params`.
- Ambas con RLS de solo lectura; se escriben por funciones.
- Funciones para la UI: `schedule_next_dates(rule, count)`, `save_schedule(jsonb)`,
  `pause_schedule`, `end_schedule`, `skip_occurrence`, `unskip_occurrence`, `confirm_occurrence`,
  `undo_occurrence`, `upcoming_scheduled(from, to)`. `my_data_version()` incluye las dos tablas.

## 5. Fases

1. **Datos y motor** (este documento, §3 y §4).
2. **Formulario:** Repetir, días, próximas fechas, modo.
3. **Movimientos:** Próximos y la pantalla Programados.
4. **Pendientes:** confirmar, cambiar el monto y omitir, en Movimientos y en Inicio.
5. **Regla con desglose** (escenarios aprobados el 2026-12-15, §7): primero la base, luego las pantallas.

## 7. Regla con desglose

Un gasto que se repite puede llevar partes, igual que «Desglosar recibo»: Transporte = guagua +
motoconcho. Cada día queda **un** movimiento con sus partes adentro.

| Caso | Qué pasa |
|---|---|
| Total | Es la suma de las partes, en todos lados (también en el desglose normal). No se escribe aparte |
| Partes | Cada una con categoría y monto mayor que 0. Solo un gasto se desglosa |
| Cada día | Un movimiento, sin categoría propia, con las partes y sus categorías |
| Otro monto al confirmar | Se cambian las partes de ese día; un total suelto no se acepta (`schedule_split_amount`) |
| Editar la regla | Cambian los días que vienen; lo registrado queda con sus partes |
| Categoría borrada después | Ese día se registra igual; esa parte queda sin categoría |

Datos: `scheduled_transactions.items` (`[{name, category_id, amount}]`, vacío = sin desglose) y
`scheduled_occurrences.items` (las partes de un día confirmado con otras). `save_schedule` acepta
`items`, `confirm_occurrence` acepta `p_items` y `upcoming_scheduled` devuelve `items` por día.

## 6. Abierto

- ❓ Tarjetas bimoneda (`linked_card_id`): el motor no revisa su límite, porque el límite se comparte
  entre los dos lados. Hoy un gasto automático en una de ellas se registra aunque pase el límite.
