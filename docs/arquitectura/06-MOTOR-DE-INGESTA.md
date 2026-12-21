# 06 — Motor de ingesta y parser de correos bancarios

> Estado: **propuesta** · Fecha: 2026-11-25
> El parser es el **corazón de YBank**: casi todos los datos entran por aquí. Precisa más diseño que cualquier otra pieza.
> Refina `01 §B`, `04` y `05`.

## 1. El problema

- Cada banco usa su propio HTML (tablas anidadas, estilos inline, imágenes, texto oculto) y a veces solo texto plano.
- **Distintos términos para lo mismo**: "Consumo", "Compra aprobada", "Transacción realizada", "Débito a su cuenta"… todos significan *compra*.
- Formatos de número y fecha distintos (`RD$1,234.56`, `DOP 1.234,56`, `25/11/2026`, `11/25/2026`, `25 nov. 2026`).
- Los bancos **cambian las plantillas sin avisar**.
- Hay correos que no son transacciones (OTP, promociones, avisos) y deben ignorarse **sin perder** uno real.

### Qué falla en el v4.8 (n8n)

Una sola función con ~100 regex genéricas aplicadas al texto aplanado de **todos** los bancos. Una regla pensada para un banco puede capturar el dato equivocado en otro (ej. `(cuenta|tarjeta)…(\d{4})` toma los primeros 4 dígitos que encuentre). No hay tests, ni versión del parser guardada con cada resultado, ni forma de reprocesar. **El riesgo es el diseño, no el lugar donde corre.**

## 2. Principio rector: separar *dónde corre* de *qué hace*

```
┌─────────────────────────────────────────────────────────────────┐
│  @ybank/ingestion-core   (TypeScript puro, sin Node/Deno/DOM)   │
│  MIME → normalización → identificación → adaptador del banco →  │
│  BankEvent validado + confianza + trazas                        │
│  Testeado con un corpus de correos reales anonimizados          │
└───────────────▲───────────────▲───────────────▲─────────────────┘
                │               │               │
   Edge Function (tiempo     Script Node /     Vitest (CI)
   real, un correo)          GitHub Actions    
                             (importación histórica,
                              reprocesar en lote)
```

- **La librería es la pieza robusta**: determinista, sin E/S y 100 % testeable.
- **El host es reemplazable.** Hoy: Edge Function para tiempo real y GitHub Actions para lotes grandes, ambos gratis. Si algún día hace falta otro (un worker propio), se cambia el host sin tocar el parser.
- Dependencias **puras de JS** que corren igual en Deno, Node y Workers: `postal-mime` (MIME) y `htmlparser2` (HTML).

**Sobre la Edge Function como host:** procesar un correo es parsear unos KB de HTML, milisegundos de CPU, muy por debajo de los límites. Lo que sí sería frágil es **recibir y procesar en el mismo paso**: si el procesamiento falla, el correo se pierde. Por eso se desacoplan (§3).

## 3. Pipeline durable (recibir ≠ procesar)

```
Cloudflare Email Worker ──POST MIME crudo (HMAC)──► Edge Function `receive-email`
                                                     1. verifica firma + remitente
                                                     2. guarda el .eml en Storage (inmutable)
                                                     3. inserta inbound_emails (status=queued)
                                                     4. encola en pgmq
                                                     → responde 200 (rápido, sin parsear)

pg_cron (cada minuto) ──► Edge Function `process-emails`
                           lee un lote de la cola (pgmq, con visibility timeout)
                           → ingestion-core.parse(eml)
                           → RPC ingest_bank_transaction (idempotente por message_id)
                           → ack | reintento con backoff | dead-letter tras N intentos
```

- **pgmq (Supabase Queues)** es una cola durable dentro de Postgres: gratis, con reintentos y sin servicios extra.
- **Nada se pierde:** el correo crudo queda guardado antes de cualquier procesamiento.
- **Reprocesar es gratis:** cuando un adaptador mejora, se vuelven a encolar los `failed`/`needs_review`, o todo un banco o rango de fechas. Idempotente por `message_id`.

### 3.1 Implementación en la BD (I2, `20261129180000_ingestion_pipeline.sql`) ✅

| Pieza | Quién la llama | Qué hace |
|---|---|---|
| `ingestion_addresses` + `my_ingestion_address()` | usuario | Alias aleatorio de 12 caracteres por usuario (`<alias>@<dominio>`); así se sabe de quién es cada correo sin revelar nada de la persona. |
| `inbound_emails` | — | Bandeja: una fila por correo, pase lo que pase. Única por `(user_id, dedupe_key)` (Message-ID, o `sha256:` del crudo si no tiene). El usuario solo la lee (RLS) y no ve la ruta del `.eml`. |
| Bucket `inbound-emails` | service role | `.eml` crudo, privado, sin políticas. Se borra cuando el correo se resuelve. |
| Retención (`purge_resolved_inbound_emails`, cron diario) | solo cron | A los 90 días de resuelto un correo se borra lo que vino de él (asunto, remitente, `event`, `trace`, parámetros, deshacer, enlace, texto) y se marca `purged_at`. Queda lo técnico, y la clave contra duplicados sigue impidiendo tomar dos veces el mismo correo (decisión del dueño 2026-12-21). |
| `ingestion_receive()` | Edge Function | Alias → dueño; inserta y encola. Entrega repetida = misma fila, sin reencolar. Alias desconocido = sin fila. |
| `ingestion_read_batch()` | Edge Function | Lote de pgmq con *visibility timeout*; más de N intentos → `failed` (dead letter). |
| `ingest_bank_transaction()` | Edge Function | Guarda el `ParseResult`. Si es `parsed`, registra **con `save_transaction()` como el dueño** (mismas reglas de saldos, DGII y propiedad). Si no se puede registrar sin ambigüedad → `needs_review` con el motivo. Idempotente (bloqueo de fila) y confirma el mensaje de la cola en la misma transacción. |
| `requeue_inbound_emails()` | operador | Reprocesa pendientes; nunca los `recorded`/`dismissed`. |
| `confirm_inbound_email()` / `dismiss_inbound_email()` | usuario | Cola de revisión: confirmar (o corregir) registra con los permisos del usuario; descartar. Dos confirmaciones del mismo correo: la segunda falla y se deshace. |

**Cuenta del evento:** se busca la cuenta activa del usuario con esos 4 últimos dígitos **y esa moneda**; debe ser exactamente una. Una débito en pesos usada afuera avisa en US$ pero descuenta pesos: va a revisión, nunca se registra con el monto equivocado. Las tarjetas de dos monedas comparten dígitos y se distinguen por la moneda.

| `eventType` | Movimiento |
|---|---|
| `purchase` / `fee` | gasto |
| `transfer_in` / `reversal` | ingreso |
| `transfer_out` | transferencia (a una cuenta propia si reconoce la contraparte; si no, a terceros, con DGII) |
| `card_payment` | transferencia a la tarjeta (el correo puede venir de la tarjeta o del banco) |
| `informative` | no se registra solo |

Pruebas: `supabase/tests/ingestion_pipeline.test.sql` (58 comprobaciones).

### 3.2 Recepción y proceso (I3)

| Pieza | Dónde | Qué hace |
|---|---|---|
| `workers/email-ingest` | Cloudflare (Email Routing, regla *catch-all*) | Firma el correo crudo (HMAC) y lo envía a `receive-email`. Destinatario desconocido (404) → rebota. Otro fallo → error, el servidor de origen reintenta. |
| `receive-email` | Edge Function | Verifica firma y antigüedad (5 min), guarda el `.eml` en `inbound-emails/<alias>/<sha256>.eml` y llama a `ingestion_receive()`. No parsea. |
| `process-emails` | Edge Function | Lee un lote, parsea con `ingestion-core` y llama a `ingest_bank_transaction()`. Si un correo falla, lo reporta y sigue con los demás (vuelve tras el *visibility timeout*). |
| `ingestion_tick()` + pg_cron | BD | Cada minuto; solo llama a `process-emails` si hay mensajes visibles. URL y credencial en Vault (`ingest_process_url`, `ingest_cron_secret`). |
| `banks/index.ts` | `ingestion-core` | Registro de adaptadores. Hoy solo `gmail-forwarding`: el correo de confirmación de reenvío de Gmail queda `ignored` con motivo `gmail_forwarding_confirmation` (el código va en el asunto). |

