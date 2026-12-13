-- Deduplicación de transferencias entre cuentas propias en imports de statement.
--
-- Cuando una persona transfiere dinero entre sus propias cuentas (ej. Nómina → LAFISE), el
-- movimiento aparece en ambos estados de cuenta: débito en la cuenta origen y crédito en la
-- cuenta destino. Si importa ambos statements por separado, YBank puede crear dos
-- transacciones independientes que representan el mismo dinero. Estas funciones detectan esos
-- pares y permiten fusionarlos en una sola transferencia con transfer_kind = 'own_accounts'.
--
-- Todo el movimiento de saldos vive en la base de datos (triggers de saldo), nunca en
-- TypeScript. El UPDATE de keep y el DELETE de remove se ejecutan en la misma transacción;
-- los triggers deshacen el efecto de OLD y aplican el de NEW, dejando los saldos consistentes.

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
    -- Movimientos de salida (expense, o transfer sin destino vinculado) que no son ajustes
    SELECT t.id, t.account_id, a.name AS account_name, t.amount, t.date, a.currency,
           t.transfer_to_account_id
    FROM public.transactions t
    JOIN public.accounts a ON a.id = t.account_id
    WHERE t.user_id = p_user
      AND NOT t.is_balance_adjustment
      AND a.is_active
      AND a.type <> 'credit_card'
      AND (t.type = 'expense' OR (t.type = 'transfer' AND t.transfer_to_account_id IS NULL))
      -- Ya vinculada como transferencia propia: no es candidato
      AND t.transfer_kind IS DISTINCT FROM 'own_accounts'
  ),
  target_lines AS (
    -- Movimientos de entrada (income, o transfer con destino) que no son ajustes
    SELECT t.id, t.account_id, a.name AS account_name, t.amount, t.date, a.currency,
           t.transfer_to_account_id
    FROM public.transactions t
    JOIN public.accounts a ON a.id = t.account_id
    WHERE t.user_id = p_user
      AND NOT t.is_balance_adjustment
      AND a.is_active
      AND a.type <> 'credit_card'
      AND (t.type = 'income' OR (t.type = 'transfer' AND t.transfer_to_account_id IS NOT NULL))
      AND t.transfer_kind IS DISTINCT FROM 'own_accounts'
  ),
  candidates AS (
    SELECT
      s.id AS source_tx_id,
      s.account_id AS source_account,
      s.account_name AS source_account_name,
      round(s.amount, 2) AS amount,
      s.date AS source_date,
      t.id AS target_tx_id,
      t.account_id AS target_account,
      t.account_name AS target_account_name,
      t.date AS target_date,
      abs((s.date - t.date)) AS days_apart,
      s.currency
    FROM source_lines s
    JOIN target_lines t
      ON s.account_id <> t.account_id
     AND s.currency = t.currency
     AND round(s.amount, 2) = round(t.amount, 2)
     AND abs(s.date - t.date) <= 3
     -- Ninguna ya vinculada cruzadamente como transferencia propia
     AND NOT (s.transfer_to_account_id = t.account_id)
     AND NOT (t.transfer_to_account_id = s.account_id)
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
-- p_keep_id: la transacción que se conserva (se convierte en la transferencia)
-- p_remove_id: la transacción que se elimina (su efecto se revierte por el trigger de saldos)
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.merge_own_transfer_duplicate(p_keep_id uuid, p_remove_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_keep record;
  v_remove record;
  v_source_account uuid;
  v_target_account uuid;
  v_currency text;
BEGIN
  -- Ambas deben pertenecer al usuario autenticado
  SELECT t.id, t.account_id, t.type, t.amount, t.date, t.description,
         t.transfer_to_account_id, a.currency
  INTO v_keep
  FROM public.transactions t
  JOIN public.accounts a ON a.id = t.account_id
  WHERE t.id = p_keep_id AND t.user_id = v_user;

  IF v_keep.id IS NULL THEN
    PERFORM public.app_error('ybank.merge_duplicate_not_found',
      'La transacción a conservar no existe o no es tuya', jsonb_build_object('tx_id', p_keep_id), 'no_data_found');
  END IF;

  SELECT t.id, t.account_id, t.type, t.amount, t.date, t.description,
         t.transfer_to_account_id, a.currency
  INTO v_remove
  FROM public.transactions t
  JOIN public.accounts a ON a.id = t.account_id
  WHERE t.id = p_remove_id AND t.user_id = v_user;

  IF v_remove.id IS NULL THEN
    PERFORM public.app_error('ybank.merge_duplicate_not_found',
      'La transacción a eliminar no existe o no es tuya', jsonb_build_object('tx_id', p_remove_id), 'no_data_found');
  END IF;

  -- Cuentas distintas, misma moneda, ninguna tarjeta de crédito
  IF v_keep.account_id = v_remove.account_id THEN
    PERFORM public.app_error('ybank.merge_same_account',
      'No se puede fusionar una transacción consigo misma',
      jsonb_build_object('tx_id', p_keep_id), 'check_violation');
  END IF;

  IF v_keep.currency <> v_remove.currency THEN
    PERFORM public.app_error('ybank.merge_currency_mismatch',
      'Las cuentas deben tener la misma moneda',
      jsonb_build_object('keep_currency', v_keep.currency, 'remove_currency', v_remove.currency), 'check_violation');
  END IF;

  -- Determinar cuál es origen (salida) y cuál es destino (entrada)
  IF v_keep.type = 'expense' OR (v_keep.type = 'transfer' AND v_keep.transfer_to_account_id IS NULL) THEN
    v_source_account := v_keep.account_id;
    v_target_account := v_remove.account_id;
    v_currency := v_keep.currency;
  ELSIF v_remove.type = 'expense' OR (v_remove.type = 'transfer' AND v_remove.transfer_to_account_id IS NULL) THEN
    -- remove es la salida, keep es la entrada: las cuentas se invierten en el sentido lógico,
    -- pero keep sigue siendo la fila que se conserva en su cuenta original
    v_source_account := v_remove.account_id;
    v_target_account := v_keep.account_id;
    v_currency := v_remove.currency;
  ELSE
    PERFORM public.app_error('ybank.merge_not_own_transfer_pair',
      'No forman un par de transferencia propia válido (una debe ser salida, la otra entrada)',
      jsonb_build_object('keep_type', v_keep.type, 'remove_type', v_remove.type), 'check_violation');
  END IF;

  -- Los montos deben coincidir (redondeados a 2 decimales)
  IF round(v_keep.amount, 2) <> round(v_remove.amount, 2) THEN
    PERFORM public.app_error('ybank.merge_amount_mismatch',
      'Los montos no coinciden',
      jsonb_build_object('keep_amount', v_keep.amount, 'remove_amount', v_remove.amount), 'check_violation');
  END IF;

  -- Las fechas deben estar dentro de ±3 días (posting lag entre bancos)
  IF abs(v_keep.date - v_remove.date) > 3 THEN
    PERFORM public.app_error('ybank.merge_date_out_of_window',
      'Las fechas están fuera de la ventana de ±3 días',
      jsonb_build_object('keep_date', v_keep.date, 'remove_date', v_remove.date), 'check_violation');
  END IF;

  -- Ninguna ya vinculada cruzadamente como transferencia propia
  IF v_keep.transfer_to_account_id = v_target_account OR v_remove.transfer_to_account_id = v_source_account THEN
    PERFORM public.app_error('ybank.merge_already_linked',
      'Una de las transacciones ya está vinculada como transferencia propia',
      jsonb_build_object('keep_id', p_keep_id, 'remove_id', p_remove_id), 'check_violation');
  END IF;

  -- Actualizar keep: convertirse en transferencia propia.
  -- El trigger handle_transaction_before_changes:
  --   1. deshace el efecto de OLD (expense: suma monto a cuenta origen)
  --   2. clasifica como 'own_accounts' (destino no es tarjeta, no es cash)
  --   3. establece target_amount = amount (no hay exchange_rate, own_accounts está exento de impuesto)
  --   4. aplica el efecto de NEW (transfer: resta monto de origen, suma target_amount a destino)
  UPDATE public.transactions
  SET type = 'transfer',
      transfer_to_account_id = v_target_account,
      description = coalesce(nullif(trim(v_keep.description), ''), nullif(trim(v_remove.description), ''), 'Transferencia entre cuentas propias'),
      updated_at = now()
  WHERE id = p_keep_id;

  -- Eliminar remove: el trigger deshace su efecto (income: resta monto de cuenta destino)
  DELETE FROM public.transactions WHERE id = p_remove_id;

  RETURN p_keep_id;
END $function$;

REVOKE ALL ON FUNCTION public.merge_own_transfer_duplicate(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_own_transfer_duplicate(uuid, uuid) TO authenticated;
