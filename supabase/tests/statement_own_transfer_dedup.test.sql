-- Deduplicación de transferencias entre cuentas propias en imports de statement.
-- Pruebas de find_own_transfer_duplicates y merge_own_transfer_duplicate.
-- Run against a LOCAL database only; rolled back. Fictitious data.
--
-- Cada caso usa su propio monto y mira solo sus filas (por id o por par de cuentas), para que
-- los movimientos de un caso no cambien el resultado de otro.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.diffs(p_user uuid) RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::integer FROM public.account_balance_check() c
  WHERE c.account_id IN (SELECT id FROM public.accounts WHERE user_id = p_user)
    AND c.difference <> 0
$$;

-- Pares detectados para una salida concreta
CREATE FUNCTION pg_temp.pairs_for(p_user uuid, p_source_tx uuid) RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::integer FROM public.find_own_transfer_duplicates(p_user) d WHERE d.out_source_tx_id = p_source_tx
$$;

-- Pares detectados que tocan un movimiento, sea como salida o como entrada
CREATE FUNCTION pg_temp.pairs_touching(p_user uuid, p_tx uuid) RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::integer FROM public.find_own_transfer_duplicates(p_user) d
  WHERE d.out_source_tx_id = p_tx OR d.out_target_tx_id = p_tx
$$;

CREATE FUNCTION pg_temp.balance(p_account uuid) RETURNS numeric LANGUAGE sql AS $$
  SELECT current_balance FROM public.accounts WHERE id = p_account
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000dd', 'dedup@test.local'),
  ('00000000-0000-0000-0000-0000000000ee', 'dedup-other@test.local');

INSERT INTO public.profiles (id, full_name) VALUES
  ('00000000-0000-0000-0000-0000000000dd', 'Cliente Dedup'),
  ('00000000-0000-0000-0000-0000000000ee', 'Otro Cliente')
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;