- La lógica vive en `supabase/functions/_shared/*.ts` (probada con Vitest); cada `index.ts` solo la conecta con Supabase. `ingestion-core` usa imports relativos con `.ts` para que Deno, Next y Vitest lean el mismo código (lo exige `purity.test.ts`).
- **Correos de más de 5 MB** (`core/mime/oversized.ts`): ni rebotan ni se pierden. El Worker no carga el cuerpo: envía solo los encabezados, con la marca `x-ybank-oversized` encima y firmados como cualquier correo. El lector devuelve `needs_review` con motivo `email_too_large` y sin evento, así que nunca se registra un movimiento.
  - **O1.** Dado un correo de 15 MB de un banco conocido, entonces queda un aviso en el Buzón con su asunto, y dice que el estado se puede subir en «Importar estado».
  - **O2.** Dado un asunto que normalmente se ignora (una clave, una promoción), entonces también avisa: sin el cuerpo no se decide que no importaba.
  - **O3.** Dado el mismo correo entregado dos veces, entonces hay un solo aviso (se conserva el `Message-ID`).
  - **O4.** Dado un destinatario desconocido, entonces rebota, como siempre.
  - **Orden:** primero la función (la CI, al fusionar) y después el Worker, que se despliega a mano. Al revés, el correo sale como formato desconocido.
- **Secretos por entorno** (nunca en el repo): `INGEST_WEBHOOK_SECRET` (función `receive-email` + Worker) e `INGEST_CRON_SECRET` (función `process-emails` + Vault).
- **Un solo dominio, un solo destino:** la regla *catch-all* de `ybankapp.com` apunta a un único Worker. Mientras la ingesta se prueba, apunta a **staging**; al pasar a producción, producción toma el dominio y staging pasa a un subdominio.

### 3.3 Contrato para la UI (pantallas pendientes)

- **Bancos soportados y filtro de Gmail** (`src/features/ingestion/core/banks/catalog.ts`, sin dependencias: se puede importar en el navegador): `BANK_SENDERS` → `[{ id, name, domains, knownSubdomains? }]` y `gmailFilterQuery()` → el texto para el campo "De" del filtro (dominios y subdominios conocidos unidos por `OR`). Los adaptadores toman sus dominios de ahí: un banco nuevo aparece solo en la pantalla de configuración.

- **"Ver correo"** (`20261201340000_inbox_email_text.sql`): `rpc('inbound_email_body', { p_email_id })` → `{ from, subject, receivedAt, text }`. `text` es el texto visible del correo (líneas simples, sin HTML: sin rastreadores ni enlaces que seguir), hasta 20.000 caracteres; `null` para avisos de seguridad (pueden traer una contraseña) y para correos procesados antes de este cambio. Solo el dueño del correo lo lee (`ybank.inbound_email_not_found` para cualquier otro).

El backend está listo. Estas tres pantallas faltan. Las cachés se invalidan con las factories. `DataVersionSync` ya refresca movimientos, cuentas y métricas cuando cambian datos desde fuera de la app.

**1. "Tu correo de YBank"** (Preferencias o pantalla propia)

- **La dirección:** `rpc('my_ingestion_address')` devuelve un alias de 12 caracteres y la dirección es `${alias}@ybankapp.com`. El alias se crea la primera vez.
- **Guía:**
  - Gmail → Configuración → Reenvío → Añadir dirección.
  - Confirmar con el enlace de Gmail.
  - Crear un filtro por los remitentes de los bancos → Reenviar a esa dirección.
  - No marcar "aplicar a conversaciones existentes".
- **La confirmación de Gmail:** llega como fila de `inbound_emails` con `reason = 'gmail_forwarding_confirmation'` (`ignored`).
  - El enlace está en **`confirmation_url`** (migración `20261130200000_gmail_confirmation_url.sql`).
  - Mostrar un botón **"Confirmar en Gmail"** que abra ese enlace. Usar la fila más reciente con `confirmation_url` no nulo.
  - **Seguridad:** solo se guardan enlaces `https://mail-settings.google.com/mail/…` o `https://mail.google.com/mail/…`. Lo comprueban el parser, la función y la columna. Un correo falso no puede convertir ese botón en un enlace de phishing.
  - Si `confirmation_url` es nulo (correo falso o formato desconocido), no mostrar botón: decir "Revisa la confirmación en tu Gmail".

**2. Cola de revisión**

- **Lectura:** `SELECT` de `inbound_emails`. La RLS solo deja ver las filas del usuario, y `storage_path` no es legible.
  - Pendientes: `status IN ('needs_review','unknown_template','failed')`. Sirve como contador para un badge.
  - Columnas: `id, status, reason, bank_id, template_id, subject, from_address, received_at, event, transaction_id`.
  - `event` (jsonb): `eventType, amount` (texto "1234.56"), `currency, occurredOn, occurredAt?, accountLast4?, counterpartyLast4?, counterpartyName?, merchant?, reference?, taxCharged?`.
- **Confirmar:** `rpc('confirm_inbound_email', { p_email_id, p_tx })`. `p_tx` es el mismo jsonb que `save_transaction`.
  - Crea el movimiento y marca `recorded`.
  - Aprende los 4 dígitos para esa cuenta si coincide la moneda (§5.4).
  - Prellenar el formulario con `event`. La cuenta sugerida es la que termina en `accountLast4`.
- **Descartar:** `rpc('dismiss_inbound_email', { p_email_id })`.
  - Error posible: "Este correo ya fue resuelto o no existe".
- **Motivos (`reason`):**
  - Los de la BD ya vienen en español (p. ej. "No encontramos una cuenta DOP terminada en 1234").
  - Códigos que hay que traducir: `declined`, `schedule_notice`, `gmail_forwarding_confirmation`, `paired_with_existing_movement` (este aparece con `recorded`: "emparejado con un movimiento que ya existía").

**3. Dígitos de tarjeta en el editor de cuenta**

- **Lista:** `SELECT` de `account_digit_aliases` (`account_id, last4, source, created_at`). **Borrar:** `DELETE` directo (la RLS lo permite).
- **Agregar:** `rpc('add_account_digits', { p_account_id, p_last4 })`. Devuelve cuántos correos pendientes tienen esos dígitos (siguen en el buzón, ahora sugiriendo la cuenta; no se registran solos).
  - Errores: "Otra cuenta en esa moneda ya termina en 1234", "Escribe los 4 últimos dígitos", "Cuenta no encontrada".

`database.types.ts` aún no incluye `inbound_emails`, `account_digit_aliases` ni estas rpc. Hay que regenerarlos al empezar.

### 3.4 Errores y motivos traducibles (i18n, `20261130240000_error_keys.sql`)

Todos los errores de las funciones de la BD (`public`) salen por `public.app_error()`:

- **`message`** = el texto en español, como siempre. Un cliente que no traduce (una pantalla vieja, una app móvil) sigue mostrando texto legible, nunca una clave.
- **`details`** = `{"code": "ybank.<snake_case>", "params": {...}}`.
  - `code` es la clave estable, y los catálogos de traducción (ICU) la usan tal cual.
  - Los nombres de `params` coinciden con los marcadores del catálogo: `{last4}`, `{currency}`…
- **El SQLSTATE de antes se conserva**, así que quien atrapa por condición (`unique_violation`…) sigue funcionando.
- **En el cliente:** `readDbError(error)` / `dbErrorText(error)` (`src/shared/supabase/errors.ts`).
- **Regla:** `supabase/tests/error_keys.test.sql` falla si una función nueva usa `RAISE EXCEPTION` sin clave.

**Motivos de la bandeja (`inbound_emails`):**

