# Propuesta: Importar estados de cuenta (PDF) y hojas de cálculo (Excel/CSV)

> **Estado:** Propuesta (**no implementada**), pedida por el dueño el 2026-12-03. Reemplaza y amplía
> [`conciliacion-estados-de-cuenta.md`](conciliacion-estados-de-cuenta.md): sus principios siguen
> valiendo. Falta la aprobación del dueño (decisiones de §9) antes de escribir escenarios finales y
> código.

---

## 1. Qué se pide

1. **Estado de cuenta:** al adjuntar el estado de una cuenta o tarjeta, YBank lo lee y
   - si la cuenta ya existe: actualiza sus datos (corte, pago mínimo, límite) y propone los
     movimientos que faltan, para que el saldo cuadre con el banco;
   - si no existe: propone crearla con los datos del estado y registrar su historial.
2. **Excel/CSV:** importar movimientos desde una hoja de cálculo, tanto la exportación de la banca
   en línea como una hoja propia de la persona.

Las dos son **el mismo problema con distinto formato de entrada**: un archivo trae una cuenta,
un periodo, saldos y una lista de movimientos que hay que comparar con YBank. Se construyen sobre
una sola base.

## 2. Lo que hay hoy (verificado el 2026-12-03)

| Pieza | Estado | Para qué sirve aquí |
|---|---|---|
| `account_balance_at(cuenta, fecha)` | ✅ existe (`20261129120000_card_statement_cycle.sql`) | Saldo de YBank a la fecha de corte, para comparar con el saldo final del estado. |
| `account_balance_check()` | ✅ existe | Si el estado no cuadra, la diferencia es de **movimientos**, no un saldo corrupto. |
| `card_statements` (`source` = `manual` / `bank_email`) | ✅ existe | Guardar el corte de una tarjeta leído del estado (nuevo `source = 'statement'`). |
| `account_digit_aliases` | ✅ existe; prueba SQL pasada en local | Encontrar la cuenta por los dígitos del estado, y aprender los de la tarjeta de débito. |
| `save_transaction(p_tx)` con `client_id` | ✅ existe | Registrar cada movimiento aceptado una sola vez aunque se importe dos veces. |
| Lector de PDF o de Excel | ❌ no hay ninguno | Hay que agregarlo (§5). |

**Las muestras** (correos reales del dueño, fuera del repo en `ybank-muestras/`, analizadas solo en
local y sin copiar su contenido):

| Banco | Producto | Cómo llega | ¿Se puede leer el texto? |
|---|---|---|---|
| LAFISE | Tarjeta (RD$ y US$) | PDF adjunto, 1 página | ✅ Sí, con corte, pago mínimo, disponible y movimientos. |
| QIK | Tarjeta de crédito | PDF adjunto, 3 páginas | ✅ Sí, con corte, fecha límite, límite y movimientos. |
| APAP | Cuenta de ahorro | PDF adjunto **con clave** | Solo con la clave. |
| BHD | Cuenta de ahorro | PDF adjunto **con clave** | Solo con la clave. |
| Scotiabank | Cuenta corriente | **Sin adjunto**: el correo avisa y el estado se baja de la banca en línea | Falta una muestra del archivo descargado. |

Los PDF tienen texto, no son imágenes escaneadas: **no hace falta OCR**, que es lo que haría
imposible el costo $0.

## 3. Principios (de la propuesta anterior, siguen igual)

- **Proponer, no crear.** El estado señala diferencias y la persona decide. Nada se registra,
  corrige ni borra solo. El dueño lo confirmó el 2026-12-03: *el saldo cuadra registrando lo que
  falta, no ajustándolo a mano*.
- **Nada se inventa.** Si un archivo no se puede leer con seguridad, se dice; no se adivina.
- **Privacidad.** Un estado trae número de cuenta completo, nombre y todos los movimientos.
  - **La clave nunca sale del dispositivo ni se guarda:** el PDF se abre en el navegador.
  - **No se guarda una copia aparte del archivo.** Si se sube a mano, se lee en el navegador y no se
    envía. Si llega por correo, el PDF ya vive dentro del correo original, que la ingesta guarda en
    su bucket privado `inbound-emails` (solo el backend lo lee).
  - A la BD solo llegan los movimientos que la persona acepta y un resumen del estado (cuenta,
    periodo, saldos).
- **Costo $0.** Sin OCR ni agregadores bancarios.
- **Un lector por banco**, con muestras anonimizadas fuera del repo y pruebas golden, como los correos.

## 4. Cómo funciona (el flujo)

