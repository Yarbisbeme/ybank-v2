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
| Bucket `inbound-emails` | service role | `.eml` crudo, privado, sin políticas. |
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
- **Secretos por entorno** (nunca en el repo): `INGEST_WEBHOOK_SECRET` (función `receive-email` + Worker) e `INGEST_CRON_SECRET` (función `process-emails` + Vault).
- **Un solo dominio, un solo destino:** la regla *catch-all* de `ybankapp.com` apunta a un único Worker. Mientras la ingesta se prueba, apunta a **staging**; al pasar a producción, producción toma el dominio y staging pasa a un subdominio.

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
| APAP | consumo con tarjeta, intereses de certificado, retiro de cajero, transferencia entrante | Intereses → `informative` (revisión: el neto cae en una cuenta que el correo no dice). |
| BHD | pago de servicio recurrente, transferencia recibida | Montos sin moneda = pesos. |
| LAFISE | consumo con tarjeta, pago a la tarjeta, transferencia entrante, transferencia enviada | Pago y transferencia enviada sin fecha en el cuerpo: se usa la cabecera en hora de RD. La transferencia enviada no dice la cuenta de origen → la única cuenta del usuario en LAFISE (§5.5). El aviso de horarios LBTR que acompaña cada Pago al Instante → `ignored` (`schedule_notice`). |
| Qik | consumo, reverso, tarjeta declinada | Fechas MM-DD-YYYY. Declinada → `ignored` (`declined`). |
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
- **Concurrencia:** los correos de un usuario se procesan de a uno (`pg_advisory_xact_lock`).
- **Cómo se marca:** el correo emparejado queda `recorded` con `reason = 'paired_with_existing_movement'` y el `transaction_id` del movimiento existente.
- **Fuera de alcance:** transferencias propias **entre monedas**. Hoy el destino no se reconoce si la moneda difiere, así que se registran como enviada a terceros.

### 5.4 Dígitos de tarjeta de débito (I4c, `20261130140000_account_digit_aliases.sql`) ✅

Un consumo con **tarjeta de débito** trae los 4 dígitos de la **tarjeta**, no los de la cuenta (APAP: "Tarjeta de Débito terminada en …"). Por eso una cuenta puede conocerse por más de un juego de dígitos (`account_digit_aliases`), y `ingest_find_account` usa ambos.

- **Se aprende al confirmar en la revisión:** si el usuario registra el correo en una cuenta de la **misma moneda**, se guardan esos dígitos para esa cuenta. Se **reprocesan solos** sus otros correos pendientes con esos dígitos en esa moneda.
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