- **`reason_code`** (snake_case, sin prefijo) y **`reason_params`** (jsonb). `reason` queda como texto en español.
- **Un error con clave** guarda su código sin el prefijo `ybank.`, por ejemplo `account_not_found_by_digits` con `{currency, last4}`.
- **Códigos del lector y del flujo:** `declined`, `schedule_notice`, `account_statement`, `security_notice` (el correo guardado se borra), `promotion`, `forwarded_email` (reenviado a mano: revisar, §5.7), `gmail_forwarding_confirmation`, `paired_with_existing_movement`, `unknown_sender` `{domain}`, `unknown_template`, `extraction_failed`, `invalid_event`, `too_many_attempts`, `unexpected_error`.

| Clave (`details.code`) | Parámetros (`details.params`) | Texto en español (`message`) |
|---|---|---|
| `ybank.account_digits_taken` | {last4} | Otra cuenta en esa moneda ya termina en {…} |
| `ybank.account_missing_in_email` | {currency} | El correo no dice la cuenta y no tienes una sola cuenta {…} en este banco |
| `ybank.account_name_required` | — | El nombre de la cuenta es requerido |
| `ybank.account_not_found_by_digits` | {currency} {last4} | No encontramos una cuenta {…} terminada en {…} |
| `ybank.account_not_found` | — | Cuenta no encontrada |
| `ybank.account_not_owned` | {accountId} | La cuenta no es tuya |
| `ybank.amount_must_be_positive` | — | El monto debe ser mayor que 0 |
| `ybank.available_only_credit_cards` | — | Solo las tarjetas de crédito tienen disponible |
| `ybank.available_required` | — | Escribe el disponible |
| `ybank.balance_change_not_allowed` | — | Los saldos solo cambian con movimientos |
| `ybank.balance_required` | — | Escribe el saldo |
| `ybank.card_cutoff_missing` | — | La tarjeta no tiene día de corte |
| `ybank.card_link_credit_only` | — | Solo se enlazan tarjetas de crédito |
| `ybank.card_link_primary_is_secondary` | — | La tarjeta principal no puede ser secundaria de otra |
| `ybank.card_link_primary_to_primary` | — | Una tarjeta principal no puede enlazarse a otra |
| `ybank.card_link_same_currency` | — | Las tarjetas enlazadas deben ser de monedas distintas |
| `ybank.card_link_self` | — | Una tarjeta no puede enlazarse consigo misma |
| `ybank.card_not_found` | — | Tarjeta no encontrada |
| `ybank.card_payment_without_card` | — | El pago de tarjeta no tiene una tarjeta de destino |
| `ybank.counterparty_not_found` | {last4} | No encontramos la otra cuenta del pago (terminada en {…}) |
| `ybank.credit_limit_required` | — | El límite de crédito es obligatorio para tarjetas de crédito |
| `ybank.cross_currency_card_payment` | {currency} {accountCurrency} | Pago de tarjeta entre monedas ({…} desde una cuenta en {…}): confírmalo con la tasa del banco |
| `ybank.cross_currency_target_required` | {exchangeRate} | Una transferencia entre monedas necesita el monto de destino |
| `ybank.destination_account_not_found` | — | Cuenta destino no encontrada |
| `ybank.destination_account_not_owned` | {accountId} | La cuenta destino no es tuya |
| `ybank.dual_card_rate_required` | — | Se necesita la tasa para una tarjeta bimoneda |
| `ybank.dual_card_use_card_balances` | — | En una tarjeta bimoneda los saldos se editan juntos |
| `ybank.email_already_resolved` | — | Este correo ya fue resuelto o no existe |
| `ybank.event_incomplete` | — | Evento incompleto |
| `ybank.event_not_recordable` | {eventType} | Este tipo de aviso no se registra solo ({…}) |
| `ybank.inbound_email_not_found` | {emailId} | Correo no encontrado |
| `ybank.institution_required` | — | Selecciona una institución financiera |
| `ybank.invalid_parse_status` | {status} | Resultado del lector no válido |
| `ybank.invalid_resolution` | — | Resolución no válida |
| `ybank.last4_required` | — | Escribe los 4 últimos dígitos |
| `ybank.name_required` | — | El nombre es requerido |
| `ybank.no_cash_account` | {currency} | Retiro de cajero: no hay una única cuenta de efectivo en {…} |
| `ybank.not_authenticated` | — | Inicia sesión para continuar |
| `ybank.onboarding_account_type_invalid` | — | Tipo de cuenta no válido para el inicio |
| `ybank.primary_card_not_found` | — | Tarjeta principal no encontrada |
| `ybank.receive_fields_required` | — | Faltan datos del correo recibido |
| `ybank.requeue_not_allowed` | — | Los correos registrados o descartados no se reprocesan |
| `ybank.same_account_transfer` | — | La cuenta destino debe ser distinta de la de origen |
| `ybank.secondary_card_not_found` | — | Tarjeta secundaria no encontrada |
| `ybank.split_total_mismatch` | {itemsTotal} {amount} | La suma del desglose ({…}) no coincide con el monto ({…}) |
| `ybank.transaction_not_found` | — | Movimiento no encontrado |
| `ybank.type_and_account_required` | — | Falta el tipo o la cuenta del movimiento |

## 4. Etapas del parser (`ingestion-core`)

| # | Etapa | Qué hace | Por qué |
|---|---|---|---|
| 1 | **Decodificar MIME** | charset, quoted-printable, base64, multipart recursivo; elige `text/html` y conserva `text/plain` | Los bancos mezclan formatos |
| 2 | **Normalizar documento** | HTML → **estructura**, no texto plano: celdas de tabla → pares `etiqueta: valor`, sin texto oculto/estilos; Unicode NFKC, `&nbsp;`, espacios | Las tablas de etiqueta/valor son lo más estable de un correo bancario; aplanar todo destruye esa estructura |
| 3 | **Identificar banco y plantilla** | dominio del remitente + DKIM `d=` + huella de plantilla (frases ancla) → `bank_id` + `template_id` | Cada plantilla tiene su adaptador; nada de reglas globales |
| 4 | **Adaptador del banco** (Strategy) | reglas **por plantilla**: extrae campos crudos de la estructura | Un banco nuevo o una plantilla nueva = archivo nuevo; no rompe a los demás |
| 5 | **Vocabulario canónico** | diccionario por banco: términos → `event_type` (`purchase`, `transfer_out`, `transfer_in`, `card_payment`, `reversal`, `fee`, `informative`) | Resuelve "distintos términos para lo mismo" en un solo lugar, como dato |
| 6 | **Normalizar valores** | montos (`1,234.56` vs `1.234,56`, `RD$`/`US$`/`DOP`/`USD`), fechas (formato declarado por plantilla, meses en español), zona horaria RD | Funciones puras con tests de propiedades |
| 7 | **Validar** | Zod `BankEvent` + invariantes (monto > 0, moneda válida, últimos 4 dígitos con formato válido) | Nunca sale un evento malformado |
| 8 | **Puntuar confianza** | cada campo con su origen; confianza alta solo si los campos obligatorios salieron de reglas fuertes de la plantilla | Decide si se registra solo o va a revisión |

**Salida:** `ParseResult = { status: 'parsed' | 'ignored' | 'needs_review' | 'unknown_template', event?, confidence, parserVersion, trace[] }`. El `trace` explica qué regla extrajo cada campo, para depurar sin adivinar.

## 5. Calidad: cómo se vuelve "totalmente robusto"

1. **Corpus de correos reales** por banco y por plantilla, **anonimizados** (nombres, números de cuenta y referencias reemplazados por valores ficticios con el mismo formato). Cada uno trae su `BankEvent` esperado.
   - Un script de anonimización convierte un `.eml` real en fixture.
   - **Datos reales nunca entran al repo**, ni siquiera si es privado.
