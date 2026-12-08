# Ingesta viva: movimientos que llegan completos

> Estado: **propuesta** (2026-12-08). Pedido del dueño: "las descripciones, categorías y tags siempre se guardan sin nada… El objetivo de YBank es finanzas divertidas y esto es aburrido, monótono y se queda en lo básico".
> Decidido por el dueño (2026-12-08):
> - Las cuatro piezas: aprende de ti, diccionario de comercios de RD, descripciones que cuentan qué pasó y etiquetas automáticas.
> - Las cuatro etiquetas de §6.
> - Lo aprendido también se aplica a los movimientos anteriores sin categoría.
> - Los textos de §5, sin emojis.
> - La parte visual va en paralelo, con la sesión de frontend.

## 1. Qué pasa hoy (medido en staging, 2026-12-08)

| Llegó por correo | Movimientos | Con categoría | Con etiquetas |
|---|---|---|---|
| Compras | 13 | 9, todas puestas a mano después | 0 |
| Pagos de tarjeta | 5 | 0 | 1 |
| Transferencias enviadas | 4 | 0 | 0 |
| Transferencias recibidas | 3 | 0 | 0 |

`ingest_record_event` usa como descripción el comercio o el nombre tal como lo escribe el banco ("UBER *TRIP HELP.UBER.COM", "Yarbis"), o un texto genérico ("Compra", "Transferencia enviada"). Nunca pone categoría ni etiquetas.

## 2. Orden de las reglas

Cuando llega un correo, cada campo se llena con lo primero que aplique:

1. **Lo que la persona enseñó** (sus reglas, §3).
2. **El diccionario de comercios de RD** (§4).
3. **La plantilla del tipo de movimiento** (§5).

Las etiquetas automáticas (§6) se suman a las que vengan de la regla de la persona. Nada de esto toca montos, cuentas ni saldos: solo descripción, categoría y etiquetas. La regla de dinero sigue intacta.

## 3. Aprende de ti

**Clave del comercio o de la persona:** el texto del banco normalizado (minúsculas, sin acentos, sin números de referencia ni sufijos como `*TRIP`, `HELP.UBER.COM` o `SANTO DOMINGO`). Se guarda en el movimiento (`transactions.match_key`, que existe desde el esquema inicial y no se usa).

**Tabla `merchant_rules`** (por persona, con RLS): clave, tipo de movimiento, nombre que la persona prefiere, categoría y etiquetas.

- **Dado** que llegó una compra de "SIRENA PIANTINI" sin categoría
  **Cuando** la persona le pone la categoría Supermercado y el nombre "Sirena"
  **Entonces** la app guarda la regla `sirena piantini → "Sirena", Supermercado`
  **Y** la próxima compra de "SIRENA PIANTINI" llega como "Sirena", en Supermercado.
- **Dado** que la persona tiene una regla para un comercio
  **Cuando** vuelve a cambiar la categoría de un movimiento de ese comercio
  **Entonces** la regla se actualiza a lo último que eligió.
- Las reglas se aprenden solo de **movimientos que llegaron por correo** (los que tienen clave). Un movimiento manual no enseña nada.
- Las reglas valen para lo que llegue **después** y **también para los anteriores** de ese comercio o persona que todavía no tengan categoría. Los que ya tienen categoría no se tocan.
- **Dado** que hay tres compras anteriores de "SIRENA PIANTINI" sin categoría y una en Comida
  **Cuando** la persona pone una en Supermercado
  **Entonces** las otras dos sin categoría pasan a Supermercado, con el nombre "Sirena"
  **Y** la que estaba en Comida se queda como está
  **Y** ningún saldo cambia.

## 4. Diccionario de comercios de RD

**Tabla `merchant_catalog`** (datos de referencia, igual para todos; viaja por migración, nunca con datos de personas): patrón, nombre limpio y clave de categoría del sistema.

Ejemplos de la primera lista:

