-- The Buzón looks for the movement before creating another one (doc 06 §5.10, owner 2026-12-15).
--
-- Confirming an email always created a movement. If the person had already written it by hand, or the
-- receiving bank's email had already recorded the arrival, the same money was there twice. And when
-- the sending and the receiving emails waited together, confirming the first left the second with a
-- button that could only fail.
--
--   * inbox_matches: movements that look like the one in a waiting email. It only offers: the person
--     says whether it is the same.
--   * link_inbound_email / unlink_inbound_email: "yes, it is the same", and its Undo.
--   * confirm_inbound_email gets p_check_existing (default false: today's app keeps working).
--   * resolve_inbound_email asks again about an arrival that was waiting for the resolved email.
--
-- No data is changed.

-- What Undo needs: why the email was waiting, its text and, when the movement was changed, how it
-- was. Cleared on the person's next join and, at most, an hour later (ingestion_tick).
ALTER TABLE public.inbound_emails ADD COLUMN link_undo jsonb;
COMMENT ON COLUMN public.inbound_emails.link_undo IS
  'Set by link_inbound_email so unlink_inbound_email can put the email (and the movement) back.';

CREATE FUNCTION public.inbox_matches(p_email_id uuid, p_account_id uuid DEFAULT NULL)
 RETURNS TABLE(transaction_id uuid, how text, type text, amount numeric, currency text, date date,
               description text, account_id uuid, transfer_to_account_id uuid, category_id uuid, origin text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_email public.inbound_emails;
  v_kind text;
  v_amount numeric;
  v_currency text;
  v_date date;
  v_account uuid;
  v_incoming boolean;
  -- Notices of money arriving and of money leaving: a movement may have one of each.
  c_incoming constant text[] := ARRAY['transfer_in', 'reversal'];
BEGIN
  SELECT * INTO v_email FROM public.inbound_emails e
  WHERE e.id = p_email_id AND e.user_id = v_user AND e.status = 'needs_review';
  IF NOT FOUND THEN RETURN; END IF;

  v_kind := v_email.event->>'eventType';
  v_amount := (v_email.event->>'amount')::numeric;
  v_currency := v_email.event->>'currency';
  v_date := (v_email.event->>'occurredOn')::date;
  IF v_amount IS NULL OR v_currency IS NULL OR v_date IS NULL OR v_kind IS NULL
     OR v_kind NOT IN ('purchase', 'fee', 'bill_payment', 'transfer_out', 'cash_withdrawal', 'card_payment', 'transfer_in', 'reversal') THEN
    RETURN;
  END IF;
  v_incoming := v_kind = ANY (c_incoming);

  -- The account the person chose, else the one the email speaks of (same rules as the ingestion).
  v_account := coalesce(p_account_id,
    CASE WHEN v_email.event->>'accountLast4' IS NOT NULL
         THEN public.ingest_find_account(v_user, v_email.event->>'accountLast4', v_currency)
         ELSE public.ingest_find_bank_account(v_user, v_email.event->>'bankId', v_currency) END);
  IF v_account IS NULL THEN RETURN; END IF;

  RETURN QUERY
  WITH found AS (
    -- The same movement: same account and side, same amount, a few days apart at most.
    SELECT t.id, 'same'::text AS how
    FROM public.transactions t
    WHERE t.user_id = v_user AND t.origin <> 'adjustment'
      AND CASE
        WHEN v_kind = 'card_payment' THEN
          t.type IN ('transfer', 'payment') AND v_account IN (t.account_id, t.transfer_to_account_id)
          AND v_amount IN (t.amount, t.target_amount) AND t.date BETWEEN v_date - 3 AND v_date + 3
        WHEN v_incoming THEN
          (t.type = 'income' AND t.account_id = v_account AND t.amount = v_amount AND t.date BETWEEN v_date - 3 AND v_date + 3)
          -- Sent up to a week before it arrived (ACH, a weekend).
          OR (t.type IN ('transfer', 'payment') AND t.transfer_to_account_id = v_account
              AND coalesce(t.target_amount, t.amount) = v_amount AND t.date BETWEEN v_date - 7 AND v_date + 3)
        ELSE
          t.type IN ('expense', 'transfer', 'payment') AND t.account_id = v_account
          AND t.date BETWEEN v_date - 3 AND v_date + 3
          AND (t.amount = v_amount
               -- To somebody else, amount carries the tax: what was sent is target_amount.
               OR (t.target_amount = v_amount
                   AND (t.transfer_to_account_id IS NULL
                        OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = t.transfer_to_account_id AND a.currency::text = v_currency))))
      END
      -- With its own notice already, it is another movement.
      AND NOT EXISTS (
        SELECT 1 FROM public.inbound_emails e
        WHERE e.transaction_id = t.id
          AND (v_kind = 'card_payment' AND e.event->>'eventType' = 'card_payment'
               OR v_kind <> 'card_payment' AND (e.event->>'eventType' = ANY (c_incoming)) = v_incoming))
    UNION ALL
    -- The arrival was recorded on its own as income before this sending notice: it is its other half.
    SELECT t.id, 'arrival'::text
    FROM public.transactions t
    JOIN public.accounts a ON a.id = t.account_id
    JOIN public.inbound_emails e ON e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in'
    WHERE v_kind = 'transfer_out'
      AND t.user_id = v_user AND t.type = 'income' AND t.account_id <> v_account
      AND a.is_active AND a.currency::text = v_currency
      AND t.amount = v_amount AND t.date BETWEEN v_date - 1 AND v_date + 7
      -- Both emails, when they name somebody, must name the person.
      AND (nullif(e.event->>'counterpartyName', '') IS NULL OR public.nickname_is_own(v_user, e.event->>'counterpartyName'))
      AND (nullif(v_email.event->>'counterpartyName', '') IS NULL OR public.nickname_is_own(v_user, v_email.event->>'counterpartyName'))
  )
  SELECT t.id, f.how, t.type::text,
         CASE WHEN t.account_id = v_account AND t.type IN ('transfer', 'payment') AND t.transfer_to_account_id IS NULL
              THEN coalesce(t.target_amount, t.amount) ELSE v_amount END,
         v_currency, t.date, t.description, t.account_id, t.transfer_to_account_id, t.category_id, t.origin
  FROM (SELECT DISTINCT ON (x.id) x.id, x.how FROM found x ORDER BY x.id, x.how DESC) f
  JOIN public.transactions t ON t.id = f.id
  ORDER BY abs(t.date - v_date), t.created_at
  LIMIT 5;
END $function$;

-- What Undo compares to know that nobody touched the movement since.
CREATE FUNCTION public.inbox_movement_state(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object('type', t.type, 'account_id', t.account_id, 'transfer_to_account_id', t.transfer_to_account_id,
                            'amount', t.amount, 'target_amount', t.target_amount, 'date', t.date, 'description', t.description)
  FROM public.transactions t WHERE t.id = p_id;
$function$;

-- Why an email was waiting, and its text.
CREATE FUNCTION public.inbox_undo_of(p_email public.inbound_emails)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object('status', p_email.status, 'reason', p_email.reason, 'reason_code', p_email.reason_code,
                            'reason_params', p_email.reason_params, 'body_text', p_email.body_text);
$function$;

-- "Yes, it is the same": the email joins that movement. No money moves, except when the movement was
-- the arrival alone: it becomes the transfer, so the source account goes down once.
CREATE FUNCTION public.link_inbound_email(p_email_id uuid, p_transaction_id uuid, p_account_id uuid DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_email public.inbound_emails;
  v_tx public.transactions;
  v_how text;
  v_account uuid;
  v_undo jsonb;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  -- Same lock as the ingestion: an email arriving now cannot take the same movement.
  PERFORM pg_advisory_xact_lock(hashtext('ybank.ingest'), hashtext(v_user::text));
  SELECT * INTO v_email FROM public.inbound_emails e WHERE e.id = p_email_id AND e.user_id = v_user FOR UPDATE;
  IF NOT FOUND OR v_email.status <> 'needs_review' THEN
    PERFORM public.app_error('ybank.email_already_resolved', 'Este correo ya fue resuelto o no existe', '{}'::jsonb, 'no_data_found');
  END IF;
  SELECT * INTO v_tx FROM public.transactions t WHERE t.id = p_transaction_id AND t.user_id = v_user FOR UPDATE;
  -- What the person saw must still be true.
  SELECT m.how INTO v_how FROM public.inbox_matches(p_email_id, p_account_id) m WHERE m.transaction_id = p_transaction_id;
  IF v_how IS NULL THEN
    PERFORM public.app_error('ybank.link_changed', 'Ese movimiento cambió. No se unió nada.', '{}'::jsonb, 'check_violation');
  END IF;

  v_undo := public.inbox_undo_of(v_email);

  IF v_how = 'arrival' THEN
    v_account := coalesce(p_account_id, CASE WHEN v_email.event->>'accountLast4' IS NOT NULL
      THEN public.ingest_find_account(v_user, v_email.event->>'accountLast4', v_email.event->>'currency')
      ELSE public.ingest_find_bank_account(v_user, v_email.event->>'bankId', v_email.event->>'currency') END);
    v_undo := v_undo || jsonb_build_object('before', jsonb_build_object(
      'id', v_tx.id, 'type', v_tx.type, 'account_id', v_tx.account_id, 'category_id', v_tx.category_id,
      'amount', v_tx.amount, 'date', v_tx.date, 'description', v_tx.description, 'payment_method', v_tx.payment_method,
      'items', coalesce((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'unit_price', i.unit_price * i.quantity, 'category_id', i.category_id))
                         FROM public.transaction_items i WHERE i.transaction_id = v_tx.id), '[]'::jsonb)));
    PERFORM public.save_transaction(jsonb_build_object(
      'id', v_tx.id, 'type', 'transfer', 'account_id', v_account, 'transfer_to_account_id', v_tx.account_id,
      'amount', (v_email.event->>'amount')::numeric, 'date', v_email.event->>'occurredOn',
      'description', v_tx.description, 'payment_method', 'transfer'));
    v_undo := v_undo || jsonb_build_object('after', public.inbox_movement_state(v_tx.id));
  END IF;

  -- An older answer can no longer be undone: its email text is not kept for nothing.
  UPDATE public.inbound_emails e SET link_undo = NULL WHERE e.user_id = v_user AND e.link_undo IS NOT NULL;
  UPDATE public.inbound_emails e SET status = 'recorded', transaction_id = p_transaction_id, processed_at = now(),
    reason = 'paired_with_existing_movement', reason_code = 'paired_with_existing_movement', reason_params = NULL,
    body_text = NULL, link_undo = v_undo
  WHERE e.id = p_email_id;

  PERFORM public.inbox_reconsider_waiting(v_user, p_email_id);
  RETURN p_transaction_id;
END $function$;

-- Undo of link_inbound_email: the email waits again and the movement is as it was.
CREATE FUNCTION public.unlink_inbound_email(p_email_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_email public.inbound_emails;
  v_undo jsonb;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ybank.ingest'), hashtext(v_user::text));
  SELECT * INTO v_email FROM public.inbound_emails e WHERE e.id = p_email_id AND e.user_id = v_user FOR UPDATE;
  IF NOT FOUND OR v_email.status <> 'recorded' OR v_email.link_undo IS NULL THEN
    PERFORM public.app_error('ybank.link_not_undoable', 'Esto ya no se puede deshacer', '{}'::jsonb, 'check_violation');
  END IF;

  v_undo := v_email.link_undo;

  -- The join wrote or created the movement: only undone if nobody touched it since.
  IF v_undo ? 'after' THEN
    PERFORM 1 FROM public.transactions t WHERE t.id = v_email.transaction_id AND t.user_id = v_user FOR UPDATE;
    IF public.inbox_movement_state(v_email.transaction_id) IS DISTINCT FROM v_undo->'after' THEN
      PERFORM public.app_error('ybank.link_changed', 'Ese movimiento cambió. No se deshizo nada.', '{}'::jsonb, 'check_violation');
    END IF;
  END IF;
  IF v_undo ? 'before' THEN
    PERFORM public.save_transaction(v_undo->'before');
  END IF;

  UPDATE public.inbound_emails e SET status = 'needs_review', transaction_id = NULL,
    reason = e.link_undo->>'reason', reason_code = e.link_undo->>'reason_code',
    reason_params = nullif(e.link_undo->'reason_params', 'null'::jsonb), body_text = e.link_undo->>'body_text', link_undo = NULL
  WHERE e.user_id = v_user AND e.link_undo IS NOT NULL
    AND (e.id = p_email_id OR (v_undo ? 'created' AND e.transaction_id = v_email.transaction_id AND e.link_undo->>'created' = v_undo->>'created'));
  IF v_undo ? 'created' THEN
    PERFORM public.delete_transaction((v_undo->>'created')::uuid);
  END IF;
END $function$;

-- Asks again about a waiting email with what is recorded now, through the ingestion's own rules.
CREATE FUNCTION public.inbox_reconsider(p_email_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_email public.inbound_emails;
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_origin text := current_setting('ybank.origin', true);
BEGIN
  UPDATE public.inbound_emails e SET status = 'queued' WHERE e.id = p_email_id AND e.status = 'needs_review' RETURNING * INTO v_email;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.ingest_bank_transaction(p_email_id, jsonb_build_object(
    'status', 'parsed', 'event', v_email.event, 'bankId', v_email.bank_id, 'templateId', v_email.template_id,
    'parserVersion', v_email.parser_version, 'confidence', v_email.confidence, 'trace', v_email.trace, 'bodyText', v_email.body_text));
  -- The ingestion ends its turn with no session: give the caller's back.
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  PERFORM set_config('ybank.origin', coalesce(v_origin, ''), true);
END $function$;

-- The arrivals that were waiting for an email that is resolved now.
CREATE FUNCTION public.inbox_reconsider_waiting(p_user uuid, p_outgoing_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT public.inbox_reconsider(e.id)
  FROM public.inbound_emails e
  WHERE e.user_id = p_user AND e.status = 'needs_review' AND e.reason_code = 'own_transfer_to_confirm'
    AND e.reason_params->>'outgoingEmailId' = p_outgoing_id::text;
$function$;

DROP FUNCTION public.confirm_inbound_email(uuid, jsonb);
CREATE FUNCTION public.confirm_inbound_email(p_email_id uuid, p_tx jsonb, p_check_existing boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
  v_found integer;
BEGIN
  -- The movement may have been written while the email waited. The caller passes false once the
  -- person said it is another one.
  IF p_check_existing THEN
    SELECT count(*) INTO v_found
    FROM public.inbox_matches(p_email_id, (
      SELECT CASE WHEN e.event->>'eventType' IN ('transfer_in', 'reversal') AND nullif(p_tx->>'transfer_to_account_id', '') IS NOT NULL
                  THEN p_tx->>'transfer_to_account_id' ELSE p_tx->>'account_id' END::uuid
      FROM public.inbound_emails e WHERE e.id = p_email_id)) m;
    IF v_found > 0 THEN
      PERFORM public.app_error('ybank.already_recorded', 'Ya tienes un movimiento igual. Míralo antes de anotar otro.',
        jsonb_build_object('count', v_found), 'unique_violation');
    END IF;
  END IF;
  PERFORM set_config('ybank.origin', 'email_reviewed', true);
  v_id := public.save_transaction(p_tx - 'id'); -- always a new movement
  PERFORM set_config('ybank.origin', '', true);
  PERFORM public.resolve_inbound_email(p_email_id, 'recorded', v_id);
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.resolve_inbound_email(p_email_id uuid, p_status text, p_transaction_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_event jsonb;
  v_account uuid;
  v_account_currency text;
  v_dest uuid;
  v_dest_currency text;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF p_status NOT IN ('recorded', 'dismissed') OR (p_status = 'recorded') <> (p_transaction_id IS NOT NULL) THEN
    PERFORM public.app_error('ybank.invalid_resolution', 'Resolución no válida', '{}'::jsonb, 'check_violation');
  END IF;
  IF p_transaction_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.transactions t WHERE t.id = p_transaction_id AND t.user_id = v_user) THEN
    PERFORM public.app_error('ybank.transaction_not_found', 'Movimiento no encontrado', '{}'::jsonb, 'no_data_found');
  END IF;

  -- The row lock serialises two confirmations of the same email; the second one fails here and
  -- rolls back the movement it created.
  -- Resolved: clear review fields and body_text; the next cron sweep removes the .eml in Storage.
  UPDATE public.inbound_emails SET status = p_status, transaction_id = p_transaction_id, processed_at = now(),
    reason = NULL, reason_code = NULL, reason_params = NULL, body_text = NULL
  WHERE id = p_email_id AND user_id = v_user AND status IN ('needs_review', 'unknown_template', 'failed')
  RETURNING event INTO v_event;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.email_already_resolved', 'Este correo ya fue resuelto o no existe', '{}'::jsonb, 'no_data_found');
  END IF;

  -- Learn the digits the email used for the account the user chose. Card payments involve two
  -- accounts and teach nothing; a currency mismatch teaches nothing either.
  IF p_status = 'recorded'
     AND v_event->>'eventType' IN ('purchase', 'fee', 'bill_payment', 'cash_withdrawal', 'transfer_out', 'transfer_in', 'reversal')
     AND v_event->>'accountLast4' ~ '^\d{4}$' THEN
    -- The account the email speaks of: where the money arrived for a received transfer recorded as
    -- a transfer (its destination), the movement's own account otherwise.
    SELECT a.id, a.currency::text INTO v_account, v_account_currency
    FROM public.transactions t
    JOIN public.accounts a ON a.id = CASE WHEN v_event->>'eventType' = 'transfer_in' AND t.type IN ('transfer', 'payment')
                                          THEN t.transfer_to_account_id ELSE t.account_id END
    WHERE t.id = p_transaction_id;
    IF v_account_currency = v_event->>'currency' THEN
      PERFORM public.ingest_learn_digits(v_user, v_account, v_event->>'accountLast4', 'learned');
    END IF;
  END IF;

  -- A transfer confirmed to one of the user's accounts teaches its beneficiary nickname and the
  -- destination digits (doc 06 §5.6). Only new emails use them: other pending emails stay for the
  -- user to confirm one by one (owner's decision, 2026-12-01).
  IF p_status = 'recorded' AND v_event->>'eventType' = 'transfer_out'
     AND public.normalize_nickname(v_event->>'counterpartyName') IS NOT NULL THEN
    SELECT t.transfer_to_account_id, a.currency::text INTO v_dest, v_dest_currency
    FROM public.transactions t JOIN public.accounts a ON a.id = t.transfer_to_account_id
    WHERE t.id = p_transaction_id;
    IF v_dest IS NOT NULL AND v_dest_currency = v_event->>'currency' THEN
      INSERT INTO public.beneficiary_aliases (user_id, nickname_key, account_id)
      VALUES (v_user, public.normalize_nickname(v_event->>'counterpartyName'), v_dest)
      ON CONFLICT (user_id, nickname_key) DO UPDATE SET account_id = EXCLUDED.account_id;
      IF v_event->>'counterpartyLast4' ~ '^[0-9]{4}$' THEN
        PERFORM public.ingest_learn_digits(v_user, v_dest, v_event->>'counterpartyLast4', 'learned');
      END IF;
    END IF;
  END IF;

  -- An arrival may be waiting for this email ("is it your transfer from…?"). Its question is now
  -- about something else: ask again, or it keeps a button that can only fail.
  PERFORM public.inbox_reconsider_waiting(v_user, p_email_id);
END $function$;

DROP FUNCTION public.confirm_own_transfer(uuid);
CREATE OR REPLACE FUNCTION public.confirm_own_transfer(p_email_id uuid, p_check_existing boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_email public.inbound_emails;
  v_params jsonb;
  v_src uuid;
  v_dest uuid;
  v_tx public.transactions;
  v_out public.inbound_emails;
  v_id uuid;
  v_after jsonb;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  SELECT * INTO v_email FROM public.inbound_emails e WHERE e.id = p_email_id AND e.user_id = v_user;
  IF NOT FOUND OR v_email.status <> 'needs_review' OR v_email.reason_code IS DISTINCT FROM 'own_transfer_to_confirm' THEN
    PERFORM public.app_error('ybank.own_transfer_not_pending', 'Este correo ya no espera esta confirmación', '{}'::jsonb, 'check_violation');
  END IF;
  v_params := v_email.reason_params;
  v_src := (v_params->>'sourceAccountId')::uuid;
  v_dest := (v_params->>'destinationAccountId')::uuid;
  IF (SELECT count(*) FROM public.accounts a WHERE a.id IN (v_src, v_dest) AND a.user_id = v_user AND a.is_active) <> 2 THEN
    PERFORM public.app_error('ybank.own_transfer_changed', 'Esa transferencia cambió desde que llegó el correo: revísala a mano', '{}'::jsonb, 'check_violation');
  END IF;

  PERFORM set_config('ybank.origin', 'email_reviewed', true);
  IF coalesce((v_params->>'linked')::boolean, false) THEN
    -- The transfer already reaches this account: the email becomes its arrival, no money moves.
    SELECT * INTO v_tx FROM public.transactions t WHERE t.id = (v_params->>'transactionId')::uuid AND t.user_id = v_user;
    IF NOT FOUND OR v_tx.type NOT IN ('transfer', 'payment') OR v_tx.account_id <> v_src
       OR v_tx.transfer_to_account_id IS DISTINCT FROM v_dest
       OR coalesce(v_tx.target_amount, v_tx.amount) <> (v_email.event->>'amount')::numeric
       OR EXISTS (SELECT 1 FROM public.inbound_emails e
                  WHERE e.transaction_id = v_tx.id AND e.event->>'eventType' = 'transfer_in') THEN
      PERFORM public.app_error('ybank.own_transfer_changed', 'Esa transferencia cambió desde que llegó el correo: revísala a mano', '{}'::jsonb, 'check_violation');
    END IF;
    v_id := v_tx.id;
  ELSIF v_params ? 'transactionId' THEN
    -- The outgoing transfer was recorded as a third party: it becomes the transfer to this account.
    SELECT * INTO v_tx FROM public.transactions t WHERE t.id = (v_params->>'transactionId')::uuid AND t.user_id = v_user;
    IF NOT FOUND OR v_tx.type <> 'transfer' OR v_tx.transfer_to_account_id IS NOT NULL OR v_tx.account_id <> v_src THEN
      PERFORM public.app_error('ybank.own_transfer_changed', 'Esa transferencia cambió desde que llegó el correo: revísala a mano', '{}'::jsonb, 'check_violation');
    END IF;
    v_id := public.save_transaction(jsonb_build_object(
      'id', v_tx.id, 'type', 'transfer', 'account_id', v_src, 'transfer_to_account_id', v_dest,
      'amount', coalesce(v_tx.target_amount, v_tx.amount), 'date', v_tx.date,
      'description', v_tx.description, 'payment_method', v_tx.payment_method));
  ELSE
    -- The outgoing email is still waiting: one new transfer for both emails.
    SELECT * INTO v_out FROM public.inbound_emails e WHERE e.id = (v_params->>'outgoingEmailId')::uuid AND e.user_id = v_user;
    IF NOT FOUND OR v_out.status <> 'needs_review' OR v_out.reason_code IS DISTINCT FROM 'transfer_destination_unknown' THEN
      PERFORM public.app_error('ybank.own_transfer_changed', 'Esa transferencia cambió desde que llegó el correo: revísala a mano', '{}'::jsonb, 'check_violation');
    END IF;
    -- Written by hand while both emails waited: ask before creating another one.
    IF p_check_existing AND EXISTS (SELECT 1 FROM public.inbox_matches(v_out.id)) THEN
      PERFORM public.app_error('ybank.already_recorded', 'Ya tienes un movimiento igual. Míralo antes de anotar otro.', '{}'::jsonb, 'unique_violation');
    END IF;
    v_id := public.save_transaction(jsonb_build_object(
      'type', 'transfer', 'account_id', v_src, 'transfer_to_account_id', v_dest,
      'amount', (v_out.event->>'amount')::numeric, 'date', v_out.event->>'occurredOn',
      'description', 'Transferencia entre mis cuentas', 'payment_method', 'transfer'));
  END IF;
  PERFORM set_config('ybank.origin', '', true);

  -- This email first: resolving the outgoing one asks again about the arrivals still waiting for it.
  PERFORM public.resolve_inbound_email(p_email_id, 'recorded', v_id);
  IF v_out.id IS NOT NULL THEN
    PERFORM public.resolve_inbound_email(v_out.id, 'recorded', v_id);
    -- Undo takes the transfer away and leaves both emails waiting (unlink_inbound_email).
    v_after := public.inbox_movement_state(v_id);
    UPDATE public.inbound_emails e SET link_undo = NULL WHERE e.user_id = v_user AND e.link_undo IS NOT NULL;
    UPDATE public.inbound_emails e SET link_undo = public.inbox_undo_of(v_out) || jsonb_build_object('created', v_id, 'after', v_after) WHERE e.id = v_out.id;
    UPDATE public.inbound_emails e SET link_undo = public.inbox_undo_of(v_email) || jsonb_build_object('created', v_id, 'after', v_after) WHERE e.id = p_email_id;
  END IF;
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.ingestion_tick()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_url text;
  v_secret text;
  v_has_queue boolean;
  v_has_stale_raw boolean;
BEGIN
  -- The text of a joined email is kept only while its Undo is at hand.
  UPDATE public.inbound_emails e SET link_undo = NULL
  WHERE e.link_undo IS NOT NULL AND e.processed_at < now() - interval '1 hour';

  -- Only visible messages count: one being processed (inside its visibility timeout) is not work.
  SELECT EXISTS (SELECT 1 FROM pgmq.q_inbound_emails q WHERE q.vt <= clock_timestamp()) INTO v_has_queue;
  SELECT EXISTS (
    SELECT 1 FROM public.inbound_emails e
    WHERE e.status IN ('recorded', 'dismissed', 'ignored') AND e.storage_path IS NOT NULL
  ) INTO v_has_stale_raw;

  IF NOT v_has_queue AND NOT v_has_stale_raw THEN
    RETURN NULL;
  END IF;
  SELECT s.decrypted_secret INTO v_url FROM vault.decrypted_secrets s WHERE s.name = 'ingest_process_url';
  SELECT s.decrypted_secret INTO v_secret FROM vault.decrypted_secrets s WHERE s.name = 'ingest_cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    timeout_milliseconds := 60000
  );
END $function$;

REVOKE ALL ON FUNCTION public.inbox_matches(uuid, uuid), public.link_inbound_email(uuid, uuid, uuid), public.unlink_inbound_email(uuid),
  public.confirm_inbound_email(uuid, jsonb, boolean), public.confirm_own_transfer(uuid, boolean), public.inbox_movement_state(uuid),
  public.inbox_undo_of(public.inbound_emails), public.inbox_reconsider(uuid), public.inbox_reconsider_waiting(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_matches(uuid, uuid), public.link_inbound_email(uuid, uuid, uuid), public.unlink_inbound_email(uuid),
  public.confirm_inbound_email(uuid, jsonb, boolean), public.confirm_own_transfer(uuid, boolean) TO authenticated;