2. **Golden tests en CI:** cualquier cambio en un adaptador corre todo el corpus. Si cambia la salida de un correo que ya funcionaba, el CI falla.
3. **Tests de propiedades** para montos y fechas (miles de entradas generadas).
4. **Versión del parser guardada** en cada transacción ingerida (`parser_version`, `template_id`).
5. **Detección de cambios de plantilla:** si un remitente bancario conocido produce `unknown_template` o baja confianza, se alerta (inbox de revisión + contador en la UI). Ese correo se convierte en un fixture nuevo.
6. **Cola de revisión en la UI:** lo que no tiene confianza alta **no se registra solo**. El usuario lo confirma o corrige en un clic, y la corrección se guarda como fixture candidato.
7. **Nunca se descarta en silencio:** `ignored` también guarda el motivo (OTP, promoción…) y es auditable.

### 5.1 Cómo se agrega un banco o una plantilla (I4)

1. El dueño descarga los correos originales (Gmail → ⋮ → *Descargar mensaje*) a una carpeta **fuera del repo**, una subcarpeta por banco.
2. Anonimizar en su máquina (solo imprime conteos):
   ```
   node --experimental-strip-types scripts/ingestion/anonymize-emails.ts <muestras> <muestras-anon> --name "Nombre Apellidos"
   ```
   Cambia montos, cuentas, tarjetas, referencias y teléfonos por valores ficticios del mismo formato (la misma cuenta, el mismo número falso en todos los correos), el titular y los nombres en campos de persona, frases como "a la cuenta … de *Nombre*" y textos libres (motivo, concepto); deja fechas, horas y comercios; descarta adjuntos, cabeceras técnicas y rastreo de enlaces. Escribe `NN.eml` + `NN.review.txt`.
3. Comprobar que ningún número largo del original sobrevive y **revisar a mano** cada `review.txt`. Las reglas son heurísticas: en la primera tanda se escapó un nombre en una frase y se agregó la regla.
4. Copiar los `.eml` a `src/features/ingestion/core/banks/__fixtures__/<banco>/`, escribir el adaptador (`banks/<banco>.ts`: una lista de plantillas con `matches` y `extract`, ver `kit.ts`) y fijar el resultado verificado campo a campo en `__fixtures__/expected.json` (`golden.test.ts`).

### 5.2 Bancos cubiertos

| Banco | Plantillas | Notas |
|---|---|---|
| APAP | consumo con tarjeta, intereses de certificado, **depósito por cancelación de certificado**, retiro de cajero, transferencia entrante, estado de cuenta, avisos de acceso, publicidad | Intereses → `informative` (revisión: el neto cae en una cuenta que el correo no dice). Estado de cuenta mensual (`statements.apap.com.do`, PDF) → `ignored` (`account_statement`). La cancelación de un certificado → `informative` (revisión, rellenada como ingreso: el capital era del usuario; si lleva el certificado como cuenta, lo registra como traspaso). Avisos de acceso ("clave temporal", token) → `ignored` (`security_notice`) y **el lector borra el correo guardado** (puede traer una contraseña). Publicidad ("Realiza tu próximo retiro…") → `ignored` (`promotion`). |
| Banreservas | consumo con tarjeta, retiro de cajero, transferencia a tercero, pago de tarjeta de crédito, transferencia recibida | Cada etiqueta ("Monto:") va en una línea y su valor en la de abajo (`below` en `kit.ts`). Las alertas de tarjeta comparten el asunto "Notificaciones Banreservas": la plantilla se elige por la primera línea. Escribe horas de 24 h con sufijo ("18:04 PM"). Trae el impuesto (`taxCharged`) y el nombre del destinatario (§5.6). |
| BHD | pago de servicio recurrente, transferencia recibida | Montos sin moneda = pesos. |
| LAFISE | consumo con tarjeta, pago a la tarjeta, transferencia entrante, transferencia enviada | Pago y transferencia enviada sin fecha en el cuerpo: se usa la cabecera en hora de RD. La transferencia enviada no dice la cuenta de origen → la única cuenta del usuario en LAFISE (§5.5). El aviso de horarios LBTR que acompaña cada Pago al Instante → `ignored` (`schedule_notice`). |
| Popular | consumo con tarjeta, retiro con Código Cash | Tabla por columnas: títulos arriba, valores abajo (`column` en `kit.ts`). El retiro con Código Cash no trae dígitos → la única cuenta del usuario en el Popular (§5.5). Fechas DD/MM/YYYY sin hora. |
| Qik | consumo, reverso, tarjeta declinada, Toke recibido | Dos remitentes: alertas de tarjeta (`qik.do`, fechas MM-DD-YYYY) y movimientos de cuenta (`qik.com.do`, fechas "30 de nov. 2026"). Declinada → `ignored` (`declined`). Toke recibido → ingreso en "tu Cuenta en pesos *1234". |
| Scotiabank | retiro de cajero, Pago al Instante enviado, transferencia a terceros, depósito de nómina | La fecha sale de la cabecera; "$" solo = pesos. |

### 5.3 Transferencias entre cuentas propias (I4b, `20261130120000_ingest_pair_own_transfers.sql`) ✅

No todos los bancos avisan cuando **reciben** una transferencia (APAP sí, con los 4 últimos dígitos). Por eso la misma transferencia puede llegar en **uno o dos correos, en cualquier orden**, y además el usuario puede haberla anotado a mano. Debe existir **una sola vez**.

| Llega | Resultado |
|---|---|
| Solo "enviada" (con destino propio reconocido) | Transferencia completa entre cuentas propias. |
| "Enviada" y luego "recibida" | La recibida se **empareja** con la transferencia existente. |
| "Recibida" y luego "enviada" | El ingreso se **convierte** en la transferencia (`save_transaction` con `id`). |
| Anotada a mano y luego uno o los dos correos | Ambos se emparejan con la anotada. |

- **Condiciones para emparejar** (todas):
  - misma cuenta de destino;
  - mismo monto que llegó (`target_amount`);
  - fechas a ≤ 3 días;
  - un movimiento no reclamado ya por otro correo del mismo tipo. Dos transferencias reales del mismo monto nunca se funden.
  - **lo recibido no llega antes de lo enviado:** como mucho un día antes (aviso a las 23:59, correo del banco que envía después de medianoche); y **si el aviso de recibido dice quién envió, tiene que parecer el usuario** (`nickname_is_own`). Caso real 2026-12-01: un Toke de otra persona (D-1) se fundió con la transferencia propia del día D y Qik quedó 2,000 por debajo (`20261201360000_ingest_pairing_order_and_sender.sql`, pruebas P1-P4).
- **Concurrencia:** los correos de un usuario se procesan de a uno (`pg_advisory_xact_lock`).
- **Cómo se marca:** el correo emparejado queda `recorded` con `reason = 'paired_with_existing_movement'` y el `transaction_id` del movimiento existente.
- **Varios avisos del mismo banco para una sola transferencia** (`20261216100000_ingest_repeated_notice.sql`, función `ingest_find_notice`, pruebas N1-N8). BHD manda hasta tres: dos con número de confirmación y «Pagos al Instante en Proceso», sin número. Caso real 2026-12-14: el tercero creó un segundo movimiento.

  | Dado un aviso ya registrado, cuando llega otro | Entonces |
  |---|---|
  | con el mismo número, monto y moneda | es el mismo movimiento |
  | de transferencia enviada, sin número en **uno** de los dos, con las mismas cuentas, monto, día y minuto | es el mismo movimiento, en cualquier orden |
  | igual en todo, pero con **otro** número | son dos transferencias y se anotan las dos |
  | sin hora, o sin número en ninguno de los dos | no hay prueba: no se unen (si son idénticos y sin número, se pregunta: §5.11) |
  | de una compra igual | no se unen: pueden ser dos compras reales (misma salvedad, §5.11) |
  | de un movimiento que la persona **borró** | no vuelve a crearse: `ignored`, motivo `repeat_of_deleted_movement` |

  Un aviso que no dice la cuenta de origen no puede servir de puente entre dos cuentas: se miran todos los avisos del movimiento. `account_balance_check()` **no** detecta un duplicado, porque compara el saldo con los movimientos, no con la realidad.
