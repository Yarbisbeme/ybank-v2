-- A notice is asked about before it records a second movement (doc 06 §5.12, owner 2026-12-16).
--
-- The Buzón already looked for the movement before creating another one (§5.10), but a notice the app
-- understands never goes through it: an expense written by hand, or a scheduled one, was there twice
-- once the bank's email came. And a card payment told by both banks was recorded by each.
--
--   * ingest_lookalikes: the search of inbox_matches, now shared, so what makes the ingestion wait is
--     what the Buzón offers.
--   * ingest_record_event: a movement alike, with no notice of its own, sends the email to review
--     (alike_movement). A card payment joins the one between the same two accounts.
--   * ingest_notice_is_bare: identical notices with the same time and no number are asked about too.
--
-- No data is changed.

-- No number: nothing in it proves that an identical one speaks of another movement.
CREATE OR REPLACE FUNCTION public.ingest_notice_is_bare(p_event jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT nullif(btrim(p_event->>'reference'), '') IS NULL;
$function$;

-- Movements that look like the one a notice speaks of, on that account. Only offers.
CREATE FUNCTION public.ingest_lookalikes(p_user uuid, p_event jsonb, p_account_id uuid)
 RETURNS TABLE(transaction_id uuid, how text, type text, amount numeric, currency text, date date,
               description text, account_id uuid, transfer_to_account_id uuid, category_id uuid, origin text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
  v_kind text;
  v_amount numeric;
  v_currency text;
  v_date date;
  v_account uuid;
  v_incoming boolean;
  -- Notices of money arriving and of money leaving: a movement may have one of each.
  c_incoming constant text[] := ARRAY['transfer_in', 'reversal'];
BEGIN
  v_kind := p_event->>'eventType';
  v_amount := (p_event->>'amount')::numeric;
  v_currency := p_event->>'currency';
  v_date := (p_event->>'occurredOn')::date;
  IF v_amount IS NULL OR v_currency IS NULL OR v_date IS NULL OR v_kind IS NULL
     OR v_kind NOT IN ('purchase', 'fee', 'bill_payment', 'transfer_out', 'cash_withdrawal', 'card_payment', 'transfer_in', 'reversal') THEN
    RETURN;
  END IF;
  v_incoming := v_kind = ANY (c_incoming);

  v_account := p_account_id;
  IF v_account IS NULL THEN RETURN; END IF;

  RETURN QUERY
  WITH found AS (
    -- The same movement: same account and side, same amount, a few days apart at most.
    SELECT t.id, 'same'::text AS how, abs(t.date - v_date) AS days,
           -- Its notice is identical to this one, with nothing to tell them apart: it may be a repeat.
           EXISTS (SELECT 1 FROM public.inbound_emails e WHERE e.transaction_id = t.id AND e.event = p_event
                   AND public.ingest_notice_is_bare(e.event)) AS noticed
    FROM public.transactions t
    WHERE t.user_id = p_user AND t.origin <> 'adjustment'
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
      -- With its own notice already, it is another movement (unless that notice is identical).
      AND NOT EXISTS (
        SELECT 1 FROM public.inbound_emails e
        WHERE e.transaction_id = t.id
          AND NOT (e.event = p_event AND public.ingest_notice_is_bare(e.event))
          AND (v_kind = 'card_payment' AND e.event->>'eventType' = 'card_payment'
               OR v_kind <> 'card_payment' AND (e.event->>'eventType' = ANY (c_incoming)) = v_incoming))
    UNION ALL
    -- The arrival was recorded on its own as income before this sending notice: it is its other half.
    SELECT t.id, 'arrival'::text, abs(t.date - v_date), false
    FROM public.transactions t
    JOIN public.accounts a ON a.id = t.account_id
    JOIN public.inbound_emails e ON e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in'
    WHERE v_kind = 'transfer_out'
      AND t.user_id = p_user AND t.type = 'income' AND t.account_id <> v_account
      AND a.is_active AND a.currency::text = v_currency
      AND t.amount = v_amount AND t.date BETWEEN v_date - 1 AND v_date + 7
      -- Both emails, when they name somebody, must name the person.
      AND (nullif(e.event->>'counterpartyName', '') IS NULL OR public.nickname_is_own(p_user, e.event->>'counterpartyName'))
      AND (nullif(p_event->>'counterpartyName', '') IS NULL OR public.nickname_is_own(p_user, p_event->>'counterpartyName'))
  )
  SELECT t.id, f.how, t.type::text,
         CASE WHEN t.account_id = v_account AND t.type IN ('transfer', 'payment') AND t.transfer_to_account_id IS NULL
              THEN coalesce(t.target_amount, t.amount) ELSE v_amount END,
         v_currency, t.date, t.description, t.account_id, t.transfer_to_account_id, t.category_id, t.origin
  FROM (SELECT DISTINCT ON (x.id) x.id, x.how FROM found x
        -- One still without a notice, and as close in date, is the likelier: the other has its own.
        WHERE NOT x.noticed OR NOT EXISTS (SELECT 1 FROM found o WHERE NOT o.noticed AND o.days <= x.days)
        ORDER BY x.id, x.how DESC) f
  JOIN public.transactions t ON t.id = f.id
  ORDER BY abs(t.date - v_date), t.created_at;
END $function$;

CREATE OR REPLACE FUNCTION public.inbox_matches(p_email_id uuid, p_account_id uuid DEFAULT NULL)
 RETURNS TABLE(transaction_id uuid, how text, type text, amount numeric, currency text, date date,
               description text, account_id uuid, transfer_to_account_id uuid, category_id uuid, origin text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_event jsonb;
BEGIN
  SELECT e.event INTO v_event FROM public.inbound_emails e
  WHERE e.id = p_email_id AND e.user_id = v_user AND e.status = 'needs_review';
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY
  SELECT * FROM public.ingest_lookalikes(v_user, v_event,
    -- The account the person chose, else the one the email speaks of (same rules as the ingestion).
    coalesce(p_account_id,
      CASE WHEN v_event->>'accountLast4' IS NOT NULL
           THEN public.ingest_find_account(v_user, v_event->>'accountLast4', v_event->>'currency')
           ELSE public.ingest_find_bank_account(v_user, v_event->>'bankId', v_event->>'currency') END))
  LIMIT 5;
END $function$;

CREATE OR REPLACE FUNCTION public.ingest_record_event(p_user uuid, p_event jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_kind text := p_event->>'eventType';
  v_amount numeric := (p_event->>'amount')::numeric;
  v_currency text := p_event->>'currency';
  v_date date := (p_event->>'occurredOn')::date;
  v_last4 text := p_event->>'accountLast4';
  v_other_last4 text := p_event->>'counterpartyLast4';
  v_account uuid;
  v_other uuid;
  v_other_currency text;
  v_match uuid;
  v_suggest jsonb;
  v_out record;
  v_label text;
  v_tx jsonb;
  v_id uuid;
  v_enrich jsonb;
  v_hint jsonb;
  v_notice record;
BEGIN
  IF v_amount IS NULL OR v_amount <= 0 OR v_currency IS NULL OR v_date IS NULL THEN
    PERFORM public.app_error('ybank.event_incomplete', 'Evento incompleto', '{}'::jsonb, 'check_violation');
  END IF;

  -- Another notice of a movement already recorded: never a second one. If the person deleted that
  -- movement, it does not come back either (NULL: the caller files the email as ignored).
  SELECT * INTO v_notice FROM public.ingest_find_notice(p_user, p_event);
  IF FOUND THEN
    PERFORM set_config('ybank.ingest_paired', CASE WHEN v_notice.transaction_id IS NULL THEN 'deleted' ELSE 'on' END, true);
    RETURN v_notice.transaction_id;
  END IF;

  IF v_last4 IS NOT NULL THEN
    v_account := public.ingest_find_account(p_user, v_last4, v_currency);
    IF v_account IS NULL THEN
      -- What the inbox can offer: reactivate an archived account with those digits, or create one
      -- already filled with the bank, digits and currency of the email (never done on its own).
      v_hint := public.ingest_missing_account_hint(p_user, p_event->>'bankId', v_currency, v_last4);
      PERFORM public.app_error('ybank.account_not_found_by_digits', format('No encontramos una cuenta %s terminada en %s', v_currency, v_last4),
        jsonb_build_object('currency', v_currency, 'last4', v_last4) || v_hint, 'no_data_found');
    END IF;
  ELSE
    -- The email does not name the account: the user's only checking/savings account at that bank.
    v_account := public.ingest_find_bank_account(p_user, p_event->>'bankId', v_currency);
    IF v_account IS NULL THEN
      v_hint := public.ingest_missing_account_hint(p_user, p_event->>'bankId', v_currency, NULL);
      PERFORM public.app_error('ybank.account_missing_in_email', format('El correo no dice la cuenta y no tienes una sola cuenta %s en este banco', v_currency),
        jsonb_build_object('currency', v_currency) || v_hint, 'no_data_found');
    END IF;
  END IF;

  v_label := coalesce(nullif(p_event->>'merchant', ''), nullif(p_event->>'counterpartyName', ''));
  CASE v_kind
    WHEN 'purchase' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'card',
                                 'description', coalesce(v_label, 'Compra'));
    WHEN 'fee' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'direct_debit',
                                 'description', coalesce(v_label, 'Cargo bancario'));
    WHEN 'bill_payment' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'direct_debit',
                                 'description', coalesce(v_label, 'Pago de servicio'));
    WHEN 'transfer_in' THEN
      -- Already recorded as a transfer into this account (from the sending bank's email or by hand)?
      SELECT t.id INTO v_match
      FROM public.transactions t
      WHERE t.user_id = p_user
        AND t.type IN ('transfer', 'payment')
        AND t.transfer_to_account_id = v_account
        AND coalesce(t.target_amount, t.amount) = v_amount
        -- Sent before (or the day) it arrived; a day of slack for dates typed by hand.
        AND t.date BETWEEN v_date - 7 AND v_date + 1
        AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                        WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in')
      ORDER BY abs(t.date - v_date), t.created_at
      LIMIT 1;
      IF v_match IS NOT NULL THEN
        SELECT t.date, t.account_id, a.name INTO v_out
        FROM public.transactions t JOIN public.accounts a ON a.id = t.account_id
        WHERE t.id = v_match;
        -- A day apart at most: the same money, joined on its own.
        IF v_out.date >= v_date - 1 THEN
          PERFORM set_config('ybank.ingest_paired', 'on', true);
          RETURN v_match;
        END IF;
        -- Two to seven days (ACH, a weekend): it may be that transfer or another one for the same
        -- amount whose own sending email never came. The user decides; nothing is recorded yet.
        PERFORM public.app_error('ybank.own_transfer_to_confirm',
          format('Parece que es tu transferencia del %s desde %s: confírmala', to_char(v_out.date, 'DD/MM/YYYY'), v_out.name),
          jsonb_build_object('transactionId', v_match, 'linked', true,
                             'sourceAccountId', v_out.account_id, 'sourceAccountName', v_out.name,
                             'destinationAccountId', v_account, 'date', v_out.date),
          'check_violation');
      END IF;
      -- A transfer the user sent from another of their accounts, for the same amount, whose
      -- destination the sending bank never said (Scotiabank's "Transferencias a terceros" also
      -- covers the user's own accounts at other banks; ACH arrives hours or days later). Recorded as
      -- a third party, or still waiting in the inbox: never a second movement, the user confirms
      -- it is the same money (doc 06 §5.9).
      SELECT 'transaction' AS kind, t.id, t.account_id AS source_id, t.date INTO v_out
      FROM public.transactions t JOIN public.accounts a ON a.id = t.account_id
      WHERE t.user_id = p_user
        AND t.type = 'transfer'
        AND t.transfer_to_account_id IS NULL
        AND t.account_id <> v_account
        AND a.currency::text = v_currency
        AND coalesce(t.target_amount, t.amount) = v_amount
        AND t.date BETWEEN v_date - 7 AND v_date + 1
        AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                        WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in')
      ORDER BY abs(t.date - v_date), t.created_at
      LIMIT 1;
      IF v_out.id IS NULL THEN
        SELECT 'email' AS kind, e.id, NULL::uuid AS source_id, (e.event->>'occurredOn')::date AS date INTO v_out
        FROM public.inbound_emails e
        WHERE e.user_id = p_user AND e.status = 'needs_review' AND e.reason_code = 'transfer_destination_unknown'
          AND e.event->>'currency' = v_currency
          AND (e.event->>'amount')::numeric = v_amount
          AND (e.event->>'occurredOn')::date BETWEEN v_date - 7 AND v_date + 1
        ORDER BY abs((e.event->>'occurredOn')::date - v_date), e.received_at
        LIMIT 1;
        IF v_out.id IS NOT NULL THEN
          v_out.source_id := (SELECT (r.reason_params->>'sourceAccountId')::uuid FROM public.inbound_emails r WHERE r.id = v_out.id);
        END IF;
      END IF;
      IF v_out.id IS NOT NULL AND v_out.source_id IS NOT NULL AND v_out.source_id <> v_account THEN
        PERFORM public.app_error('ybank.own_transfer_to_confirm',
          format('Parece que es tu transferencia del %s desde %s: confírmala', to_char(v_out.date, 'DD/MM/YYYY'),
                 (SELECT a.name FROM public.accounts a WHERE a.id = v_out.source_id)),
          jsonb_build_object(CASE WHEN v_out.kind = 'transaction' THEN 'transactionId' ELSE 'outgoingEmailId' END, v_out.id,
                             'sourceAccountId', v_out.source_id,
                             'sourceAccountName', (SELECT a.name FROM public.accounts a WHERE a.id = v_out.source_id),
                             'destinationAccountId', v_account, 'date', v_out.date),
          'check_violation');
      END IF;
      v_tx := jsonb_build_object('type', 'income', 'account_id', v_account, 'payment_method', 'transfer',
                                 'description', coalesce(v_label, 'Transferencia recibida'));
    WHEN 'reversal' THEN
      v_tx := jsonb_build_object('type', 'income', 'account_id', v_account, 'payment_method', 'card',
                                 'description', coalesce(v_label, 'Reverso'));
    WHEN 'cash_withdrawal' THEN
      SELECT CASE WHEN count(*) = 1 THEN min(a.id::text)::uuid END INTO v_other
      FROM public.accounts a
      WHERE a.user_id = p_user AND a.is_active AND a.type = 'cash' AND a.currency::text = v_currency;
      IF v_other IS NULL THEN
        PERFORM public.app_error('ybank.no_cash_account', format('Retiro de cajero: no hay una única cuenta de efectivo en %s', v_currency), jsonb_build_object('currency', v_currency), 'no_data_found');
      END IF;
      v_tx := jsonb_build_object('type', 'transfer', 'account_id', v_account, 'transfer_to_account_id', v_other,
                                 'payment_method', 'cash',
                                 'description', 'Retiro de cajero' || coalesce(' · ' || nullif(p_event->>'merchant', ''), ''));
    WHEN 'transfer_out' THEN
      -- To one of the user's own accounts when the counterparty is recognised, otherwise to a
      -- third party (save_transaction applies the DGII tax).
      v_other := CASE WHEN v_other_last4 IS NOT NULL THEN public.ingest_find_account(p_user, v_other_last4, v_currency) END;
      -- Destination digits unknown: the beneficiary nickname ("cliente apap") may still say it is
      -- the user's own account (doc 06 §5.6). A nickname the user confirmed records on its own;
      -- a nickname that starts like the user's first name goes to review with a suggestion.
      IF v_other IS NULL AND nullif(p_event->>'counterpartyName', '') IS NOT NULL THEN
        SELECT b.account_id INTO v_other
        FROM public.beneficiary_aliases b JOIN public.accounts a ON a.id = b.account_id
        WHERE b.user_id = p_user AND b.nickname_key = public.normalize_nickname(p_event->>'counterpartyName')
          AND a.is_active AND a.currency::text = v_currency;
        IF v_other IS NULL AND public.nickname_is_own(p_user, p_event->>'counterpartyName') THEN
          v_suggest := public.nickname_bank_account(p_user, p_event->>'counterpartyName', v_currency);
          PERFORM public.app_error('ybank.own_account_to_confirm',
            format('La transferencia a "%s" parece ir a una cuenta tuya: confírmala', p_event->>'counterpartyName'),
            jsonb_build_object('nickname', p_event->>'counterpartyName',
                               'suggestedAccountId', v_suggest->>'accountId', 'bankName', v_suggest->>'bankName'),
            'check_violation');
        END IF;
      END IF;
      IF v_other IS NULL AND v_other_last4 IS NULL AND nullif(p_event->>'counterpartyName', '') IS NULL THEN
        PERFORM public.app_error('ybank.transfer_destination_unknown',
          'El correo no dice a dónde fue la transferencia: dinos si fue a una cuenta tuya o a un tercero',
          jsonb_build_object('sourceAccountId', v_account,
                             'sourceAccountName', (SELECT a.name FROM public.accounts a WHERE a.id = v_account))
            -- Where the user usually sends from this account: the inbox offers it first (§5.9).
            || coalesce(public.usual_own_destination(p_user, v_account), '{}'::jsonb),
          'check_violation');
      END IF;
      v_tx := jsonb_build_object('type', 'transfer', 'account_id', v_account, 'transfer_to_account_id', v_other,
                                 'payment_method', 'transfer', 'description', coalesce(v_label, 'Transferencia enviada'));
      IF v_other IS NOT NULL THEN
        -- The same transfer, already there (entered by hand)?
        SELECT t.id INTO v_match
        FROM public.transactions t
        WHERE t.user_id = p_user
          AND t.type IN ('transfer', 'payment')
          AND t.account_id = v_account
          AND t.transfer_to_account_id = v_other
          AND coalesce(t.target_amount, t.amount) = v_amount
          AND t.date BETWEEN v_date - 3 AND v_date + 3
          AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                          WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_out')
        ORDER BY abs(t.date - v_date), t.created_at
        LIMIT 1;
        IF v_match IS NOT NULL THEN
          PERFORM set_config('ybank.ingest_paired', 'on', true);
          RETURN v_match;
        END IF;
        -- The receiving bank's email came first and was recorded as income: turn it into this
        -- transfer instead of adding a second movement. Only incomes that came from such an email.
        SELECT t.id INTO v_match
        FROM public.transactions t
        JOIN public.inbound_emails e ON e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in'
        WHERE t.user_id = p_user
          AND t.type = 'income'
          AND t.account_id = v_other
          AND t.amount = v_amount
          -- Money does not arrive before it is sent: at most a day earlier (a notice at 23:59, the
          -- sending bank's email after midnight), not three.
          AND t.date BETWEEN v_date - 1 AND v_date + 3
          -- An email that says who sent it must look like the user (a Toke from someone else is not
          -- this transfer).
          AND (nullif(e.event->>'counterpartyName', '') IS NULL OR public.nickname_is_own(p_user, e.event->>'counterpartyName'))
        ORDER BY abs(t.date - v_date), t.created_at
        LIMIT 1;
        IF v_match IS NOT NULL THEN
          v_tx := v_tx || jsonb_build_object('id', v_match);
          PERFORM set_config('ybank.ingest_paired', 'on', true);
        END IF;
      END IF;
    WHEN 'card_payment' THEN
      v_other := public.ingest_find_account(p_user, v_other_last4, v_currency);
      IF v_other IS NULL AND v_other_last4 ~ '^\d{4}$' THEN
        -- The other side may hold another currency (a US$ card paid from a peso account).
        SELECT CASE WHEN count(*) = 1 THEN min(a.currency::text) END INTO v_other_currency
        FROM public.accounts a
        WHERE a.user_id = p_user AND a.is_active AND a.last_4_digits = v_other_last4;
        IF v_other_currency IS NOT NULL AND v_other_currency <> v_currency THEN
          PERFORM public.app_error('ybank.cross_currency_card_payment', format('Pago de tarjeta entre monedas (%s desde una cuenta en %s): confírmalo con la tasa del banco', v_currency, v_other_currency), jsonb_build_object('currency', v_currency, 'accountCurrency', v_other_currency), 'check_violation');
        END IF;
      END IF;
      IF v_other IS NULL THEN
        PERFORM public.app_error('ybank.counterparty_not_found', format('No encontramos la otra cuenta del pago (terminada en %s)', coalesce(v_other_last4, '(sin número)')), jsonb_build_object('last4', coalesce(v_other_last4, '(sin número)')), 'no_data_found');
      END IF;
      -- The email may come from the card (payment received) or from the bank account (payment sent).
      IF (SELECT a.type FROM public.accounts a WHERE a.id = v_account) = 'credit_card' THEN
        v_tx := jsonb_build_object('account_id', v_other, 'transfer_to_account_id', v_account);
      ELSE
        v_tx := jsonb_build_object('account_id', v_account, 'transfer_to_account_id', v_other);
      END IF;
      IF (SELECT a.type FROM public.accounts a WHERE a.id = (v_tx->>'transfer_to_account_id')::uuid) <> 'credit_card' THEN
        PERFORM public.app_error('ybank.card_payment_without_card', 'El pago de tarjeta no tiene una tarjeta de destino', '{}'::jsonb, 'check_violation');
      END IF;
      -- The same payment, written by hand or told by the other bank: both accounts and the amount
      -- agree, as in a transfer between own accounts. One already told from this side is another.
      SELECT t.id INTO v_match
      FROM public.transactions t
      WHERE t.user_id = p_user
        AND t.type IN ('transfer', 'payment')
        AND t.account_id = (v_tx->>'account_id')::uuid
        AND t.transfer_to_account_id = (v_tx->>'transfer_to_account_id')::uuid
        AND coalesce(t.target_amount, t.amount) = v_amount
        AND t.date BETWEEN v_date - 3 AND v_date + 3
        AND NOT EXISTS (
          SELECT 1 FROM public.inbound_emails e
          WHERE e.transaction_id = t.id
            AND CASE WHEN e.event->>'accountLast4' IS NOT NULL
                     THEN public.ingest_find_account(p_user, e.event->>'accountLast4', e.event->>'currency')
                     ELSE public.ingest_find_bank_account(p_user, e.event->>'bankId', e.event->>'currency') END = v_account)
      ORDER BY abs(t.date - v_date), t.created_at
      LIMIT 1;
      IF v_match IS NOT NULL THEN
        PERFORM set_config('ybank.ingest_paired', 'on', true);
        RETURN v_match;
      END IF;
      v_tx := v_tx || jsonb_build_object('type', 'transfer', 'payment_method', 'transfer', 'description', 'Pago de tarjeta');
    ELSE
      PERFORM public.app_error('ybank.event_not_recordable', format('Este tipo de aviso no se registra solo (%s)', coalesce(v_kind, 'sin tipo')), jsonb_build_object('eventType', coalesce(v_kind, 'sin tipo')), 'check_violation');
  END CASE;

  -- About to create a movement, and the same notice already has one: with no number, nothing tells a
  -- repeated email from a second equal movement. The person decides (doc 06 §5.11).
  IF NOT v_tx ? 'id' AND public.ingest_is_identical_notice(p_user, p_event) THEN
    PERFORM public.app_error('ybank.identical_notice', 'El banco ya había mandado este mismo aviso. Anótalo solo si es otro movimiento',
      '{}'::jsonb, 'check_violation');
  END IF;
  -- Or there is a movement like this one that no notice has claimed: written by hand, scheduled or
  -- imported. It may be a coincidence, so the person decides (doc 06 §5.12).
  IF NOT v_tx ? 'id' AND EXISTS (
    SELECT 1 FROM public.ingest_lookalikes(p_user, p_event, v_account) m
    WHERE m.how = 'same'
      -- A transfer between the person's accounts is not a purchase, a fee or a bill…
      AND (v_kind NOT IN ('purchase', 'fee', 'bill_payment') OR m.transfer_to_account_id IS NULL)
      -- …nor the same as one that goes somewhere else.
      AND (m.transfer_to_account_id IS NULL OR v_tx->>'transfer_to_account_id' IS NULL
           OR m.transfer_to_account_id = (v_tx->>'transfer_to_account_id')::uuid)
      AND (v_kind <> 'card_payment' OR m.account_id = (v_tx->>'account_id')::uuid)) THEN
    PERFORM public.app_error('ybank.alike_movement', 'Ya tienes un movimiento de este monto. Anótalo solo si es otro',
      '{}'::jsonb, 'check_violation');
  END IF;

  v_tx := v_tx || jsonb_build_object('amount', v_amount, 'date', v_date);

  -- Living ingest: a readable name, a category and tags (what the person taught, the RD merchant
  -- catalog, then a template). Never the amounts or the accounts.
  v_enrich := public.ingest_enrich(p_user, p_event, v_tx);
  v_tx := v_tx || jsonb_build_object('description', v_enrich->>'description')
               || CASE WHEN v_enrich->>'category_id' IS NOT NULL
                       THEN jsonb_build_object('category_id', v_enrich->>'category_id') ELSE '{}'::jsonb END;

  -- Act as the owner. Transaction-local, and rolled back with the caller's subtransaction on error.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  PERFORM set_config('ybank.match_key', coalesce(v_enrich->>'match_key', ''), true);
  v_id := public.save_transaction(v_tx);
  PERFORM set_config('ybank.match_key', '', true);
  -- Added to whatever tags the movement had (a paired income keeps its own).
  INSERT INTO public.transaction_tags (transaction_id, tag_id)
  SELECT v_id, t::uuid FROM jsonb_array_elements_text(coalesce(v_enrich->'tag_ids', '[]'::jsonb)) t
  ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_id;
END $function$;

REVOKE ALL ON FUNCTION public.ingest_lookalikes(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