```
Archivo (PDF / XLSX / CSV)
   │  1. Lector: en el navegador; el archivo no sale del dispositivo
   ▼
Estado normalizado  ── banco, producto, últimos 4, moneda, periodo, saldos, datos de tarjeta, líneas
   │  2. statement_preview(): RPC de solo lectura en Postgres
   ▼
Comparación         ── cuenta encontrada o "cuenta nueva", cada línea: ya está / falta / monto distinto,
   │                   lo que sobra en YBank, y si el saldo final cuadra
   │  3. La persona revisa y decide
   ▼
statement_apply()   ── una transacción atómica: crea la cuenta si hace falta, registra lo aceptado,
                       actualiza el corte o los datos de la tarjeta, aprende dígitos
```

### 4.1 El estado normalizado

Lo mismo para cualquier formato (código puro en `src/features/statements/core/`, sin Next, React ni
Supabase, para reusarlo en las apps móviles y en el Worker):

- `bankId`, `product` (`account` | `credit_card`), `last4` (de la cuenta y de las tarjetas que
  aparezcan), `currency` (una o dos, si la tarjeta es bimoneda).
- `period` (desde / hasta), `openingBalance`, `closingBalance`.
- Si es tarjeta: `cutoffDate`, `dueDate`, `minimumPayment` y `statementBalance` por moneda, `creditLimit`.
- `lines[]`: `date`, `amount` (**texto decimal**, nunca `number`: la aritmética es de Postgres),
  `direction` (débito / crédito), `description`, `reference` si la hay.
- `confidence` y `warnings`, para decir qué no se pudo leer en vez de adivinarlo.

### 4.2 La comparación (Postgres)

`statement_preview(p_statement jsonb)` es de solo lectura y devuelve:

1. **Cuenta:** la busca por banco, moneda y dígitos (los propios o aprendidos). Si no hay ninguna,
   propone **cuenta nueva** con nombre, banco, tipo, moneda, dígitos y, si es tarjeta, límite, día de
   corte y día de pago.
2. **Cada línea**, contra los movimientos de esa cuenta: **ya está** (mismo monto exacto, fecha ±2
   días, no usado por otra línea), **falta**, o **monto distinto** (con los dos valores).
3. **Sobran en YBank:** movimientos del periodo que el banco no tiene. Solo se avisa, nunca se borra.
4. **Saldo:** `account_balance_at(cuenta, hasta)` contra `closingBalance`: "Cuadra" o "Diferencia de
   X". También dice cómo quedaría si se aceptan todas las líneas que faltan.
5. **Datos que cambian:** por ejemplo "límite: antes X, el estado dice Y", para confirmar uno por uno.
6. **Ya importado:** si este mismo estado (cuenta y periodo) ya se aplicó, lo dice.

### 4.3 Aplicar (Postgres, atómico)

`statement_apply(p_statement jsonb, p_decisions jsonb)`, todo o nada:

- **Cuenta nueva:** se crea con `initial_balance = openingBalance` en la fecha de inicio del periodo,
  y sus líneas se registran como historial. Al terminar, su saldo debe ser igual al `closingBalance`
  del estado; si no, **no se aplica nada** y se explica la diferencia.
- **Líneas aceptadas:** pasan por las mismas reglas que `save_transaction` (saldos, impuesto DGII,
  pertenencia). Su `client_id` sale de banco, cuenta, fecha, monto, referencia y posición en el
  estado: importar dos veces no duplica.
- **Tarjeta:** guarda el corte en `card_statements` con `source = 'statement'`, y actualiza día de
  corte, día de pago y límite si la persona los aceptó.
- **Dígitos:** los de las tarjetas que aparecen en el estado se aprenden para esa cuenta (con la
  regla de siempre: nunca dos cuentas de la misma moneda con los mismos dígitos).
- **Registro:** una fila en `statement_imports` (usuario, cuenta, banco, periodo, saldos, cuándo),
  con RLS por dueño. Sin el archivo y sin la clave.

### 4.4 Riesgos de la comparación (los que más cuidado piden)

- **Impuesto DGII (0.15 %).** El banco lo muestra como **una línea aparte**; YBank lo guarda dentro de
  la transferencia (doc 03). La comparación debe reconocer que esa línea ya está, para no proponerla
  como un gasto nuevo. Necesita su propia prueba SQL.
- **Transferencias entre cuentas propias.** Una línea del estado puede ser la mitad de una
  transferencia que YBank ya tiene emparejada (doc 06). Se empareja por monto y fecha contra
  cualquier movimiento de la cuenta, incluidos los dos lados de una transferencia.