- **Fuera de alcance:** transferencias propias **entre monedas**. Hoy el destino no se reconoce si la moneda difiere, así que se registran como enviada a terceros.

### 5.4 Dígitos de tarjeta de débito (I4c, `20261130140000_account_digit_aliases.sql`) ✅

Un consumo con **tarjeta de débito** trae los 4 dígitos de la **tarjeta**, no los de la cuenta (APAP: "Tarjeta de Débito terminada en …"). Por eso una cuenta puede conocerse por más de un juego de dígitos (`account_digit_aliases`), y `ingest_find_account` usa ambos.

- **Se aprende al confirmar en la revisión:** si el usuario registra el correo en una cuenta de la **misma moneda**, se guardan esos dígitos para esa cuenta. Lo aprendido vale **solo para los correos que lleguen después**: los otros pendientes con esos dígitos **no se registran solos**, se quedan en el buzón con la cuenta ya sugerida y se confirman uno por uno (decisión del dueño, 2026-12-01: en staging, confirmar una nómina registró solo un retiro de cajero).
- **También a mano:** con `add_account_digits(cuenta, últimos4)`. El usuario los ve y los borra (RLS); nadie los inserta directo.
- **Nunca ambiguo:** no se aprenden dígitos que otra cuenta activa del usuario **en esa moneda** ya usa. Los mismos dígitos en otra moneda son otra tarjeta y sí se permiten.
- **Qué no enseña nada:** los pagos de tarjeta (dos cuentas) y las confirmaciones con otra moneda.

### 5.5 Correos que no dicen la cuenta (I4d, `20261130160000_ingest_source_account_by_bank.sql`) ✅

Algunos correos no dicen de qué cuenta salió el dinero. Por ejemplo, "Transferencia exitosa" de LAFISE solo trae el monto y el destino.

- Cada institución tiene el código de su adaptador: `institutions.bank_code` = `BankEvent.bankId`. Se carga en la migración y en `seed.sql`.
- **Sin dígitos en el correo:** la cuenta es la **única** cuenta corriente o de ahorro activa del usuario **en ese banco y esa moneda**. Las tarjetas no cuentan.
- **Si no hay ninguna o hay varias:** el correo va a revisión con el motivo. Nunca se adivina entre dos cuentas.
- **Si el correo trae dígitos, mandan los dígitos.**
- Un banco nuevo necesita su `bank_code` para que esto funcione con él.

### 5.6 Destino propio que la app no conoce: proponer, no crear (I5)

> **Implementado** (`20261201120000_ingest_own_account_nicknames.sql`, prueba `ingest_own_account_nicknames.test.sql`), con el patrón real del dueño: sus cuentas propias se llaman "**<nombre> <banco>**" ("cliente apap").
>
> | Llega | Resultado |
> |---|---|
> | Apodo ya confirmado (`beneficiary_aliases`) | Transferencia propia, sin impuesto |
> | Apodo con una palabra de ≥ 4 letras que es el comienzo del nombre de pila | **Revisión** `reason_code = own_account_to_confirm`, `reason_params = {nickname, suggestedAccountId, bankName}`. Sugiere la cuenta si el apodo nombra un solo banco y hay una sola cuenta allí en esa moneda |
> | Cualquier otro nombre | A terceros con DGII, como antes |
>
> - **Al confirmar** (`confirm_inbound_email` con `transfer_to_account_id`) se aprenden el apodo y los 4 dígitos del destino para los correos siguientes; los demás pendientes con ese apodo se confirman uno por uno.
> - **Ajuste a R2:** la primera vez **no se registra nada hasta confirmar**. Ni siquiera la salida de la cuenta origen, porque eso exigiría un estado "transferencia sin destino ni impuesto" en la BD, con más riesgo para los saldos, a cambio de poco: con la sugerencia, confirmar es un toque.
> - **Pendiente:** R4 (recibida con Ordenante = el usuario desde una cuenta desconocida).
>
> El diseño original sigue abajo.

**Origen.** La primera transferencia real reenviada (LAFISE → Qik, 2026-11-30) se registró "a terceros", con impuesto. La cuenta Qik del usuario tenía mal los 4 dígitos. Si el usuario no tiene registrada la cuenta destino, pasa lo mismo: la app cobra un impuesto que no aplica.

**Historia.**
> **Como** usuario que mueve dinero entre sus cuentas, **quiero** que cuando un correo indique que el destino es mío y la app no conoce esa cuenta, **me proponga** crearla o unirla a una que ya tengo, **para** que la transferencia quede entre mis cuentas, sin impuesto, y sin cuentas ni saldos inventados.

**Decisión del dueño:** la app **propone, nunca crea** cuentas por su cuenta. Una cuenta creada sola empezaría en 0 y mostraría un saldo falso. También podría duplicar una cuenta que ya existe con otros dígitos, y una tarjeta de crédito sin límite ni corte rompe el disponible y el ciclo (doc 09).

#### Qué traen de verdad los correos (corpus §5.2)

| Correo | Nombre | Tipo de la cuenta destino | Banco destino |
|---|---|---|---|
| LAFISE "Transferencia exitosa" | "a la cuenta … **de X**": el **apodo del beneficiario** guardado en la app del banco, no el nombre legal | no | no |
| Scotiabank Pago al Instante / a terceros | no | no | Pago al Instante sí ("BANCO MULTIPLE LAFISE SA") |
| BHD / LAFISE "recibida" | **Ordenante** (nombre legal de quien envía) | — (el tipo que traen es el de la cuenta que recibe) | banco origen (BHD) |
| APAP "entrante" | no | — | no |

Ninguna "enviada" trae el nombre legal del usuario. La señal útil en las enviadas es el **apodo del beneficiario**. En las recibidas es el **Ordenante**.

#### Reglas

- **R1. Señales de "el destino es mío"**, de mayor a menor fuerza:
  1. **Dígitos:** coinciden con una cuenta o un alias de dígitos del usuario (§5.4). Ya funciona.
  2. **Alias de beneficiario confirmado** (el usuario ya dijo que "clien qik" es su cuenta Qik): **se registra solo** como transferencia propia. Se aprende al confirmar en la revisión, junto con los 4 dígitos (§5.4), y es propio de cada usuario.
  3. **Nombre probable:** el nombre del destinatario u ordenante contiene el **nombre de pila del usuario o su comienzo** (≥ 4 letras: "clien" de "Cliente"), o coincide con nombre de pila + un apellido de `profiles.full_name`. Sin importar tildes ni mayúsculas. **Nunca registra solo:** deja la transferencia "por confirmar" (R2), porque otra persona puede tener un nombre parecido. Un apellido solo **no** cuenta.

  **Dato del dueño (2026-11-30):** guarda sus cuentas propias como beneficiarios con **apodos**, del estilo "clien banco-x", nunca con el nombre legal. Por eso el alias confirmado (R1.2) es la señal principal desde el inicio, y el nombre probable (R1.3) solo sirve para preguntar la primera vez.
  4. **Sin señal:** transferencia **a terceros** con DGII (como hoy).
- **R2. Con señal 2 o 3 y cuenta destino desconocida, se registra "por confirmar":**
  - la salida en la cuenta origen, **sin impuesto** (la señal dice que es propia);
  - **no se acredita** ninguna cuenta destino todavía;
  - va a la revisión con dos acciones:
    - **"Es mi cuenta X":** une la transferencia a una cuenta existente (`save_transaction` con `id`) y aprende los dígitos (y el alias, si lo hubo).
    - **"Crear cuenta":** formulario **prellenado** con lo que diga el correo (banco, últimos 4, moneda, tipo). El usuario completa el resto y, al guardar, la transferencia queda en la cuenta nueva.
- **R3. Tipo propuesto** (siempre editable):
  - "corriente" → corriente;
  - "ahorro(s)" → ahorro;
  - "tarjeta de crédito" → tarjeta, y la UI exige **límite y día de corte/pago** antes de crearla;
  - "cuenta" sin más → ahorro.
  - El banco solo se propone si el correo lo dice (se mapea el nombre a `institutions`).
