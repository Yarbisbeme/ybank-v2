-- Deduplicación de transferencias entre cuentas propias en imports de statement.
--
-- Cuando una persona transfiere dinero entre sus propias cuentas (ej. Nómina → LAFISE), el
-- movimiento aparece en ambos estados de cuenta: débito en la cuenta origen y crédito en la
-- cuenta destino. Si importa ambos statements por separado, YBank puede crear dos
-- transacciones independientes que representan el mismo dinero. Estas funciones detectan esos
-- pares y permiten fusionarlos en una sola transferencia con transfer_kind = 'own_accounts'.
--
-- Todo el movimiento de saldos vive en la base de datos (triggers de saldo), nunca en
-- TypeScript. El UPDATE de la salida y el DELETE de la entrada se ejecutan en la misma
-- transacción; los triggers deshacen el efecto de OLD y aplican el de NEW, dejando los saldos
-- consistentes.
--
-- Qué cuenta como cada lado:
--   salida  = un gasto, o una transferencia sin cuenta destino (third_party, external_wallet):
--             el dinero dejó la cuenta y YBank no sabe a dónde fue.
--   entrada = un ingreso. Una transferencia con cuenta destino ya está vinculada: es una salida
--             de su cuenta, no una entrada, y nunca es candidata.
-- En una transferencia el monto de la fila incluye el impuesto (0.15 % / 0.20 %); el dinero que
-- llega al destino es target_amount, así que ese es el monto que se compara con la entrada.

-- -----------------------------------------------------------------
-- find_own_transfer_duplicates: pares de movimientos que parecen la misma transferencia propia
-- pero aún no están vinculados. Retorna todas las combinaciones válidas; cuando hay ambigüedad
-- (más de un candidato por lado), se asigna un candidate_group para que la persona elija.
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.find_own_transfer_duplicates(p_user uuid)
 RETURNS TABLE (
   out_candidate_group integer,
   out_source_tx_id uuid,
   out_source_account uuid,
   out_source_account_name text,
   out_target_tx_id uuid,
   out_target_account uuid,
   out_target_account_name text,
   out_amount numeric,
   out_source_date date,
   out_target_date date,
   out_days_apart integer,
   out_currency text
 )
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
BEGIN
  RETURN QUERY
  WITH source_lines AS (
    SELECT t.id, t.account_id, a.name AS account_name,
           round(CASE WHEN t.type = 'transfer' THEN coalesce(t.target_amount, t.amount) ELSE t.amount END, 2) AS amount,
           t.date, a.currency
    FROM public.transactions t
    JOIN public.accounts a ON a.id = t.account_id
    WHERE t.user_id = p_user
      AND NOT t.is_balance_adjustment
      AND a.is_active
      AND a.type <> 'credit_card'
      AND (t.type = 'expense' OR (t.type = 'transfer' AND t.transfer_to_account_id IS NULL))
  ),
  target_lines AS (
    SELECT t.id, t.account_id, a.name AS account_name, round(t.amount, 2) AS amount, t.date, a.currency
    FROM public.transactions t
    JOIN public.accounts a ON a.id = t.account_id
    WHERE t.user_id = p_user
      AND NOT t.is_balance_adjustment
      AND a.is_active
      AND a.type <> 'credit_card'
      AND t.type = 'income'
  ),
  candidates AS (
    SELECT
      s.id AS source_tx_id,
      s.account_id AS source_account,
      s.account_name AS source_account_name,
      s.amount,
      s.date AS source_date,
      t.id AS target_tx_id,
      t.account_id AS target_account,
      t.account_name AS target_account_name,
      t.date AS target_date,
      abs(s.date - t.date) AS days_apart,
      s.currency
    FROM source_lines s
    JOIN target_lines t
      ON s.account_id <> t.account_id
     AND s.currency = t.currency
     AND s.amount = t.amount
     AND abs(s.date - t.date) <= 3
  )
  SELECT
    -- candidate_group agrupa las filas que compiten por el mismo source:
    -- si un source tiene varios targets posibles, comparten grupo y la persona elige.
    dense_rank() OVER (ORDER BY source_tx_id)::integer AS out_candidate_group,
    source_tx_id AS out_source_tx_id,
    source_account AS out_source_account,
    source_account_name AS out_source_account_name,
    target_tx_id AS out_target_tx_id,
    target_account AS out_target_account,
    target_account_name AS out_target_account_name,
    amount AS out_amount,
    source_date AS out_source_date,
    target_date AS out_target_date,
    days_apart AS out_days_apart,
    currency::text AS out_currency
  FROM candidates
  ORDER BY out_candidate_group, source_date, target_date;
END $function$;

