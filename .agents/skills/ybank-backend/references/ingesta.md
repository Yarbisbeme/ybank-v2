# Motor de ingesta de correos bancarios

Fuente: `docs/arquitectura/06-MOTOR-DE-INGESTA.md` (§3 pipeline, §4 parser, §5 calidad, §5.1–5.9 reglas).

## Recorrido

```
Banco ─correo─► Gmail del usuario ─filtro/reenvío─► <alias>@ybankapp.com
  ─► Cloudflare Email Routing ─► Email Worker (firma HMAC, no parsea)
  ─► Edge Function receive-email ─► ingestion_receive(): fila en inbound_emails + .eml en Storage + mensaje en pgmq
  ─► pg_cron cada minuto: ingestion_tick() ─► Edge Function process-emails
  ─► ingestion-core (TS puro): decode → normalize → identify banco/plantilla → extract → validate → confianza
  ─► ingest_bank_transaction(): guarda el resultado; si es 'parsed' → ingest_record_event() → save_transaction() como el dueño
  ─► recorded | needs_review (motivo) | ignored | unknown_template
```

- **Nunca perdido, nunca adivinado:** lo que no se puede registrar sin ambigüedad queda en `needs_review` con `reason_code` y su evento (la UI rellena el formulario con él).
- `ingestion-core` (`src/features/ingestion/core`) corre igual en Deno (Edge Function), Node (scripts, tests) y navegador. Imports relativos con extensión `.ts`. Tras cambiarlo: subir `PARSER_VERSION`; al fusionar, la CI (`deploy-functions.yml`) redespliega `process-emails`: comprueba que quedó en verde.

## Reglas de registro (resumen)

- Cuenta por **últimos 4 dígitos** (`ingest_find_account`, incluye `account_digit_aliases`); si el correo no los dice, la **única** cuenta del usuario en ese banco y moneda (`bank_code`).
- **Transferencias entre cuentas propias** (§5.3): una sola vez aunque lleguen los dos correos, en cualquier orden, o la haya anotado a mano. Empareja por destino, monto que llegó y fecha (±7 días, por el ACH).
- **Aprender** (§5.4, §5.6): al confirmar, se recuerdan dígitos y apodos **para correos futuros**; los pendientes se confirman uno por uno.
- **Apodo propio** (§5.6): un beneficiario que empieza como el nombre de pila del usuario → `own_account_to_confirm`, con sugerencia.
- **Sin destino** (§5.9): una salida cuyo correo no dice a dónde fue (Scotiabank "a terceros", ACH) → `transfer_destination_unknown`; la entrada del mismo monto en otra cuenta propia → `own_transfer_to_confirm` y `confirm_own_transfer()`.
- **Reenviado a mano** (§5.7): siempre a revisión (`forwarded_email`); con cabeceras ("Forwarded message") o sin ellas (app de Gmail: el banco se reconoce por el cuerpo, un solo candidato).
- **Impuesto DGII**: solo a terceros; entre cuentas propias, nada. Lo decide `classify_transfer` + `transfer_tax_rule`, nunca el parser.
- **Origen** (§5.8): `email_auto` lo registró solo; `email_reviewed` lo confirmó el usuario.

## Agregar un banco o una plantilla

1. **Muestras reales** (`.eml` originales, mejor "Descargar mensaje" en Gmail web) en `ybank-muestras/<Banco>/`, **fuera del repo**. Pedir el **nombre completo** de cada titular (los bancos lo escriben distinto: apellidos primero, truncado).
2. **Anonimizar:** `node --experimental-strip-types scripts/ingestion/anonymize-emails.ts <in> <out> --name "…" --name "…"` sobre una copia de solo esas muestras, en una carpeta temporal.
3. **Revisar** cada `NN.review.txt` a mano y comparar números con los originales (ningún número de 4+ cifras del original debe quedar, salvo fechas). Buscar nombres, correos personales, beneficiarios en "Destino"/"Ordenante", iniciales sueltas en saludos. Si algo se escapa: **arreglar el anonimizador con su prueba**, no editar el archivo a mano.
4. Copiar a `src/features/ingestion/core/banks/__fixtures__/<banco>/NN.eml`.
5. **Catálogo** `banks/catalog.ts`: el banco con su nombre, dominios y subdominios vistos (el filtro de Gmail y la pantalla salen de ahí). **Adaptador** `banks/<banco>.ts` con `defineBank(bankId, domainsOf(bankId), templates)` y el kit (`label`, `below`, `column`, `grab`, `money`, `date`, `time`, `last4`, `sentInRd`, `event`, `ignored`). Cada plantilla declara su formato de fecha; nunca adivina día/mes. Registrar en `banks/index.ts`.
6. **Golden:** añadir el resultado a `expected.json` solo después de comprobar campo por campo contra la copia revisada (monto, moneda, fecha, hora, dígitos, comercio, impuesto, referencia).
7. `bank_code` del banco en `institutions` (migración + `seed.sql`) si hace falta elegir cuenta por banco o reconocer apodos.
8. Doc 06 §5.2 (tabla de bancos), `PARSER_VERSION`, PR; tras fusionar: comprobar que la CI desplegó `process-emails` en staging y probar con un correo real.

## Diagnóstico de un caso real

1. Estado en staging (solo lectura): `inbound_emails` (status, template, reason_code, si el evento tiene amount/accountLast4/counterpartyLast4) y el movimiento enlazado (`transfer_kind`, `origin`, items).
2. Si hace falta ver el correo: descargar el `.eml` de Storage a una carpeta temporal (ver infraestructura) y mirarlo **enmascarado** (dígitos → 9, nombres → NAME).
3. Reproducir localmente con el núcleo (`parseEmail`) y escribir el escenario como prueba antes de cambiar reglas.
4. Tras el arreglo: reencolar en staging **solo** lo seguro (`requeue_inbound_emails(ARRAY['unknown_template'])`; nunca reencolar pendientes de revisión, se registrarían solos) y comprobar el resultado.