- **R4. Recibida con Ordenante = el usuario desde una cuenta desconocida:** se registra como **ingreso** (el dinero sí llegó) con la sugerencia "¿Vino de una cuenta tuya? Agrégala". Si la agrega, el ingreso se convierte en transferencia (como §5.3).
- **R5. Ningún saldo cambia por una señal 2 o 3 sin confirmación del usuario,** salvo la salida en la cuenta origen, que es real.
- **R6. Si no se confirma,** la transferencia se queda "por confirmar" (no pasa sola a terceros). La UI muestra los pendientes.

#### Escenarios de aceptación

```
Escenario: destino propio reconocido por dígitos (ya funciona)
  Dado que tengo "Qik" ahorro DOP terminada en 2172
  Cuando llega "Transferencia exitosa" de LAFISE por DOP 1,500.00 a la cuenta …2172
  Entonces se registra Lafise → Qik, propia, sin impuesto

Escenario: destino con mi nombre y cuenta desconocida
  Dado que mi perfil se llama "Cliente Demo Prueba"
  Y no tengo ninguna cuenta terminada en 4455
  Cuando llega "a la cuenta 9900114455 de Cliente Demo"
  Entonces queda "por confirmar", sin impuesto y sin acreditar ninguna cuenta destino
  Y la revisión propone crear una cuenta terminada en 4455, DOP, tipo ahorro

Escenario: solo coincide el apellido
  Cuando llega "a la cuenta … de Pedro Demo"
  Entonces es una transferencia a terceros con impuesto DGII

Escenario: apodo nuevo con el comienzo de mi nombre (primera vez)
  Dado que mi perfil se llama "Cliente Demo Prueba"
  Y no tengo ninguna cuenta terminada en 4455 ni el apodo "clien banco-x"
  Cuando llega "a la cuenta 9900114455 de clien banco-x"
  Entonces queda "por confirmar", sin impuesto, y la revisión pregunta "¿Es tu cuenta?"

Escenario: apodo aprendido
  Dado que confirmé que "clien qik" es mi cuenta Qik
  Cuando llega "a la cuenta …2172 de clien qik"
  Entonces se registra directo como transferencia propia

Escenario: un nombre parecido de otra persona
  Cuando llega "a la cuenta … de Clienta Ruiz" (empieza parecido, no es un apodo mío)
  Entonces queda "por confirmar", nunca se registra sola como propia
  Y si respondo "no es mía", se registra a terceros con DGII

Escenario: unir en vez de crear
  Dado una transferencia "por confirmar" a …4455
  Cuando elijo "Es mi cuenta Qik"
  Entonces pasa a Lafise → Qik, Qik aprende 4455 y no se crea ninguna cuenta

Escenario: crear desde la revisión
  Cuando elijo "Crear cuenta" y completo nombre y saldo inicial
  Entonces la cuenta se crea con ese saldo inicial y la transferencia queda en ella
  Y account_balance_check() no muestra diferencias

Escenario: tarjeta de crédito como destino
  Cuando el correo dice "a tu tarjeta de crédito … de Cliente Demo"
  Entonces la propuesta es tipo tarjeta y la UI no deja crearla sin límite y día de corte

Escenario: recibida desde una cuenta propia desconocida
  Cuando llega "Has recibido una transferencia", Ordenante "CLIENTE DEMO PRUEBA"
  Entonces se registra como ingreso con la sugerencia "¿Vino de una cuenta tuya?"
```

#### Pruebas

- **Golden (parser):** fixtures anonimizados de enviadas a cuentas propias, con el apodo de beneficiario que usa el dueño, y de recibidas con el dueño como Ordenante. **Faltan muestras** (ver pendientes).
- **Coincidencia de nombres (Vitest, propiedades):** tildes, mayúsculas, orden, nombre y un apellido (sí), solo apellido (no), iniciales (no), nombre de un familiar (no).
- **SQL:**
  - "por confirmar" no acredita ninguna cuenta y no cobra impuesto;
  - unir y crear dejan una sola transferencia;
  - la tarjeta no se crea incompleta;
  - aislamiento entre usuarios;
  - `account_balance_check()` en 0.
- **E2E (sesión de UI):** la revisión con "Es mi cuenta" y "Crear cuenta" prellenado.

#### Pendientes antes de implementar

1. **Muestras:** 2 o 3 transferencias a cuentas propias de cada banco, y alguna recibida donde el ordenante sea el dueño.
2. ~~**Pregunta al dueño:**~~ respondida: los beneficiarios propios se guardan con apodos ("clien banco-x") → alias confirmado (R1.2) desde el inicio.
3. **El estado "por confirmar" en la BD:** cómo representar la salida sin destino ni impuesto, sin confundirla con "a terceros". Se diseña con la migración y su prueba.

### 5.7 Correos reenviados a mano (`core/forward/unwrap.ts`) ✅

La app de Gmail del celular no permite configurar el reenvío automático, pero sí reenviar **un** correo. Ese reenvío llega desde la dirección del usuario, con las cabeceras del banco escritas dentro del cuerpo ("---------- Forwarded message ---------" / "Mensaje reenviado", `From`/`De`, `Date`/`Fecha`, `Subject`/`Asunto`).

- **Solo si el remitente no es un banco** se busca ese bloque (el último, si hay varios). Del bloque salen el remitente, el asunto y la fecha originales (en hora de RD); la fecha del bloque reemplaza la del reenvío.
- **El adaptador del banco lee solo el original:** en Gmail (web y app) se quita el `div.gmail_attr` con las cabeceras; si no hay esa estructura, se usa el texto plano que sigue al bloque. Así un "Fecha:" del reenvío no se confunde con la fecha del banco.
- **Reenvío sin cabeceras (app de Gmail del celular, verificado con un correo real en staging):** solo trae "Fwd:" en el asunto y el cuerpo original en `div.gmail_quote`; ni el remitente ni la fecha del banco (`References` apunta al proveedor de correo del banco, p. ej. Amazon SES). El banco se reconoce por el cuerpo: el adaptador cuyo dominio aparece en un enlace o cuyo nombre aparece como palabra ("LAFISE", "Qik") **y** que reconoce una de sus plantillas. Si hay dos candidatos o ninguno, queda desconocido. La fecha es la del reenvío (se corrige en la revisión). Rastro: `forwardedFrom` con la regla `forward:body`.
- **Nunca se registra solo:** cualquiera puede escribir ese bloque (no hay firma del banco que comprobar). Si se entiende, va a **revisión** con los campos rellenados: `reason_code = forwarded_email`. Lo demás (ignorado, plantilla desconocida) queda igual que el original. El rastro empieza con `forwardedFrom` (el remitente del bloque).
- **Prueba:** cada muestra anonimizada, reenviada como lo hace Gmail en inglés y en español, debe dar el mismo evento que el original (`forward/unwrap.test.ts`).
- **Riesgo conocido:** si el mismo correo llegó también por el filtro automático, el reenvío aparece como un pendiente más; el usuario lo descarta. Detectar ese duplicado queda pendiente.

### 5.8 Origen de cada movimiento (`transactions.origin`, `20261201200000_transaction_origin.sql`) ✅

Quién **creó** el movimiento. Lo fija la base de datos una sola vez; editarlo después no lo cambia, y un `UPDATE` que intente cambiarlo lo conserva (`trg_transactions_keep_origin`): nadie puede hacer pasar algo escrito a mano por un correo del banco.

| `origin` | Quién | Cómo lo sabe la BD |
|---|---|---|
| `manual` | La persona lo escribió en la app | Por defecto en `save_transaction` |
| `email_auto` | El lector lo registró solo desde un correo | `ingest_bank_transaction` marca `ybank.origin` durante la llamada |
| `email_reviewed` | Vino de un correo y la persona lo confirmó en el buzón | `confirm_inbound_email` marca `ybank.origin` |
| `adjustment` | Ajuste de saldo | `set_account_balance` |