- **Tarjetas bimoneda.** Las líneas en US$ van al lado en dólares (`linked_card_id`), con sus propios saldos.
- **Fechas.** El banco usa la fecha de posteo y el correo la de la compra: por eso ±2 días, y nunca
  emparejar dos líneas con el mismo movimiento.
- **Categoría.** Las líneas nuevas necesitan categoría. ❓ Falta verificar qué regla usa hoy la
  ingesta para reusarla, en vez de crear otra.

## 5. Los lectores

### 5.1 PDF (estados del banco)

- **Librería:** `unpdf` (MIT, envuelve pdf.js de Mozilla; funciona en navegador, en Workers y en
  Edge Functions). Se probó en local con las muestras: abre LAFISE y QIK, y en APAP y BHD responde
  "pide clave" (`PasswordException`) en vez de fallar a ciegas.
- **Clave (decidido por el dueño el 2026-12-03): la escribe la persona.** YBank no la guarda ni la
  adivina.
  - **Subido a mano:** si el PDF la pide, aparece el campo "Clave del estado" en la misma pantalla.
  - **Llegado por correo** (APAP, BHD): queda un aviso en la bandeja, "Llegó tu estado de APAP ·
    Escribe la clave para leerlo". La persona lo toca ("Anotar"), escribe la clave en el formulario y
    el estado se procesa. **Al abrir con la clave, el aviso sale de la bandeja** (decidido por el dueño
    el 2026-12-03): el estado ya está leído y su comparación queda pendiente de revisión en la cuenta
    (`statement_imports` con estado `pending_review`), así que salir a mitad de la revisión no obliga a
    escribir la clave otra vez.
  - **Cómo se abre:** una Edge Function `statement-attachment` comprueba que el correo es de quien lo
    pide, saca el PDF del `.eml` guardado y se lo entrega a la app. El navegador lo abre con la clave
    **en memoria**: la clave nunca viaja al servidor.
  - Clave incorrecta: "La clave no abre este estado", y se puede reintentar. Nada se compara hasta
    que abra.
- **Un lector por banco y producto** (`lafise/card`, `qik/card`, `apap/savings`, `bhd/savings`,
  `scotiabank/checking`): de las posiciones del texto saca encabezado, saldos y la tabla de
  movimientos. Cada uno con una muestra anonimizada (valores ficticios del mismo formato) y su
  resultado esperado, como `__fixtures__` de la ingesta.
- **Banco o formato desconocido:** "Todavía no sabemos leer estados de este banco", sin intentar nada.

### 5.2 Excel / CSV

- **Librería:** SheetJS Community Edition (Apache-2.0), instalada desde su CDN oficial. La versión
  de npm está abandonada. Se elige porque los bancos suelen exportar `.xls` viejo, además de
  `.xlsx` y `.csv`, y las alternativas MIT solo leen `.xlsx`.
- **Formato de banco conocido:** si las columnas coinciden con un formato registrado, se lee solo,
  como un PDF. Faltan muestras de las exportaciones de cada banco (§9).
- **Hoja propia (genérica):** YBank detecta la fila de encabezados y **propone** qué columna es
  fecha, descripción y monto (o débito y crédito por separado). La persona lo confirma o corrige con
  una vista previa de las primeras filas. La hoja no trae saldos, así que no hay "¿cuadra?": solo
  ya está / falta. El mapeo se recuerda para la próxima vez que suba un archivo con las mismas
  columnas.
- Se elige la cuenta a mano si la hoja no la dice.

## 6. Dónde vive en la app (borrador, antes de maquetas)

- **Detalle de una cuenta o tarjeta → "Importar estado"**: es el caso más común, porque la cuenta ya
  se conoce. Acepta PDF, XLSX y CSV.
- **Crear cuenta → "Desde un estado de cuenta"**: el estado rellena el formulario y trae el historial.
- **Bandeja, por correo.** LAFISE, QIK, APAP y BHD envían el PDF por correo:
  - Sin clave (LAFISE, QIK): el Worker lo lee al llegar y deja la comparación lista en la bandeja.
  - Con clave (APAP, BHD): aviso en la bandeja, la persona escribe la clave en el formulario, el
    estado se procesa y el aviso sale de la bandeja (§5.1).
  - Scotiabank no adjunta el estado: su aviso dice "Descárgalo de tu banca en línea y súbelo aquí".

### Análisis desde el rol (para la pantalla de revisión)

1. **Meta:** "Mi cuenta en YBank es la misma que la del banco, y sé exactamente qué faltaba".
2. **Concepto:** calma y control. Es una revisión de papeles, no un juego. La gracia, si la hay, al final: cuadró.
3. **Objeto:** el estado del banco puesto **al lado** de mi libreta. Dos columnas que se cotejan
   línea por línea, con una marca en cada una.