REVOKE ALL ON FUNCTION public.find_own_transfer_duplicates(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_own_transfer_duplicates(uuid) TO authenticated;

-- -----------------------------------------------------------------
-- merge_own_transfer_duplicate: fusiona un par detectado en una sola transferencia propia.
--
-- Recibe los dos movimientos en cualquier orden. La salida se conserva y se convierte en la
-- transferencia (vive en la cuenta origen y lleva lo que realmente salió, impuesto incluido);
-- la entrada se elimina y el trigger de saldos revierte su efecto. Devuelve el id que queda.
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.merge_own_transfer_duplicate(p_tx_id uuid, p_other_tx_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_a record;
  v_b record;
  v_out record;
  v_in record;
BEGIN
  -- Ambas deben pertenecer al usuario autenticado
  SELECT t.id, t.account_id, t.type, t.amount, t.target_amount, t.date, t.description,
         t.transfer_to_account_id, t.is_balance_adjustment, a.currency, a.type AS account_type, a.is_active
  INTO v_a
  FROM public.transactions t
  JOIN public.accounts a ON a.id = t.account_id
  WHERE t.id = p_tx_id AND t.user_id = v_user;

  IF v_a.id IS NULL THEN
    PERFORM public.app_error('ybank.merge_duplicate_not_found',
      'El movimiento no existe o no es tuyo', jsonb_build_object('tx_id', p_tx_id), 'no_data_found');
  END IF;

  SELECT t.id, t.account_id, t.type, t.amount, t.target_amount, t.date, t.description,
         t.transfer_to_account_id, t.is_balance_adjustment, a.currency, a.type AS account_type, a.is_active
  INTO v_b
  FROM public.transactions t
  JOIN public.accounts a ON a.id = t.account_id
  WHERE t.id = p_other_tx_id AND t.user_id = v_user;

  IF v_b.id IS NULL THEN
    PERFORM public.app_error('ybank.merge_duplicate_not_found',
      'El movimiento no existe o no es tuyo', jsonb_build_object('tx_id', p_other_tx_id), 'no_data_found');
  END IF;

  -- Una salida (gasto o transferencia sin destino) y una entrada (ingreso), en ese orden lógico
  IF (v_a.type = 'expense' OR (v_a.type = 'transfer' AND v_a.transfer_to_account_id IS NULL)) AND v_b.type = 'income' THEN
    v_out := v_a;
    v_in := v_b;
  ELSIF (v_b.type = 'expense' OR (v_b.type = 'transfer' AND v_b.transfer_to_account_id IS NULL)) AND v_a.type = 'income' THEN
    v_out := v_b;
    v_in := v_a;
  ELSE
    PERFORM public.app_error('ybank.merge_not_own_transfer_pair',
      'No forman un par de transferencia propia válido (una debe ser salida, la otra entrada)',
      jsonb_build_object('types', jsonb_build_array(v_a.type, v_b.type)), 'check_violation');
  END IF;

  IF v_out.account_id = v_in.account_id THEN
    PERFORM public.app_error('ybank.merge_same_account',
      'Los dos movimientos están en la misma cuenta',
      jsonb_build_object('account_id', v_out.account_id), 'check_violation');
  END IF;

  -- Mismas reglas que find_own_transfer_duplicates: nada de ajustes, tarjetas ni cuentas archivadas
  IF v_out.is_balance_adjustment OR v_in.is_balance_adjustment
     OR v_out.account_type = 'credit_card' OR v_in.account_type = 'credit_card'
     OR NOT v_out.is_active OR NOT v_in.is_active THEN
    PERFORM public.app_error('ybank.merge_not_own_transfer_pair',
      'Solo se fusionan movimientos de cuentas activas que no sean tarjetas ni ajustes de saldo',
      jsonb_build_object('source_tx', v_out.id, 'target_tx', v_in.id), 'check_violation');
  END IF;

  IF v_out.currency <> v_in.currency THEN
    PERFORM public.app_error('ybank.merge_currency_mismatch',
      'Las cuentas deben tener la misma moneda',
      jsonb_build_object('source_currency', v_out.currency, 'target_currency', v_in.currency), 'check_violation');
  END IF;

  -- Lo que llegó al destino debe ser lo que salió (sin el impuesto de la transferencia)
  IF round(CASE WHEN v_out.type = 'transfer' THEN coalesce(v_out.target_amount, v_out.amount) ELSE v_out.amount END, 2)
     <> round(v_in.amount, 2) THEN
    PERFORM public.app_error('ybank.merge_amount_mismatch',
      'Los montos no coinciden',
      jsonb_build_object('source_amount', v_out.amount, 'target_amount', v_in.amount), 'check_violation');
  END IF;

  -- Las fechas deben estar dentro de ±3 días (posting lag entre bancos)
  IF abs(v_out.date - v_in.date) > 3 THEN
    PERFORM public.app_error('ybank.merge_date_out_of_window',
      'Las fechas están fuera de la ventana de ±3 días',
      jsonb_build_object('source_date', v_out.date, 'target_date', v_in.date), 'check_violation');
  END IF;

  -- La salida se convierte en transferencia propia. El trigger handle_transaction_before_changes
  -- deshace el efecto de OLD, la clasifica como 'own_accounts' y aplica el de NEW. Un gasto pasa
  -- a transferencia con target_amount = amount (own_accounts está exenta de impuesto); una
  -- transferencia sin destino conserva su monto con impuesto y su target_amount.
  UPDATE public.transactions
  SET type = 'transfer',
      transfer_to_account_id = v_in.account_id,
      description = coalesce(nullif(trim(v_out.description), ''), nullif(trim(v_in.description), ''), 'Transferencia entre cuentas propias'),
      updated_at = now()
  WHERE id = v_out.id;

  -- La entrada sobra: el trigger resta su monto de la cuenta destino
  DELETE FROM public.transactions WHERE id = v_in.id;

  RETURN v_out.id;
END $function$;

REVOKE ALL ON FUNCTION public.merge_own_transfer_duplicate(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_own_transfer_duplicate(uuid, uuid) TO authenticated;