- La marca `ybank.origin` es local a la transacción de la base de datos y solo la ponen esas funciones; una petición de la app no puede ponerla.
- Un movimiento escrito a mano con el que luego se empareja un correo sigue siendo `manual` (el correo queda enlazado).
- Filas anteriores: ajustes por `is_balance_adjustment`; de correo, `email_reviewed` si el correo se resolvió más de 10 minutos después de llegar, si no `email_auto` (no se guardaba quién lo resolvió; en producción no había ninguna). El relleno corrió con el disparador de saldos apagado: no tocó saldos, clasificaciones ni `updated_at` (verificado con una foto antes/después).
- La UI puede mostrarlo en el detalle del movimiento (pendiente de la sesión de pantallas).

### 5.9 Transferencias cuyo correo no dice el destino (ACH; `20261201240000_ingest_transfer_destination_unknown.sql`) ✅

Caso real (2026-12-01): una transferencia de Scotiabank a la cuenta LAFISE del dueño. Scotiabank llama "Transferencias a terceros" a **toda** transferencia a otro banco (ACH), incluidas las cuentas propias, y su correo solo trae el monto y la cuenta de origen. Se registraba como **tercero con impuesto DGII**, y el aviso de LAFISE (horas o días después) habría sumado **un ingreso más**: el mismo dinero dos veces y un impuesto que no corresponde.

**Escenarios** (pruebas: `supabase/tests/ingest_transfer_destination_unknown.test.sql`):

- **E1. Sale sin destino.** *Dado* una cuenta Scotiabank y otra LAFISE, *cuando* llega un correo de transferencia enviada que no dice destino (ni dígitos ni beneficiario), *entonces* queda en el buzón "¿A dónde fue?" (`transfer_destination_unknown`), sin registrar nada, sin impuesto y sin tocar saldos.
- **E2. Llega la recibida mientras la salida espera.** *Dado* E1, *cuando* llega a otra cuenta del usuario un aviso de dinero recibido por el mismo monto y moneda dentro de 7 días, *entonces* no se crea un ingreso: queda en revisión "Parece que es tu transferencia del DD/MM desde Scotia" (`own_transfer_to_confirm`). *Cuando* el usuario la confirma (`confirm_own_transfer`), *entonces* hay **un** movimiento entre sus cuentas, sin impuesto, y los dos correos quedan enlazados a él. No se puede confirmar dos veces.
- **E3. La salida ya estaba registrada como tercero** (el caso real, de antes de este cambio). *Cuando* llega la recibida, *entonces* revisión sugerida, sin ingreso nuevo. *Cuando* el usuario confirma, *entonces* ese mismo movimiento pasa a ser entre sus cuentas, **desaparece la comisión DGII** y la cuenta de origen la recupera.
- **E4. El usuario la corrigió a mano antes.** *Cuando* edita la transferencia a terceros como traspaso a LAFISE, *entonces* no lleva impuesto. *Cuando* el aviso de LAFISE llega el mismo día o el siguiente, *entonces* se **empareja** con ella (`paired_with_existing_movement`): ningún movimiento nuevo. *Cuando* llega de 2 a 7 días después (un ACH puede cruzar un fin de semana), *entonces* **pregunta** (W1, abajo); al confirmar, tampoco hay movimiento nuevo.
- **E5. Era un tercero de verdad.** *Cuando* el usuario responde en el buzón que fue a un tercero, *entonces* se registra como tercero con impuesto.
- **Sugerencia del destino habitual** (`20261201320000_suggest_transfer_destination.sql`, pruebas: `suggest_transfer_destination.test.sql`). Algunos bancos no avisan lo recibido (el ACH a LAFISE del caso real nunca llegó), y el correo de salida no dice nada que se pueda aprender; las respuestas del usuario sí. `transfer_destination_unknown` trae `suggestedAccountId` / `suggestedAccountName`: la cuenta propia a la que más transfirió desde esa cuenta en 180 días, en **otro banco** (un "a terceros" siempre va a otro banco: los pagos a la tarjeta del mismo banco no cuentan), activa y en la misma moneda; empate → la más reciente.
  - **S1** Sin historial, la pregunta llega sin sugerencia. **S2/S3** Con historial, sugiere la habitual (no la tarjeta del mismo banco ni la de hace más de 180 días). **S4** Una cuenta archivada nunca se sugiere. **S5** Una sugerencia nunca registra: sigue en revisión hasta que el usuario confirme.
- **E6. Otra cosa.** Un aviso recibido por otro monto, o más de 7 días después, es un ingreso normal.

**Ventana del emparejamiento** (`20261203200000_ingest_pairing_window.sql`, pruebas: `ingest_pairing_window.test.sql`). Caso real (2026-12-03, staging): LAFISE → Qik el día D, sin aviso de llegada. El día D+2 el dueño mandó el mismo monto de Popular a Qik; Popular no envió correo, y el aviso de Qik (remitente: el dueño) se emparejó con el traspaso de LAFISE del día D porque la regla miraba 7 días atrás. El segundo traspaso nunca llegó a Qik en YBank, sin avisar.

- **W1. Llega de 2 a 7 días después de un traspaso ya anotado hacia esa cuenta.** *Entonces* no se empareja solo: queda en revisión `own_transfer_to_confirm` con `reason_params.linked = true` y `transactionId` de ese traspaso. Nada se registra ni cambia de saldo mientras espera.
- **W2/W3. El mismo día o el siguiente.** *Entonces* se empareja solo, como antes.
- **W4. Más de 7 días.** Un ingreso normal.
- **W5. "No, es otro ingreso".** Se registra como ingreso propio; el traspaso anterior no se toca.
- **W6. "Sí, es mi transferencia".** `confirm_own_transfer` une el correo a ese traspaso, **sin mover dinero**. No se puede confirmar dos veces.
- **W7. El traspaso cambió** (monto, cuentas, o ya tiene su aviso de llegada) antes de responder: se rechaza ("Esa transferencia cambió…") y el correo sigue esperando.

Notas:
- Un correo de salida que **sí** dice el destino (dígitos o nombre del beneficiario) sigue las reglas de §5.3 y §5.6.
- `resolve_inbound_email` aprende los dígitos de un aviso recibido en la cuenta **donde llegó el dinero** (el destino de una transferencia), no en la de origen.
- La UI necesita el botón "Sí, es mi transferencia" para `own_transfer_to_confirm` (`rpc('confirm_own_transfer', { p_email_id })`); `reason_params`: `transactionId` u `outgoingEmailId`, `sourceAccountId`, `sourceAccountName`, `destinationAccountId`, `date` y, en W1, `linked: true` (el traspaso ya llega a esta cuenta: la tarjeta lo dice y confirmar no mueve saldos).

### 5.10 El Buzón pregunta antes de anotar lo que ya existe (`20261216200000_inbox_already_recorded.sql`) ✅

Confirmar un correo creaba siempre un movimiento. Si la persona ya lo había anotado a mano, o el aviso del otro banco ya había anotado la llegada, el mismo dinero quedaba dos veces. Aprobado por el dueño el 2026-12-15.

**Parecido** = misma cuenta, misma dirección y moneda, **mismo monto** y fecha a 3 días o menos (hasta 7 entre la salida y la llegada de un traspaso), sin un aviso propio del mismo lado. Lo decide `inbox_matches(email, cuenta?)`. La base de datos solo ofrece; **nunca une sola**: la persona responde.

