# Catálogo de la base de datos

Estado a 2026-12-15 (última migración revisada: `20261215100000`; más `20261216100000` `20261216200000`, `20261216300000`, `20261216400000` y `20261228100000`). **Verifica antes de confiar**: la definición viva manda
(`select pg_get_functiondef('public.<fn>(<args>)'::regprocedure)`). Esquema: `supabase/migrations/`.
`*` = `SECURITY DEFINER`.

## Tablas (todas con RLS)

| Tabla | Qué guarda |
|---|---|
| `profiles` | perfil (nombre, idioma, moneda principal, tema, `monthly_savings_goal`). `card_unlocks` (acabados ganados → fecha) solo lo escribe `refresh_card_unlocks()`: el trigger `guard_card_unlocks` lo rechaza desde la API (`ybank.card_unlocks_readonly`). Nunca `select('*')`: `PROFILE_COLUMNS` |
| `institutions` | bancos de referencia; `bank_code` = `bankId` del adaptador; márgenes de tasa (`exchange_rate_adjustment` venta, `exchange_rate_buy_adjustment` compra) |
| `accounts` | cuentas y tarjetas; `current_balance` lo mueve el trigger; `last_4_digits`; `linked_card_id` (tarjeta bimoneda); `include_in_net_worth` |
| `transactions` | movimientos. `amount` incluye el impuesto en transferencias; `target_amount` = lo que llega (otra moneda o sin impuesto); `exchange_rate`; `transfer_kind`; `is_balance_adjustment`; `origin` (manual, email_auto, email_reviewed, adjustment, statement, scheduled, import); `client_id` (idempotencia de `save_transaction`); `covered_side` (lado de una transferencia que no mueve su cuenta) |
| `statement_imports` | estados de cuenta aplicados (RLS solo lectura; se escribe por `statement_apply`); `current_balance` + `current_balance_date` = el saldo de hoy que la persona confirmó |
| `suggestions`, `suggestion_messages` | Ideas y mejoras: fichas y sus notas. RLS de solo lectura (las propias, o todas si es admin); se escriben por funciones. Las columnas `ai_*` existen, pero nada las llena |
| `app_admins` | quién es admin de la app. Nadie la lee ni la escribe por la API; se llena con SQL en cada entorno, con autorización del dueño. Va aparte de `profiles` porque cada persona puede editar su perfil |
| `merchant_rules` | lo que la persona enseñó: texto del banco → nombre, categoría, tags (ingesta viva) |
| `merchant_catalog` | catálogo de comercios de RD (dato de referencia) |
| `transaction_items` | desglose; en transferencias son automáticos ("Monto Transferido", "Comisión DGII") |
| `transaction_tags`, `tags`, `categories` (`key` en las del sistema) | clasificación |
| `card_statements` | cortes de tarjeta y pago mínimo anotado |
| `tax_rules`, `tax_rule_exemptions` | impuesto DGII por fecha y tipo (doc 03) |
| `inbound_emails` | bandeja de ingesta: `status`, `event` (jsonb), `reason_code` + `reason_params`, `transaction_id`, `parser_version`, `confirmation_url`. A los 90 días de resolverse se borra lo que vino del correo (`purged_at`; ver `purge_resolved_inbound_emails`) |
| `ingestion_addresses` | alias de correo por usuario |
| `account_digit_aliases` | otros 4 dígitos de una cuenta = sus **tarjetas de débito** (`network`, `expiry_date` MM/YY; nunca número completo ni CVV), aprendidos, manuales o de un estado |
| `beneficiary_aliases` | apodos de beneficiario confirmados → cuenta propia (§5.6) |
| `market_rates`, `market_rate_requests` | tasa USD/DOP por día y peticiones pg_net pendientes |
| `scheduled_transactions`, `scheduled_occurrences` | movimientos programados: la regla y cada fecha que llegó (`pending`, `recorded`, `skipped`, con `reason_code` + `reason_params`). RLS solo lectura; se escriben por funciones |

## Funciones por dominio