-- Cuentas del mismo usuario, diferentes bancos, todas activas, DOP
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits, created_at, is_active) VALUES
  ('dd000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000dd', (SELECT id FROM public.institutions WHERE bank_code = 'bhd'),
   'BHD Ahorro', 'savings', 'DOP', NULL, 50000, 50000, '0007', '2026-10-01 09:00-04', true),
  ('dd000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000dd', (SELECT id FROM public.institutions WHERE bank_code = 'popular'),
   'Popular Corriente', 'checking', 'DOP', NULL, 30000, 30000, '1123', '2026-10-01 09:00-04', true),
  ('dd000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000dd', (SELECT id FROM public.institutions WHERE bank_code = 'banreservas'),
   'Banreservas Ahorro', 'savings', 'DOP', NULL, 20000, 20000, '4456', '2026-10-01 09:00-04', true),
  ('dd000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000dd', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'),
   'LAFISE Ahorro', 'savings', 'DOP', NULL, 10000, 10000, '7788', '2026-10-01 09:00-04', true),
  ('dd000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000dd', (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'),
   'Scotiabank Ahorro', 'savings', 'DOP', NULL, 15000, 15000, '9900', '2026-10-01 09:00-04', true),
  ('dd000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000dd', (SELECT id FROM public.institutions WHERE bank_code = 'apap'),
   'APAP Ahorro', 'savings', 'DOP', NULL, 12000, 12000, '3344', '2026-10-01 09:00-04', true),
  ('dd000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-0000000000dd', (SELECT id FROM public.institutions WHERE bank_code = 'qik'),
   'Qik Ahorro', 'savings', 'DOP', NULL, 8000, 8000, '5566', '2026-10-01 09:00-04', true),
  -- Cuenta USD para prueba de moneda diferente
  ('dd000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-0000000000dd', (SELECT id FROM public.institutions WHERE bank_code = 'bhd'),
   'BHD USD', 'savings', 'USD', NULL, 1000, 1000, '0008', '2026-10-01 09:00-04', true),
  -- Tarjeta de crédito (excluida de deduplicación)
  ('dd000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000dd', (SELECT id FROM public.institutions WHERE bank_code = 'bhd'),
   'BHD Tarjeta', 'credit_card', 'DOP', 20000, 0, 0, '0009', '2026-10-01 09:00-04', true),
  -- Cuenta inactiva (excluida)
  ('dd000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000dd', (SELECT id FROM public.institutions WHERE bank_code = 'popular'),
   'Popular Inactiva', 'savings', 'DOP', NULL, 5000, 5000, '1124', '2026-10-01 09:00-04', false),
  -- Cuenta de otro usuario
  ('ee000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000ee', (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'),
   'Otra cuenta Scotiabank', 'savings', 'DOP', NULL, 5000, 5000, '7001', '2026-10-01 09:00-04', true);

-- Un ingreso de otro usuario, insertado antes de entrar como el usuario de la prueba (RLS)
INSERT INTO public.transactions (id, user_id, account_id, type, amount, description, date, is_balance_adjustment, payment_method)
VALUES ('ee000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000ee', 'ee000000-0000-0000-0000-000000000001',
        'income', 1200.00, 'Transferencia recibida', '2026-11-11', false, 'transfer');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000dd","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

CREATE FUNCTION pg_temp.expense(p_account uuid, p_amount numeric, p_date date, p_desc text) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.save_transaction(jsonb_build_object(
    'type', 'expense', 'account_id', p_account, 'amount', p_amount, 'date', p_date,
    'description', p_desc, 'payment_method', 'transfer'));
$$;

CREATE FUNCTION pg_temp.income(p_account uuid, p_amount numeric, p_date date, p_desc text) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.save_transaction(jsonb_build_object(
    'type', 'income', 'account_id', p_account, 'amount', p_amount, 'date', p_date,
    'description', p_desc, 'payment_method', 'transfer'));
$$;

-- Transferencia sin cuenta destino (a terceros): paga el impuesto de transferencias
CREATE FUNCTION pg_temp.third_party(p_account uuid, p_amount numeric, p_date date, p_desc text) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.save_transaction(jsonb_build_object(
    'type', 'transfer', 'account_id', p_account, 'amount', p_amount, 'date', p_date,
    'description', p_desc, 'payment_method', 'transfer'));
$$;

DO $$
DECLARE
  v_user uuid := '00000000-0000-0000-0000-0000000000dd';
  v_bhd uuid := 'dd000000-0000-0000-0000-000000000001';
  v_popular uuid := 'dd000000-0000-0000-0000-000000000002';
  v_banreservas uuid := 'dd000000-0000-0000-0000-000000000003';
  v_lafise uuid := 'dd000000-0000-0000-0000-000000000004';
  v_scotiabank uuid := 'dd000000-0000-0000-0000-000000000005';
  v_apap uuid := 'dd000000-0000-0000-0000-000000000006';
  v_qik uuid := 'dd000000-0000-0000-0000-000000000007';
  v_bhd_usd uuid := 'dd000000-0000-0000-0000-000000000008';
  v_tarjeta uuid := 'dd000000-0000-0000-0000-000000000009';
  v_inactiva uuid := 'dd000000-0000-0000-0000-000000000010';
  v_tx uuid;
  v_tx2 uuid;
  v_in uuid;
  v_kept uuid;
  v_before numeric;
  v_err text;
BEGIN
  -----------------------------------------------------------------
  -- CU01: Detección básica cross-banco (BHD → Popular) y merge
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_bhd, 1001.00, '2026-11-10', 'Transferencia a Popular');
  v_in := pg_temp.income(v_popular, 1001.00, '2026-11-11', 'Transferencia recibida de BHD');

  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 1, 'CU01 detecta un par BHD → Popular');
  PERFORM pg_temp.eq((SELECT d.out_target_tx_id FROM public.find_own_transfer_duplicates(v_user) d WHERE d.out_source_tx_id = v_tx), v_in, 'CU01 el par apunta al ingreso de Popular');

  v_kept := public.merge_own_transfer_duplicate(v_tx, v_in);
  PERFORM pg_temp.eq(v_kept, v_tx, 'CU01 merge conserva la salida');
  PERFORM pg_temp.eq(pg_temp.diffs(v_user), 0, 'CU01 balances consistent after merge');
  PERFORM pg_temp.eq(pg_temp.balance(v_bhd), 48999.00::numeric, 'CU01 BHD baja 1,001 una sola vez');
  PERFORM pg_temp.eq(pg_temp.balance(v_popular), 31001.00::numeric, 'CU01 Popular sube 1,001 una sola vez');

  -----------------------------------------------------------------
  -- CU02: Montos diferentes (no son el mismo movimiento)
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_banreservas, 1002.00, '2026-11-10', 'Transferencia');
  PERFORM pg_temp.income(v_lafise, 1002.50, '2026-11-11', 'Transferencia recibida');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 0, 'CU02 no detecta duplicado con montos diferentes');

  -----------------------------------------------------------------
  -- CU03: Fechas fuera de ventana ±3 días (y el borde de 3 días sí entra)
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_scotiabank, 1003.00, '2026-11-01', 'Transferencia');
  PERFORM pg_temp.income(v_apap, 1003.00, '2026-11-05', 'Transferencia recibida');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 0, 'CU03 no detecta duplicado a 4 días');

  v_tx := pg_temp.expense(v_scotiabank, 1103.00, '2026-11-01', 'Transferencia');
  PERFORM pg_temp.income(v_apap, 1103.00, '2026-11-04', 'Transferencia recibida');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 1, 'CU03 sí detecta el par a 3 días');

  -----------------------------------------------------------------
  -- CU04: Cuenta destino es tarjeta de crédito (excluida)
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_qik, 1004.00, '2026-11-10', 'Transferencia');
  PERFORM pg_temp.income(v_tarjeta, 1004.00, '2026-11-11', 'Pago a tarjeta');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 0, 'CU04 no detecta duplicado con tarjeta de crédito como destino');

  -----------------------------------------------------------------
  -- CU05: Cuenta origen inactiva (excluida)
  -----------------------------------------------------------------
  -- save_transaction no escribe en una cuenta archivada: se inserta directo
  INSERT INTO public.transactions (user_id, account_id, type, amount, description, date, payment_method)
  VALUES (v_user, v_inactiva, 'expense', 1005.00, 'Transferencia', '2026-11-10', 'transfer') RETURNING id INTO v_tx;
  v_in := pg_temp.income(v_bhd, 1005.00, '2026-11-11', 'Transferencia recibida');
  PERFORM pg_temp.eq(pg_temp.pairs_touching(v_user, v_in), 0, 'CU05 no detecta duplicado con cuenta origen inactiva');

  -----------------------------------------------------------------
  -- CU06: Diferentes monedas (DOP vs USD)
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_bhd, 1006.00, '2026-11-10', 'Transferencia');
  PERFORM pg_temp.income(v_bhd_usd, 1006.00, '2026-11-11', 'Transferencia recibida');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 0, 'CU06 no detecta duplicado con monedas diferentes');

  -----------------------------------------------------------------
  -- CU07: Una transferencia propia ya vinculada no es candidata
  -----------------------------------------------------------------
  v_tx := public.save_transaction(jsonb_build_object(
    'type', 'transfer', 'account_id', v_lafise, 'transfer_to_account_id', v_popular,
    'amount', 1007.00, 'date', '2026-11-10', 'description', 'Transferencia', 'payment_method', 'transfer'));
  v_in := pg_temp.income(v_banreservas, 1007.00, '2026-11-11', 'Transferencia recibida');
  PERFORM pg_temp.eq(pg_temp.pairs_touching(v_user, v_tx), 0, 'CU07 no detecta duplicados ya vinculados');
  PERFORM pg_temp.eq(pg_temp.pairs_touching(v_user, v_in), 0, 'CU07 una transferencia con destino no es entrada de su cuenta');

  -----------------------------------------------------------------
  -- CU08: Ajuste de saldo (is_balance_adjustment) excluido
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_banreservas, 1008.00, '2026-11-10', 'Transferencia');
  INSERT INTO public.transactions (user_id, account_id, type, amount, description, date, is_balance_adjustment, payment_method)
  VALUES (v_user, v_popular, 'income', 1008.00, 'Ajuste', '2026-11-11', true, 'other');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 0, 'CU08 no detecta duplicado con ajuste de saldo');

  -----------------------------------------------------------------
  -- CU10: Múltiples candidatos (ambigüedad, no auto-merge)
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_popular, 1010.00, '2026-11-12', 'Transferencia');
  PERFORM pg_temp.income(v_bhd, 1010.00, '2026-11-12', 'Transferencia recibida');
  PERFORM pg_temp.income(v_banreservas, 1010.00, '2026-11-13', 'Transferencia recibida');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 2, 'CU10 detecta dos candidatos para un mismo expense');
  PERFORM pg_temp.eq((SELECT count(DISTINCT d.out_candidate_group)::integer FROM public.find_own_transfer_duplicates(v_user) d WHERE d.out_source_tx_id = v_tx), 1, 'CU10 los dos candidatos comparten grupo');

  -----------------------------------------------------------------
  -- CU11: Cuenta destino inactiva no detectada
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_popular, 1011.00, '2026-11-12', 'Transferencia entre cuentas');
  INSERT INTO public.transactions (user_id, account_id, type, amount, description, date, payment_method)
  VALUES (v_user, v_inactiva, 'income', 1011.00, 'Transferencia recibida', '2026-11-12', 'transfer');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 0, 'CU11 cuenta destino inactiva no detectada');

  -----------------------------------------------------------------
  -- CU12: Usuarios distintos (el ingreso de 1,200 es de otro usuario)
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_scotiabank, 1200.00, '2026-11-10', 'Transferencia');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 0, 'CU12 no detecta duplicados entre usuarios distintos');
  PERFORM pg_temp.eq((SELECT count(*)::integer FROM public.find_own_transfer_duplicates('00000000-0000-0000-0000-0000000000ee')), 0, 'CU12 no ve los movimientos de otro usuario');

  -----------------------------------------------------------------
  -- CU13: Mismo monto, misma fecha, misma dirección (dos débitos)
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_bhd, 1013.00, '2026-11-10', 'Transferencia');
  v_tx2 := pg_temp.expense(v_popular, 1013.00, '2026-11-10', 'Transferencia');
  PERFORM pg_temp.eq(pg_temp.pairs_touching(v_user, v_tx) + pg_temp.pairs_touching(v_user, v_tx2), 0, 'CU13 dos débitos no forman par (misma dirección)');

  -----------------------------------------------------------------
  -- CU14: Un pago a tarjeta (transferencia con destino) no es candidato
  -----------------------------------------------------------------
  v_tx := public.save_transaction(jsonb_build_object(
    'type', 'transfer', 'account_id', v_lafise, 'transfer_to_account_id', v_tarjeta,
    'amount', 1014.00, 'date', '2026-11-10', 'description', 'Pago tarjeta', 'payment_method', 'transfer'));
  v_tx2 := pg_temp.expense(v_qik, 1014.00, '2026-11-10', 'Transferencia');
  PERFORM pg_temp.eq(pg_temp.pairs_touching(v_user, v_tx) + pg_temp.pairs_for(v_user, v_tx2), 0, 'CU14 un pago a tarjeta no se toma como entrada');

  -----------------------------------------------------------------
  -- CU15: Merge exitoso y consistencia de saldos
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_apap, 1015.00, '2026-11-15', 'Transferencia a Qik');
  v_in := pg_temp.income(v_qik, 1015.00, '2026-11-15', 'Transferencia recibida de APAP');

  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 1, 'CU15 par detectado');
  PERFORM pg_temp.eq(public.merge_own_transfer_duplicate(v_tx, v_in), v_tx, 'CU15 merge exitoso');
  PERFORM pg_temp.eq(pg_temp.diffs(v_user), 0, 'CU15 balances consistent after merge');
  PERFORM pg_temp.eq((SELECT count(*)::integer FROM public.transactions WHERE id = v_tx AND type = 'transfer' AND transfer_kind = 'own_accounts' AND transfer_to_account_id = v_qik), 1, 'CU15 la transacción conservada es transfer own_accounts hacia Qik');
  PERFORM pg_temp.eq((SELECT count(*)::integer FROM public.transactions WHERE id = v_in), 0, 'CU15 el ingreso duplicado se borra');

  -----------------------------------------------------------------
  -- CU16: Re-detección después de merge (idempotencia)
  -----------------------------------------------------------------
  PERFORM pg_temp.eq(pg_temp.pairs_touching(v_user, v_tx), 0, 'CU16 no reaparece el par después del merge');

  -----------------------------------------------------------------
  -- CU20: Transferencia entre cuentas de distinto tipo (checking → savings)
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_popular, 1020.00, '2026-11-16', 'Transferencia a ahorro');
  PERFORM pg_temp.income(v_bhd, 1020.00, '2026-11-16', 'Transferencia recibida');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 1, 'CU20 detecta checking → savings');

  -----------------------------------------------------------------
  -- CU21: Dos débitos iguales en origen, un crédito en destino (ambigüedad)
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_bhd, 1021.00, '2026-11-20', 'Transferencia');
  PERFORM pg_temp.expense(v_bhd, 1021.00, '2026-11-20', 'Transferencia');
  PERFORM pg_temp.income(v_popular, 1021.00, '2026-11-21', 'Transferencia recibida');
  PERFORM pg_temp.eq((SELECT count(*)::integer FROM public.find_own_transfer_duplicates(v_user) d WHERE d.out_amount = 1021.00), 2, 'CU21 detecta dos candidatos (dos débitos, un crédito)');

  -----------------------------------------------------------------
  -- CU22: Un débito en origen, dos créditos iguales en destino (ambigüedad)
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_banreservas, 1022.00, '2026-11-22', 'Transferencia');
  PERFORM pg_temp.income(v_lafise, 1022.00, '2026-11-22', 'Transferencia recibida');
  PERFORM pg_temp.income(v_lafise, 1022.00, '2026-11-23', 'Transferencia recibida');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 2, 'CU22 detecta dos candidatos (un débito, dos créditos)');

  -----------------------------------------------------------------
  -- CU23: Dos débitos y dos créditos (combinatorio 2×2)
  -----------------------------------------------------------------
  PERFORM pg_temp.expense(v_scotiabank, 1023.00, '2026-11-25', 'Transferencia');
  PERFORM pg_temp.expense(v_scotiabank, 1023.00, '2026-11-26', 'Transferencia');
  PERFORM pg_temp.income(v_apap, 1023.00, '2026-11-26', 'Transferencia recibida');
  PERFORM pg_temp.income(v_apap, 1023.00, '2026-11-27', 'Transferencia recibida');
  PERFORM pg_temp.eq((SELECT count(*)::integer FROM public.find_own_transfer_duplicates(v_user) d WHERE d.out_amount = 1023.00), 4, 'CU23 detecta hasta 4 combinaciones (2×2)');

  -----------------------------------------------------------------
  -- CU29: El merge acepta el par en cualquier orden y siempre conserva la salida
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_lafise, 1029.00, '2026-11-18', 'Transferencia a APAP');
  v_in := pg_temp.income(v_apap, 1029.00, '2026-11-19', 'Transferencia recibida de LAFISE');
  PERFORM pg_temp.eq(public.merge_own_transfer_duplicate(v_in, v_tx), v_tx, 'CU29 merge con el ingreso primero conserva la salida');
  PERFORM pg_temp.eq((SELECT count(*)::integer FROM public.transactions WHERE id = v_tx AND account_id = v_lafise AND transfer_to_account_id = v_apap AND transfer_kind = 'own_accounts'), 1, 'CU29 la transferencia va de LAFISE a APAP');
  PERFORM pg_temp.eq(pg_temp.diffs(v_user), 0, 'CU29 balances consistent after merge');

  -----------------------------------------------------------------
  -- CU30: El merge rechaza un par que no es salida + entrada
  -----------------------------------------------------------------
  v_tx := pg_temp.expense(v_bhd, 1030.00, '2026-11-18', 'Transferencia');
  v_tx2 := pg_temp.expense(v_popular, 1030.00, '2026-11-18', 'Transferencia');
  BEGIN
    PERFORM public.merge_own_transfer_duplicate(v_tx, v_tx2);
    v_err := 'none';
  EXCEPTION WHEN check_violation THEN v_err := 'check_violation';
  END;
  PERFORM pg_temp.eq(v_err, 'check_violation', 'CU30 dos gastos no se fusionan');

  v_in := pg_temp.income(v_popular, 1031.00, '2026-11-18', 'Transferencia recibida');
  v_tx := pg_temp.expense(v_bhd, 1031.00, '2026-11-25', 'Transferencia');
  BEGIN
    PERFORM public.merge_own_transfer_duplicate(v_tx, v_in);
    v_err := 'none';
  EXCEPTION WHEN check_violation THEN v_err := 'check_violation';
  END;
  PERFORM pg_temp.eq(v_err, 'check_violation', 'CU30 fuera de la ventana de días no se fusiona');

  -----------------------------------------------------------------
  -- CU31: Transferencia a terceros con impuesto: se compara lo que llegó, no lo que salió
  -----------------------------------------------------------------
  v_tx := pg_temp.third_party(v_bhd, 1032.00, '2026-11-20', 'Transferencia a Banreservas');
  v_in := pg_temp.income(v_banreservas, 1032.00, '2026-11-21', 'Transferencia recibida');
  PERFORM pg_temp.eq((SELECT amount > target_amount FROM public.transactions WHERE id = v_tx), true, 'CU31 la salida incluye el impuesto');
  PERFORM pg_temp.eq(pg_temp.pairs_for(v_user, v_tx), 1, 'CU31 detecta el par por el monto que llegó');

  v_before := pg_temp.balance(v_bhd);
  PERFORM pg_temp.eq(public.merge_own_transfer_duplicate(v_tx, v_in), v_tx, 'CU31 merge conserva la transferencia');
  PERFORM pg_temp.eq(pg_temp.balance(v_bhd), v_before, 'CU31 BHD no cambia: lo que salió ya estaba descontado');
  PERFORM pg_temp.eq((SELECT transfer_kind FROM public.transactions WHERE id = v_tx), 'own_accounts', 'CU31 queda como transferencia propia');
  PERFORM pg_temp.eq(pg_temp.diffs(v_user), 0, 'CU31 balances consistent after merge');
END $$;

ROLLBACK;