| # | Dado | Cuando | Entonces |
|---|---|---|---|
| B1 | un movimiento anotado a mano y un aviso parecido | abre el aviso | ve su tarjeta con el recibo y «Ya tienes este movimiento. ¿Es el mismo?» |
| B2 | B1 | «Sí» (`link_inbound_email`) | el aviso queda unido, hay un movimiento y ningún saldo cambia |
| B3 | B2 | «Deshacer» (`unlink_inbound_email`) | el aviso vuelve como estaba, con su texto |
| B4 | B1 | «No, es otro» | se anota aparte |
| B5 | varios parecidos | abre el aviso | ninguno viene marcado |
| B6 | la llegada ya anotada sola como ingreso | confirma que es la misma | el ingreso pasa a ser el traspaso y el origen baja una vez |
| B7 | salida y llegada esperando | abre el Buzón | una sola pregunta; «Sí» crea un traspaso y cierra las dos; se deshace |
| B8 | B7 | responde la salida por otro camino | la llegada se reconsidera (`inbox_reconsider`): se une, vuelve a preguntar o se anota |
| B9 | lo anota a mano con el aviso esperando | confirma el aviso | se busca otra vez (`p_check_existing`) y falla con `ybank.already_recorded` |
| B10 | el movimiento cambió o se borró | «Sí» | `ybank.link_changed`: no se une nada |
| B11 | otro monto, otra cuenta o fecha lejana | abre el aviso | no pregunta |
| B12 | dos traspasos iguales, uno ya con su aviso | llega el aviso del otro | solo se ofrece el que no tiene |

- **Deshacer** usa `inbound_emails.link_undo`: por qué esperaba el correo, su texto y, si se cambió o creó el movimiento, cómo estaba. Si alguien lo tocó después, no se deshace nada. Se borra con la siguiente respuesta o, como mucho, una hora después (`ingestion_tick`).
- **Contrato:** `p_check_existing` es `false` por defecto en `confirm_inbound_email` y `confirm_own_transfer`; un cliente viejo sigue igual.
- **Con su propio aviso ya**, un movimiento no se ofrece, salvo que los dos avisos sean idénticos y sin número ni hora (§5.11).
- **Los avisos que se anotan solos** siguen la misma búsqueda desde §5.12. Fuera queda el monto que no coincide por una comisión.

### 5.11 Un aviso idéntico, sin número, se pregunta (`20261216300000_ingest_identical_notice.sql`) ✅

> Desde `20261216400000` basta con que no traiga **número**: dos avisos idénticos con la misma hora también se preguntan (J11).

Caso real 2026-12-16: Banco Popular mandó dos veces el mismo correo de depósito en sucursal, con hora y media de diferencia. No trae número ni hora, así que la regla de avisos repetidos (§5.3) no tenía qué comparar y el dinero se contó dos veces. Dos depósitos iguales el mismo día en la misma sucursal darían esos mismos correos, por eso tampoco se une solo. Aprobado por el dueño el 2026-12-16.

**Idéntico** = todos los campos leídos iguales (banco, tipo, cuenta, monto, moneda, fecha, sucursal o comercio) y **sin número ni hora** (`ingest_is_identical_notice`). Se mira justo antes de **crear** un movimiento.

| # | Dado un aviso ya registrado, sin número ni hora | Cuando | Entonces |
|---|---|---|---|
| I1 | unido a un movimiento a mano | llega otro idéntico | espera en el Buzón (`identical_notice`) y ofrece ese movimiento; nada se crea |
| I2 | I1 | «Sí, es el mismo» / «Deshacer» | se une sin mover saldos / vuelve a esperar |
| I3 | I1 | «No, es otro» | se anota aparte |
| I4 | I3 | llega un tercero idéntico | ofrece los dos |
| I5 | anotado solo, como ingreso | llega otro idéntico | espera y lo ofrece |
| I6 | con dos movimientos iguales a mano | llega el segundo aviso | se une solo al que no tiene aviso, como antes |
| I7 | cualquiera | cambia día, monto, sucursal, o trae número u hora | se anota, como antes |
| I8 | cuyo movimiento se borró | llega otro idéntico | no vuelve a crearse solo: espera |
| I9 | de una compra | llega otra idéntica | espera y ofrece la primera |
| I10 | de otra persona | llega el suyo | se anota |

### 5.12 Preguntar antes de anotar solo (`20261216400000_ingest_ask_before_recording.sql`) ✅

Un aviso que la app entiende se anota sin pasar por el Buzón. Si la persona ya lo había escrito a mano, o la app lo había anotado por estar programado, quedaba dos veces. Y un pago de tarjeta avisado por los dos bancos lo anotaba cada uno. Aprobado por el dueño el 2026-12-16.

La búsqueda es una sola (`ingest_lookalikes`): lo que hace esperar al aviso es lo mismo que ofrece el Buzón (`inbox_matches`).

| # | Dado | Cuando llega el aviso | Entonces |
|---|---|---|---|
| J1 | una compra, cargo, factura, retiro, ingreso, reverso o envío a otra persona, a mano | del mismo monto y cuenta, a ≤ 3 días | espera en el Buzón (`alike_movement`) y ofrece ese movimiento; «Sí» lo une sin mover saldos |
| J2 | J1 | «No, es otro» | se anota aparte |
| J3 | todos los parecidos ya tienen su aviso | otro igual, a otra hora | se anota solo |
| J4 | nada parecido (otro monto, cuenta, dirección o fecha) | cualquiera | se anota solo, como antes |
| J5 | un traspaso entre cuentas propias del mismo monto | una compra, o un pago a otra cuenta | se anota solo: no es ese traspaso |
| J6 | un traspaso entre cuentas propias a mano | el suyo | se une solo, como antes |
| J7 | un pago de tarjeta a mano | de cualquiera de los dos bancos | se une solo |
| J8 | un pago de tarjeta avisado por un banco | del otro, a ≤ 3 días | se une solo, en cualquier orden |
| J9 | dos pagos reales iguales | los cuatro avisos | dos movimientos, cada aviso en el suyo |
| J10 | un pago de tarjeta | otro monto, o más de 3 días | es otro pago |
| J11 | un aviso sin número | otro idéntico, con la misma hora | se pregunta; con otra hora se anota |
| J12 | un gasto programado que la app ya anotó | el suyo | se pregunta |

- **Fuera de esto:** escribir a mano algo que el aviso ya anotó (lo debe avisar el formulario), confirmar una fecha programada cuyo aviso llegó antes, y montos que no coinciden por una comisión: no hay ningún caso real, y aceptar una diferencia inventada podría mezclar movimientos distintos.

## 6. IA: solo como asistente, nunca como fuente de verdad

- Opcional, en la capa gratuita de Gemini.
- Solo para correos `unknown_template`: **propone** campos que van a la cola de revisión con la etiqueta "sugerido por IA".
- Nunca registra transacciones sola y nunca reemplaza a un adaptador. Si una plantilla se repite, se escribe su adaptador.

## 7. Migración desde v4.8

- El v4.8 **menciona** 10 bancos más PayPal y casos borde (reversos, pagos de TC). ❓ **No se ha ejecutado contra correos reales**, así que no se sabe qué tan bien resuelve cada uno. Primer paso: correr el v4.8 sobre las muestras reales y medir aciertos por banco; eso dice qué conocimiento rescatar y qué reglas están mal. No es código para portar tal cual.
- Por cada banco: tomar sus reglas del v4.8, convertirlas en un adaptador por plantilla y escribir fixtures que cubran los casos que el v4.8 ya resolvía.
- Orden sugerido: primero los bancos con más volumen en tus datos.
- **Necesario para empezar:** muestras reales de cada banco (2–5 por tipo de correo). La importación histórica de Gmail (o exportar `.eml` a mano) es la fuente.

## 8. Ubicación en el código

Ahora (repo único): `src/features/ingestion/core/` con la regla de no importar nada de Next/Node/Deno (la verifica un test o una regla de lint).
Con el monorepo (cuando llegue la app móvil): pasa a `packages/ingestion-core`.

```
ingestion/core/
  mime/            decode.ts
  document/        normalize.ts (HTML → estructura)
  values/          money.ts, dates.ts            (+ tests de propiedades)
  banks/
    registry.ts    lista de adaptadores
    banreservas/   identify.ts, templates/*.ts, vocabulary.ts
    popular/ …
  schema.ts        BankEvent (Zod)
  parse.ts         orquesta las etapas
fixtures/          *.eml anonimizados + *.expected.json
```
