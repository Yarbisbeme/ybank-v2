# Catálogo de la base de datos

Estado a 2026-12-01. **Verifica antes de confiar**: la definición viva manda
(`select pg_get_functiondef('public.<fn>(<args>)'::regprocedure)`). Esquema: `supabase/migrations/`.
`*` = `SECURITY DEFINER`.

## Tablas (todas con RLS)

| Tabla | Qué guarda |
|---|---|
| `profiles` | perfil (nombre, idioma, moneda principal, tema). Nunca `select('*')`: `PROFILE_COLUMNS` |
| `institutions` | bancos de referencia; `bank_code` = `bankId` del adaptador; márgenes de tasa (`exchange_rate_adjustment` venta, `exchange_rate_buy_adjustment` compra) |
| `accounts` | cuentas y tarjetas; `current_balance` lo mueve el trigger; `last_4_digits`; `linked_card_id` (tarjeta bimoneda); `include_in_net_worth` |
| `transactions` | movimientos. `amount` incluye el impuesto en transferencias; `target_amount` = lo que llega (otra moneda o sin impuesto); `exchange_rate`; `transfer_kind`; `is_balance_adjustment`; `origin` (manual, email_auto, email_reviewed, adjustment) |
| `transaction_items` | desglose; en transferencias son automáticos ("Monto Transferido", "Comisión DGII") |
| `transaction_tags`, `tags`, `categories` (`key` en las del sistema) | clasificación |
| `card_statements` | cortes de tarjeta y pago mínimo anotado |
| `tax_rules`, `tax_rule_exemptions` | impuesto DGII por fecha y tipo (doc 03) |
| `inbound_emails` | bandeja de ingesta: `status`, `event` (jsonb), `reason_code` + `reason_params`, `transaction_id`, `parser_version`, `confirmation_url` |
| `ingestion_addresses` | alias de correo por usuario |
| `account_digit_aliases` | otros 4 dígitos de una cuenta (tarjeta de débito nueva), aprendidos o manuales |
| `beneficiary_aliases` | apodos de beneficiario confirmados → cuenta propia (§5.6) |
| `market_rates`, `market_rate_requests` | tasa USD/DOP por día y peticiones pg_net pendientes |

## Funciones por dominio

**Movimientos y saldos**
- `save_transaction(jsonb)`: crear o editar (con `id`); clasifica la transferencia, impuesto, items, tags, desglose; deriva el lado que falta entre monedas con `bank_rate`. Lee `ybank.origin`.
- `delete_transaction(id)`, `set_account_balance(account, target)` (ajuste), `set_account_available`, `account_balance_at`, `account_balance_check()` (auditoría: diferencias contra el historial).
- Cuentas: `save_account(jsonb)` crea o edita en una sola llamada (campos enviados, lado en dólares, saldos solo si se envió un monto) → `{id, adjusted}`; `archive_account(id)` / `reactivate_account(id)` (con su lado en dólares), `delete_account*(id)` (solo sin movimientos; si no, `ybank.account_has_movements`). **No hay DELETE directo sobre `accounts`** (revocado): borrar una cuenta borraba sus movimientos en cascada y movía los saldos de las otras.
- Trigger `handle_transaction_before_changes` (saldos + `transfer_kind`), `handle_transaction_after_insert` (items), `enforce_transaction_account_ownership`, `set_updated_at`, `keep_transaction_origin`.
- `classify_transfer`, `transfer_tax_rule(date, kind)`, `rebuild_transfer_items`.

**Tarjetas de crédito (doc 09)**: `create_credit_card(jsonb)`, `link_credit_cards`, `validate_card_link`, `set_card_balances`, `credit_card_summary(card, usd_rate?)`, `credit_card_cycle`, `card_payments_since`, `record_card_statement`, `day_in_month`.

**Tasas**: `market_rate()`, `bank_rate(institution, 'sell'|'buy')`, `exchange_rate_quote(institution, op)`, `store_market_rate*`, `refresh_market_rate*` (cron). Sin tasa de los últimos 3 días → NULL; una `manual` gana (la usa el E2E: 60).

**Métricas**: `account_month_metrics`, `spending_by_day(from, to)` (con `category_key`), `my_data_version()` (la UI refresca cuando cambia).

**Ingesta (doc 06)**: `ingestion_receive*`, `ingestion_read_batch*`, `ingestion_tick*` (cron), `ingest_bank_transaction*` (guarda el resultado y registra), `ingest_record_event` (evento → `save_transaction` como el dueño), `ingest_find_account`, `ingest_find_bank_account`, `ingest_learn_digits*`, `add_account_digits*`, `resolve_inbound_email*`, `confirm_inbound_email`, `dismiss_inbound_email`, `confirm_own_transfer*`, `requeue_inbound_emails*` (operador), `ingestion_report_error*`, `my_ingestion_address*`, `normalize_nickname`, `nickname_is_own`, `nickname_bank_account`, `ingest_reason_code`, `ingest_reason_params`.

**Varios**: `app_error`, `today_rd()`, `complete_onboarding`, `handle_new_user*`, `handle_auth_user_sync*`, `owns_transaction`, `is_usable_category`.

## Marcas de transacción (GUC locales)

`set_config('<nombre>', valor, true)`: viven hasta el fin de la transacción y se revierten con la subtransacción.
- `ybank.amounts_final = on`: `save_transaction` ya calculó importes; el trigger no los recalcula.
- `ybank.ingest_paired = on`: la ingesta reutilizó un movimiento existente (→ `paired_with_existing_movement`).
- `ybank.origin`: `email_auto` / `email_reviewed` para el `origin` del movimiento; solo la ponen funciones del backend.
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
`account_missing_in_email`, `own_account_to_confirm {nickname,suggestedAccountId,bankName}`,
`transfer_destination_unknown {sourceAccountId,sourceAccountName,suggestedAccountId?,suggestedAccountName?}`,
`own_transfer_to_confirm {transactionId|outgoingEmailId,sourceAccountId,sourceAccountName,destinationAccountId,date}`,
`cross_currency_card_payment`.

## Lecturas del navegador

`src/lib/queries/reads.ts` (`fetchAccounts`, `fetchTransactions` → RPC `list_transactions`: filtros, partidas por categoría, vista por cuenta y total,
`fetchProfile`, `fetchRateQuote`…): el navegador lee directo con su sesión (RLS) y TanStack Query
cachea con claves de una factory. Server Actions solo para mutaciones.

**Desglose:** `check_split_total` (trigger diferido en `transaction_items` y `transactions.amount`): las partidas siempre suman el monto, escriba quien escriba. Al cambiar varias, hazlo en la misma transacción.