**Movimientos y saldos**
- `save_transaction(jsonb)`: crear o editar (con `id`); clasifica la transferencia, impuesto, items, tags, desglose; deriva el lado que falta entre monedas con `bank_rate`. Lee `ybank.origin`.
- `delete_transaction(id)`, `set_account_balance(account, target)` (ajuste), `set_account_available`, `account_balance_at`, `account_balance_check()` (auditoría: diferencias contra el historial).
- Cuentas: `save_account(jsonb)` crea o edita en una sola llamada (campos enviados, lado en dólares, saldos solo si se envió un monto) → `{id, adjusted}`; `archive_account(id)` / `reactivate_account(id)` (con su lado en dólares), `delete_account*(id)` (solo sin movimientos; si no, `ybank.account_has_movements`). **No hay DELETE directo sobre `accounts`** (revocado): borrar una cuenta borraba sus movimientos en cascada y movía los saldos de las otras.
- `list_transactions` (lectura con filtros, partidas por categoría, tipos de libro), `import_accounts(rows, dry_run)` (varias cuentas en una transacción; la vista previa usa la misma función), `import_workbook(accounts, movements, dry_run)` (hojas Cuentas y Movimientos de la plantilla en una transacción: cuentas por `import_accounts`, movimientos por `save_transaction`; lo fechado hasta `account_balance_anchor` es historial y mueve el saldo inicial con `import_shift_opening*`, lo posterior mueve el saldo, lo igual se omite; `docs/propuestas/importar-movimientos.md`), `account_family`, `account_balance_anchor`.
- Trigger `handle_transaction_before_changes` (saldos + `transfer_kind`, respeta `covered_side`), `handle_transaction_after_insert` (items), `enforce_transaction_account_ownership`, `set_updated_at`, `keep_transaction_origin`.
- `classify_transfer`, `transfer_tax_rule(date, kind)`, `rebuild_transfer_items`.

**Tarjetas de crédito (doc 09)**: `create_credit_card(jsonb)`, `link_credit_cards`, `validate_card_link`, `set_card_balances`, `credit_card_summary(card, usd_rate?)`, `credit_card_cycle`, `card_payments_since`, `record_card_statement`, `day_in_month`, `credit_health()` (salud de crédito de Inicio; sin tasa → totales NULL y `rate_missing`).

- `credit_card_cycle`: una tarjeta agregada después de su último corte, sin balance del banco, devuelve `statement_source = 'unknown'` y el balance y lo pendiente en NULL (puede ser un solo lado de una bimoneda). Las devoluciones y el cashback cuentan como pagado. Lo pendiente nunca pasa de lo que se debe hoy: si no debe nada, es 0.

**Tarjetas de débito**: `save_account_card`, `remove_account_card`, `keep_replaced_account_digits` (una tarjeta = una fila de `account_digit_aliases`; no mueven saldos).

**Estados de cuenta** (`docs/propuestas/importar-estados-de-cuenta.md`, `estados-transferencias-propias.md`): `statement_preview(jsonb)` (solo lectura: emparejar 1 a 1, impuesto DGII, cuadre), `statement_apply(jsonb, jsonb)` (atómico vía `save_transaction` con `client_id` determinista; con `decisions.inboundEmailId` resuelve el aviso de la bandeja en la misma transacción), `statement_resolve_account`, `statement_line_client_id`, `statement_line_transfer_info`, `statement_opening_balance`, `statement_new_account_proposal`, `statement_create_account_from`, `statement_words`, `amount_before_transfer_tax`. El PDF llegado por correo lo entrega la Edge Function `statement-attachment` y lo lee el navegador (su contraseña nunca llega al servidor).

