-- §5.6 (doc 06): a transfer to one of the user's own accounts whose digits the app does not know.
-- The owner saves his own accounts as beneficiaries named "<first name> <bank>" ("cliente apap"),
-- and LAFISE's email says "a la cuenta … de cliente apap". So:
--   * a nickname the user already confirmed -> recorded as an own transfer (no DGII tax);
--   * a nickname with a word of >= 4 letters that starts the user's first name -> review, with
--     the account suggested when the nickname names a bank where the user has exactly one
--     account in that currency. Nothing is recorded until the user confirms (proposed, never
--     created or guessed); confirming teaches the nickname and the destination digits;
--   * anything else -> third party, as before.

-- Lowercase, no accents, words separated by single spaces ("Cliente  APAP!" -> "cliente apap").
CREATE FUNCTION public.normalize_nickname(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT nullif(btrim(regexp_replace(translate(lower(coalesce(p, '')), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]+', ' ', 'g')), '')
$$;

-- Beneficiary nicknames the user confirmed as their own accounts.
CREATE TABLE public.beneficiary_aliases (
  user_id      uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  nickname_key text NOT NULL CHECK (nickname_key = public.normalize_nickname(nickname_key)),
  account_id   uuid NOT NULL REFERENCES public.accounts (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, nickname_key)
);
ALTER TABLE public.beneficiary_aliases ENABLE ROW LEVEL SECURITY;
CREATE POLICY beneficiary_aliases_select_own ON public.beneficiary_aliases
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY beneficiary_aliases_delete_own ON public.beneficiary_aliases
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));
REVOKE INSERT, UPDATE ON public.beneficiary_aliases FROM anon, authenticated;

-- True when a word of the nickname (>= 4 letters) is the start of the user's first name:
-- "clien" or "cliente" for "Cliente"; never "clientela" (not a start of it) nor a surname alone.
CREATE FUNCTION public.nickname_is_own(p_user uuid, p_nickname text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles pr,
         LATERAL (SELECT split_part(public.normalize_nickname(pr.full_name), ' ', 1) AS first) f,
         LATERAL regexp_split_to_table(coalesce(public.normalize_nickname(p_nickname), ''), ' ') AS w(word)
    WHERE pr.id = p_user AND length(f.first) >= 4 AND length(w.word) >= 4
      AND f.first LIKE w.word || '%')
$$;

-- The account the nickname points to: it names exactly one bank (its adapter code, the start of
-- the code, or a word of its name) and the user has exactly one active account there in that
-- currency (a checking/savings account preferred over a card). {accountId, bankName} or NULL.
CREATE FUNCTION public.nickname_bank_account(p_user uuid, p_nickname text, p_currency text)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH words AS (
    SELECT w.word FROM regexp_split_to_table(coalesce(public.normalize_nickname(p_nickname), ''), ' ') AS w(word)
    WHERE length(w.word) >= 3
      AND w.word NOT IN ('banco', 'bank', 'cuenta', 'mi', 'mis', 'de', 'del', 'la', 'el', 'ahorro', 'ahorros',
                         'corriente', 'tarjeta', 'credito', 'debito', 'dolares', 'pesos', 'usd', 'dop', 'multiple')
  ),
  banks AS (
    SELECT DISTINCT i.id, i.name
    FROM public.institutions i, words
    WHERE i.bank_code = words.word
       OR (length(words.word) >= 4 AND i.bank_code LIKE words.word || '%')
       OR (' ' || coalesce(public.normalize_nickname(i.name), '') || ' ') LIKE '% ' || words.word || ' %'
  ),
  bank AS (SELECT * FROM banks WHERE (SELECT count(*) FROM banks) = 1),
  accounts AS (
    SELECT a.id, a.type FROM public.accounts a JOIN bank ON bank.id = a.institution_id
    WHERE a.user_id = p_user AND a.is_active AND a.currency::text = p_currency AND a.type <> 'cash'
  ),
  pick AS (
    SELECT CASE
      WHEN (SELECT count(*) FROM accounts WHERE type IN ('checking', 'savings')) = 1
        THEN (SELECT id FROM accounts WHERE type IN ('checking', 'savings'))
      WHEN (SELECT count(*) FROM accounts) = 1 THEN (SELECT id FROM accounts)
    END AS id
  )
  SELECT CASE WHEN (SELECT name FROM bank) IS NULL THEN NULL
              ELSE jsonb_build_object('accountId', (SELECT id FROM pick), 'bankName', (SELECT name FROM bank)) END
$$;

REVOKE ALL ON FUNCTION public.nickname_is_own(uuid, text), public.nickname_bank_account(uuid, text, text)
  FROM PUBLIC, anon, authenticated;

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
  v_label text;
  v_tx jsonb;
  v_id uuid;
BEGIN
  IF v_amount IS NULL OR v_amount <= 0 OR v_currency IS NULL OR v_date IS NULL THEN
    PERFORM public.app_error('ybank.event_incomplete', 'Evento incompleto', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_last4 IS NOT NULL THEN
    v_account := public.ingest_find_account(p_user, v_last4, v_currency);
    IF v_account IS NULL THEN
      PERFORM public.app_error('ybank.account_not_found_by_digits', format('No encontramos una cuenta %s terminada en %s', v_currency, v_last4), jsonb_build_object('currency', v_currency, 'last4', v_last4), 'no_data_found');
    END IF;
  ELSE
    -- The email does not name the account: the user's only checking/savings account at that bank.
    v_account := public.ingest_find_bank_account(p_user, p_event->>'bankId', v_currency);
    IF v_account IS NULL THEN
      PERFORM public.app_error('ybank.account_missing_in_email', format('El correo no dice la cuenta y no tienes una sola cuenta %s en este banco', v_currency), jsonb_build_object('currency', v_currency), 'no_data_found');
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
        AND t.date BETWEEN v_date - 3 AND v_date + 3
        AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                        WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in')
      ORDER BY abs(t.date - v_date), t.created_at
      LIMIT 1;
      IF v_match IS NOT NULL THEN
        PERFORM set_config('ybank.ingest_paired', 'on', true);
        RETURN v_match;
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
          AND t.date BETWEEN v_date - 3 AND v_date + 3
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
      v_tx := v_tx || jsonb_build_object('type', 'transfer', 'payment_method', 'transfer', 'description', 'Pago de tarjeta');
    ELSE
      PERFORM public.app_error('ybank.event_not_recordable', format('Este tipo de aviso no se registra solo (%s)', coalesce(v_kind, 'sin tipo')), jsonb_build_object('eventType', coalesce(v_kind, 'sin tipo')), 'check_violation');
  END CASE;

  v_tx := v_tx || jsonb_build_object('amount', v_amount, 'date', v_date);

  -- Act as the owner. Transaction-local, and rolled back with the caller's subtransaction on error.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  v_id := public.save_transaction(v_tx);
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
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
  v_id uuid;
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
  UPDATE public.inbound_emails SET status = p_status, transaction_id = p_transaction_id, processed_at = now()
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
    SELECT t.account_id, a.currency::text INTO v_account, v_account_currency
    FROM public.transactions t JOIN public.accounts a ON a.id = t.account_id
    WHERE t.id = p_transaction_id;
    IF v_account_currency = v_event->>'currency' THEN
      PERFORM public.ingest_learn_digits(v_user, v_account, v_event->>'accountLast4', 'learned');
    END IF;
  END IF;

  -- A transfer confirmed to one of the user's accounts teaches its beneficiary nickname and the
  -- destination digits (doc 06 §5.6), and reprocesses other emails waiting on that nickname.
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
      FOR v_id IN
        UPDATE public.inbound_emails e SET status = 'queued', attempts = 0, last_error = NULL
        WHERE e.user_id = v_user AND e.status = 'needs_review' AND e.reason_code = 'own_account_to_confirm'
          AND public.normalize_nickname(e.event->>'counterpartyName') = public.normalize_nickname(v_event->>'counterpartyName')
          AND e.event->>'currency' = v_dest_currency
        RETURNING e.id
      LOOP
        PERFORM pgmq.send('inbound_emails', jsonb_build_object('email_id', v_id));
      END LOOP;
    END IF;
  END IF;
END $function$;