4. **Materia:** papel. Las líneas que ya estaban quedan quietas y tenues. Las que faltan son las
   únicas que piden algo. Al aceptarlas se asientan en la libreta, sin volar.
5. **Causa:** la persona subió el archivo y la persona acepta. Nada se mueve solo.
6. **Frecuencia:** una vez al mes por cuenta. Puede ser algo más rica que una pantalla diaria, sin exagerar.
7. **Alcance:** la misma revisión sirve para PDF, Excel y, más adelante, para el correo automático.
   No se reutiliza para la bandeja diaria.
8. **Fracaso:** se ve mal si la lista de "ya está" tapa lo que falta, si el "Cuadra" aparece cuando
   no cuadra, o si aceptar todo de un toque registra algo que la persona no miró.

**Una cifra manda:** la diferencia ("Faltan 3 movimientos · RD$ X") o "Cuadra". La acción principal es
**un botón**: "Agregar los 3". El detalle se abre línea por línea.

## 7. Escenarios (borrador para aprobar)

- *Dado* un estado de LAFISE cuya cuenta ya existe y cuadra, *cuando* lo importo, *entonces* veo
  "Cuadra", no se propone nada y se guarda el corte de la tarjeta.
- *Dado* un estado con una línea que no está en YBank, *cuando* lo importo, *entonces* se propone con
  fecha, monto y descripción. *Cuando* la acepto, se registra **una vez**, y si importo el mismo
  estado otra vez, ya no se propone.
- *Dado* un movimiento que entró por correo con la fecha de compra y en el estado tiene la fecha de
  posteo (1 día después), *entonces* se reconoce como "ya está".
- *Dado* una transferencia con impuesto DGII ya registrada, *entonces* ni la transferencia ni la
  línea del impuesto del estado se proponen.
- *Dado* un movimiento en YBank que no está en el estado, *entonces* se avisa y **no se borra**.
- *Dado* un estado de una cuenta que no existe, *cuando* lo importo, *entonces* se propone crearla con
  los datos del estado. *Cuando* acepto, se crea con su historial y su saldo es igual al saldo final
  del estado.
- *Dado* un estado cuyo límite cambió, *entonces* se muestra "antes / ahora" y solo cambia si lo acepto.
- *Dado* un PDF con clave que subo a mano, *entonces* aparece "Clave del estado". *Cuando* la escribo
  mal, "La clave no abre este estado" y puedo reintentar. *Cuando* la escribo bien, se lee, y la
  clave no se guarda ni se envía al servidor.
- *Dado* que llega por correo un estado de APAP con clave, *entonces* la bandeja muestra "Llegó tu
  estado de APAP · Escribe la clave para leerlo". *Cuando* la escribo bien en el formulario, el
  estado se procesa, el aviso sale de la bandeja y paso a la revisión. *Cuando* salgo sin terminar, la
  revisión sigue pendiente en la cuenta y no me vuelve a pedir la clave. *Cuando* la escribo mal, el
  aviso se queda.
- *Dado* que llega por correo un estado sin clave (LAFISE, QIK), *entonces* la bandeja muestra la
  comparación lista para revisar, sin pedir nada.
- *Dado* el aviso del estado de otra persona, *entonces* `statement-attachment` no entrega su PDF.
- *Dado* un PDF de un banco sin lector, o una imagen escaneada, *entonces* se dice claramente y no se
  compara nada.
- *Dado* una hoja propia con columnas "Día", "Concepto" y "Valor", *cuando* la subo, *entonces* YBank
  propone el mapeo y una vista previa. *Cuando* lo confirmo, compara y propone lo que falta, y la
  próxima hoja con esas columnas ya no pregunta.
- *Dado* una hoja con una fila ilegible (fecha inválida), *entonces* esa fila se marca y no se
  importa; las demás sí.
- *Dado* un estado en dólares, *entonces* solo se compara con la cuenta o el lado en dólares, sin conversiones.

## 8. Fases (cada una es un PR usable por sí solo)