| Patrón del banco | Nombre | Categoría |
|---|---|---|
| `uber *trip`, `uber eats` | Uber, Uber Eats | Transporte por app, Delivery |
| `sirena`, `nacional`, `jumbo`, `bravo`, `ole` | Sirena, Nacional, Jumbo, Bravo, Olé | Supermercado |
| `farmacia carol`, `farmacia los hidalgos`, `farmax` | Farmacia Carol… | Farmacia |
| `texaco`, `shell`, `sunix`, `total`, `esso` | Texaco… | Combustible |
| `claro`, `altice`, `viva` | Claro, Altice, Viva | Plan de teléfono / Internet |
| `edenorte`, `edesur`, `edeeste` | Edenorte… | Electricidad |
| `netflix`, `spotify`, `disney`, `youtube` | Netflix… | Suscripciones |
| `pedidosya` | PedidosYa | Delivery |
| `amazon`, `temu`, `shein` | Amazon… | Compras |

## 5. Descripciones que cuentan qué pasó

Se usan cuando no hay regla de la persona ni entrada en el diccionario.

| Correo | Hoy | Propuesta |
|---|---|---|
| Compra | "UBER *TRIP HELP.UBER.COM" | "Uber". El nombre del comercio limpio y en formato de título. |
| Transferencia a cuenta propia | "Yarbis" | "A QIK DOP" |
| Transferencia recibida de cuenta propia | "Transferencia recibida" | "De Lafise DOP" |
| Transferencia a un tercero | "Sandy" | "A Sandy" |
| Transferencia recibida de un tercero | "Juan Pérez" | "De Juan Pérez" |
| Pago de tarjeta | "Pago de tarjeta" | "Pago a Clásica Lafise" |
| Retiro de cajero | "Retiro de cajero · …" | "Retiro en cajero · Popular Piantini" |
| Reverso | "AMAZON" | "Devolución de Amazon" |
| Comisión o cargo | "Cargo bancario" | "Comisión de Lafise" |

## 6. Etiquetas automáticas

Son etiquetas de la persona, que la app crea solas la primera vez. Se pueden quitar o renombrar como cualquier otra.

| Etiqueta | Cuándo |
|---|---|
| `#suscripción` | El mismo comercio cobró un monto parecido (±10 %) entre 25 y 35 días antes. |
| `#quincena` | Ingreso de la misma persona o empresa que se repite en el 14-16 o en el 29-31 del mes. |
| `#fin-de-semana` | Gasto en sábado o domingo (hora de RD). |
| `#en-dólares` | Gasto en USD. |

## 7. Lo visual (sesión de frontend, en paralelo)

Incluye iconos por categoría, un aviso del tipo "Aprendí: Sirena va a Supermercado" al corregir un movimiento, y quizás logros. Lleva su propio análisis desde el rol y su examen de director de arte.

**Contrato del backend** (migración `20261208200000_living_ingest`):

- **Categorías que pone el diccionario:** `groceries`, `pharmacy`, `fuel`, `ride_hailing`, `delivery`, `fast_food`, `restaurants`, `phone_plan`, `electricity`, `subscriptions`, `software_apps`, `shopping`, `cinema`, `gym_sports`, `flights`, `lodging`.
  - Por tipo de movimiento: `bank_fees` para las comisiones y `refunds` para las devoluciones.
  - Por lo que la persona enseña, cualquier categoría, incluidas las suyas.
  - La lista viva está en `merchant_catalog.category_key`, que se puede leer con RLS.
- **El aviso "Aprendí…":** se guarda en `save_transaction` como siempre. Al terminar, la regla está en `merchant_rules`, con la clave `(user_id, match_key, tx_type)` y estos campos:
  - `label`: el nombre que se usará;
  - `category_id`;
  - `tag_ids`;
  - `last_applied_count`: cuántos movimientos anteriores se completaron con esa lección;
  - `updated_at`.

  El movimiento trae su `match_key`. Si es `NULL`, no llegó por correo o es una transferencia entre cuentas propias, y no enseña nada.
- **Etiquetas automáticas:** son `tags` normales con `auto_key` puesto (`subscription`, `payday`, `weekend`, `in_dollars`). Las de la persona tienen `auto_key = NULL`. Si se renombran, siguen funcionando. Las automáticas no se aprenden: dependen del día y del monto, no del comercio.

## 8. Fuera de esta propuesta

- No se usa IA: ni modelos pagos ni llamadas externas. Todo vive en Postgres, cuesta $0 y funciona igual en staging y en producción.
- No se tocan montos, cuentas, saldos ni el emparejamiento de transferencias.
- Lo que ya tiene categoría no se reescribe. Solo se completan movimientos sin categoría, y únicamente cuando la persona enseña una regla.