- **Qué cuenta:** si el estado trae sus 4 dígitos, nunca cae en una cuenta con otros dígitos. `archivedMatch` avisa que coincide con una archivada, para reactivarla y no duplicarla. `rememberDigits` guarda los dígitos como alias de la cuenta elegida.
- **Emparejar:** todas las líneas a la vez, por monto exacto y ±2 días; deciden las palabras en común y luego la fecha. Un empate sin resolver sale en `alternatives`.
- **Transferencias propias:** si el otro lado ya está en YBank, `statement_preview` lo propone (`joinCandidates`, `suggestedJoinId`) y `statement_apply` lo convierte con `joinTransactionId`. **No hagas un segundo mecanismo para unirlas** (#296 se cerró por eso).
- **Dos saldos:** `closingBalance` (cierre del período) valida la historia. `currentBalance` (lo que el banco muestra al generar el PDF) es aparte: solo si la persona lo acepta se guarda como ajuste con fecha de hoy.

**Ideas y mejoras** (`20261213100000_suggestions.sql`): `submit_suggestion` (idempotente por `client_id`, 5 por día de RD), `my_suggestions`, `suggestion_notes`, `post_suggestion_message`, `mark_suggestion_read`, `mark_suggestions_seen`, `withdraw_suggestion` (solo en `new`); solo admin: `set_suggestion_status` (solo avanza; `declined` pide razón y `done` pide destino), `admin_list_suggestions`; `is_app_admin()`. Etapas: `new` → `reviewing` → `planned` → `in_progress` → `done`, más `declined` y `withdrawn`. `p_workshop` dice desde qué asiento se habla (autor o taller): un admin puede ser también autor. Errores `ybank.suggestion_*`.

**Movimientos programados** (`20261215100000_scheduled_transactions.sql`, `docs/propuestas/movimientos-programados.md`): `schedule_next_dates(rule, count)`, `save_schedule*` (idempotente por `client_id`; si hoy toca, registra el de hoy), `pause_schedule*`, `end_schedule*`, `skip_occurrence*`, `unskip_occurrence*`, `confirm_occurrence*`, `undo_occurrence*`, `upcoming_scheduled(from, to)` (planned/pending/recorded/skipped), `scheduled_tick*` (cron 10:05 UTC = 6:05 RD; solo backend), `scheduled_record*` (interna; registra como el dueño con `ybank.origin = scheduled` y `client_id` = id de la fecha). Frecuencias `daily` (por `weekdays`), `weekly`, `semimonthly` (15 y último día), `monthly` (31 → último día). Archivar la cuenta pausa sus reglas. Errores `ybank.schedule_*`, `ybank.occurrence_*`.

**Primeros pasos**: `getting_started_progress()` (5 marcas: accounts, emails, statement, move, style), `set_getting_started_mark`, `accounts_mark_style_customized`.

**Ahorro y logros** (`20261214100000_card_unlocks.sql`): `month_savings(p_month?)` (ingresos menos gastos de un mes contra la meta, en la moneda de la persona; transferencias propias, pagos de tarjeta y ajustes no cuentan; sin tasa reciente → totales NULL), `refresh_card_unlocks()*` (comprueba los logros, guarda los nuevos con fecha, nunca quita uno ganado, y devuelve lo ganado y el progreso). Acabados: `metal`, `holo`, `free_color`.

**Tasas**: `market_rate()`, `bank_rate(institution, 'sell'|'buy')`, `exchange_rate_quote(institution, op)`, `store_market_rate*`, `refresh_market_rate*` (cron). Sin tasa de los últimos 3 días → NULL; una `manual` gana (la usa el E2E: 60).

**Métricas**: `account_month_metrics`, `spending_by_day(from, to)` (con `category_key`), `my_data_version()` (la UI refresca cuando cambia).

**Ingesta viva** (`docs/propuestas/ingesta-viva.md`): `ingest_enrich`, `merchant_key`, `display_name`, `auto_tag`, `learn_merchant_rule`, `transactions_set_match_key`. Orden por campo: lo enseñado (`merchant_rules`) → catálogo RD → plantilla por tipo; solo cambia descripción, categoría y tags, **nunca importes, cuentas ni saldos**.

**Ingesta (doc 06)**: `ingestion_receive*`, `ingestion_read_batch*`, `ingestion_tick*` (cron), `ingest_bank_transaction*` (guarda el resultado y registra), `ingest_record_event` (evento → `save_transaction` como el dueño), `ingest_find_notice` (¿es otro aviso de un movimiento ya registrado o borrado?), `ingest_is_identical_notice` (mismo aviso, sin número, ya registrado: se pregunta) y su auxiliar `ingest_notice_is_bare`, `ingest_lookalikes` (movimientos parecidos a un aviso; la usan `inbox_matches` y la ingesta), `ingest_find_account`, `ingest_find_bank_account`, `ingest_learn_digits*`, `purge_resolved_inbound_emails` (cron diario `inbound-email-retention`: a los 90 días de resolverse un correo borra asunto, remitente, `event`, `trace`, parámetros, deshacer, enlace y texto; deja la clave contra duplicados, estado, banco, plantilla, fechas, movimiento y motivo; solo el cron la corre), `add_account_digits*`, `resolve_inbound_email*`, `confirm_inbound_email`, `dismiss_inbound_email`, `confirm_own_transfer*` (las dos `confirm_*` buscan antes si ya existe con `p_check_existing`), `inbox_matches*` (movimientos parecidos a un pendiente), `link_inbound_email*` / `unlink_inbound_email*` («es el mismo» y su Deshacer, con `inbound_emails.link_undo`), `inbox_reconsider*` / `inbox_reconsider_waiting*` (vuelven a preguntar por la llegada cuya salida se resolvió), `inbox_movement_state`, `inbox_undo_of`, `requeue_inbound_emails*` (operador), `ingestion_report_error*`, `my_ingestion_address*`, `normalize_nickname`, `nickname_is_own`, `nickname_bank_account`, `ingest_reason_code`, `ingest_reason_params`, `usual_own_destination`, `inbound_email_body`, `ingest_missing_account_hint`, `retry_inbound_email(id)` (la persona reencola un pendiente suyo tras reactivar o crear la cuenta), `ingestion_list_stale_raw*` / `ingestion_mark_raw_deleted*` (borran el `.eml` y `body_text` al resolver). Un aviso con la misma referencia, banco, tipo, monto y moneda que otro ya registrado se enlaza a ese movimiento (correos duplicados del banco).

**Varios**: `app_error`, `today_rd()`, `complete_onboarding`, `handle_new_user*`, `handle_auth_user_sync*`, `owns_transaction`, `is_usable_category`.

## Marcas de transacción (GUC locales)

`set_config('<nombre>', valor, true)`: viven hasta el fin de la transacción y se revierten con la subtransacción.
- `ybank.amounts_final = on`: `save_transaction` ya calculó importes; el trigger no los recalcula.
- `ybank.ingest_paired = on`: la ingesta reutilizó un movimiento existente (→ `paired_with_existing_movement`); `deleted`: el aviso repite uno que la persona borró (→ `ignored`, `repeat_of_deleted_movement`).
- `ybank.origin`: `email_auto` / `email_reviewed` / `scheduled` / `statement` / `import` para el `origin` del movimiento; solo la ponen funciones del backend.
- `ybank.import_history = on`: `import_workbook` deja que `import_shift_opening` mueva el saldo inicial de una cuenta propia (historial importado que ya estaba dentro del saldo).
- `request.jwt.claims`: la ingesta actúa como el dueño para `save_transaction` y la limpia al terminar.

## Contrato de errores

```sql
PERFORM public.app_error('ybank.<snake>', 'Texto en español', jsonb_build_object(...), 'check_violation');
```
`MESSAGE` = texto; `DETAIL` = `{"code":"ybank.<snake>","params":{…}}`; SQLSTATE se conserva. En la
ingesta, el código (sin `ybank.`) se guarda en `inbound_emails.reason_code` y los params en
`reason_params`; la UI traduce `inbox.reasons.<code>` (es/en). Cliente: `readDbError` / `dbErrorText`
(`src/shared/supabase/errors.ts`).

`reason_code` de la bandeja: `declined`, `schedule_notice`, `gmail_forwarding_confirmation`,
`account_statement`, `paired_with_existing_movement` (con `recorded`), `forwarded_email`,
`unknown_sender {domain}`, `unknown_template`, `extraction_failed`, `invalid_event`,
`too_many_attempts`, `unexpected_error`, `account_not_found_by_digits {currency,last4}`,
`account_missing_in_email` (estos dos llevan además `archivedAccountId/Name`, `bankId/bankName/institutionId` para reactivar o crear la cuenta), `own_account_to_confirm {nickname,suggestedAccountId,bankName}`,
`transfer_destination_unknown {sourceAccountId,sourceAccountName,suggestedAccountId?,suggestedAccountName?}`,
`own_transfer_to_confirm {transactionId|outgoingEmailId,sourceAccountId,sourceAccountName,destinationAccountId,date}`,
`cross_currency_card_payment`, `statement_received` (estado de cuenta llegado por correo), `email_too_large` (más de 5 MB: solo llegaron sus encabezados, sin evento).

`reason_code` de una fecha programada pendiente: `missed_day`, `insufficient_balance {accountId,accountName}`, `credit_limit_exceeded {accountId,accountName}`, `schedule_account_inactive`, `exchange_rate_unavailable`, `unexpected_error` (o la clave sin `ybank.` de otro error de `save_transaction`).

## Lecturas del navegador

`src/lib/queries/reads.ts` (`fetchAccounts`, `fetchTransactions` → RPC `list_transactions`: filtros, partidas por categoría, vista por cuenta y total,
`fetchProfile`, `fetchRateQuote`…): el navegador lee directo con su sesión (RLS) y TanStack Query
cachea con claves de una factory. Server Actions solo para mutaciones.

**Desglose:** `check_split_total` (trigger diferido en `transaction_items` y `transactions.amount`): las partidas siempre suman el monto, escriba quien escriba. Al cambiar varias, hazlo en la misma transacción.