| Fase | Qué entrega | Depende de |
|---|---|---|
| **A. Base + Excel/CSV genérico** | Estado normalizado, `statement_preview` / `statement_apply`, `statement_imports`, la pantalla de revisión y el lector genérico de hojas con mapeo. Ya sirve para cualquier banco que exporte. (**Backend en curso**: `20261204100000_statements_phase_a.sql`, `src/features/statements/core/types.ts`) | — |
| **B. PDF de tarjetas: LAFISE y QIK** | Lectores con sus pruebas golden y el corte guardado en `card_statements`. | A |
| **C. PDF con clave: APAP y BHD** (+ Scotiabank en PDF) | Campo "Clave del estado" al subir a mano, apertura en memoria y lectores de cuentas de ahorro. **Hecho en lógica (2026-12-08):** apertura con clave (`password_required` / `wrong_password`) y lectores de APAP, BHD y **Scotiabank** (cuenta corriente o de ahorro, sin clave; se adelantó desde la fase E porque el dueño lo necesitaba). Verificados con las muestras reales en local. El campo en pantalla es de la sesión de frontend. **BHD:** la única muestra no tenía movimientos; sus filas se leen por columnas y se comprueban contra los totales impresos (un formato distinto termina en aviso, nunca en un error silencioso). **APAP** no imprime saldo inicial: no hay contra qué sumar. | A |
| **D. Crear cuenta desde un estado** | Entrada en "Crear cuenta" y cuenta nueva con historial. | B o C |
| **E. Formatos de Excel de banco y Scotiabank** | Lectores de exportaciones conocidas. **Popular en PDF (cuenta, con clave): hecho en lógica (2026-12-10)**, verificado con una muestra real en local (cuadra con los balances y con los totales impresos); las pruebas usan datos ficticios con su forma. Sus estados por correo ya se pueden abrir. | A + muestras |
| **F. Por correo, en la bandeja** | Sin clave: el Worker lee al llegar. Con clave: aviso con formulario y `statement-attachment`. Scotiabank: aviso para subirlo. | B, C |

## 9. Decisiones del dueño

Ya decididas (2026-12-03 y 2026-12-04):
- ✅ Excel: **ambos**, formato de banco y hoja propia con mapeo.
- ✅ Saldo: **proponer movimientos**; no se ofrece un ajuste de saldo.
- ✅ Bancos con muestra de estado: QIK, BHD, APAP, Scotiabank, LAFISE.
- ✅ Clave: la escribe la persona, al subir el archivo o desde el aviso de la bandeja.
- ✅ **Retención de `.eml` (2026-12-04):** no guardar correos de forma permanente; en Storage (`inbound-emails`) solo se conservan mientras estén pendientes en la bandeja y se eliminan al confirmarlos o descartarlos (plan Free de Supabase).
- ✅ **Orden de fases (2026-12-04):** empezar por la **Fase A** (`A → B → C → D → E → F`).

Pendientes:
1. **Muestras que faltan:** el estado de Scotiabank descargado de la banca en línea, y archivos
   exportados en Excel/CSV de los bancos que lo permitan.

## Emparejar sin confundir movimientos parecidos (`20261210100000_statement_matching_by_words.sql`)

Aprobado por el dueño el 2026-12-10. El paso 2 de `statement_preview` daba a cada línea, en el orden del estado, el movimiento libre más cercano del mismo monto (±2 días), sin leer descripciones. Reproducido en local: una farmacia de 500 (estado 10 nov, YBank 8 nov) se quedó con el supermercado de 500 (YBank 11 nov) y la línea del supermercado (12 nov) salió "falta": aceptarla duplicaba 500.

Reglas (las condiciones obligatorias no cambian: misma dirección, monto exacto, ±2 días):
- Todas las líneas a la vez: primero la que tiene **menos candidatos libres**, para que ninguna le quite a otra su única pareja.
- Entre candidatos gana el que comparte **más palabras** con el texto del estado (la descripción del movimiento y el texto del banco del que vino, `match_key`), sin números, acentos ni palabras genéricas ("compra", "pago", "transf"…: `statement_words`); luego la fecha más cercana.
- Si otro candidato es igual de bueno y se lee distinto, la línea lo dice: `alternatives` (ids). Cuál es no se puede saber y no cambia ningún saldo.

Escenarios (pruebas: `supabase/tests/statement_matching_by_words.test.sql`):
- **M1** Farmacia y supermercado de 500 con fechas cruzadas: cada línea con su movimiento, ninguna "falta".
- **M2** Mismo monto y día: gana el que se lee como el estado (Uber, no la pizzería).
- **M3** Dos candidatos que nada distingue y se leen distinto: emparejada, con el otro como alternativa.
- **M4** Dos movimientos idénticos para dos líneas idénticas: los dos emparejados, sin dudas.
- **M5** Un movimiento y dos líneas de ese monto: se lo queda la que se lee como él; la otra falta.
- **M6** Un centavo de diferencia o 4 días: nunca se emparejan, digan lo que digan.
- **M7** Las palabras genéricas del banco no hacen parecidos dos textos.
