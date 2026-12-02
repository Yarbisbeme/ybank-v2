# Migraciones y pruebas

## Reglas

- **Un cambio de BD = una migración nueva** en `supabase/migrations/AAAAMMDDHHMMSS_<nombre>.sql`. Nunca editar una ya aplicada; nunca SQL en el dashboard.
- **Nombre y orden:** mira la última de `origin/dev` **y** las de PRs abiertos de otras sesiones; usa un timestamp mayor. Dos PRs con el mismo número chocan.
- **Encabezado con el porqué** (caso real, regla, doc), en inglés. Los comentarios explican decisiones, no narran.
- **Redefinir una función existente:** parte de su definición **viva** (`pg_get_functiondef`), no de la última migración que la tocó (otras pudieron cambiarla después). Patrón usado en el repo: un script genera la migración a partir del volcado, cambiando solo anclas exactas, y falla si un ancla no aparece una sola vez. Así no se pierde nada de lo que había.
- **Cambiar lo que devuelve una función** (`RETURNS TABLE`): `DROP FUNCTION` + `CREATE` con los **mismos** `REVOKE/GRANT`. Agregar un campo es aditivo para los clientes; quitar o renombrar exige una RPC nueva (`_v2`).
- **Funciones nuevas:** `SET search_path = ''`, nombres calificados (`public.`), `REVOKE ALL … FROM PUBLIC, anon` y `GRANT EXECUTE … TO authenticated` (o `service_role`) explícitos.
- **Tablas nuevas:** RLS + políticas por dueño; datos internos sin políticas (nadie las lee por la API).
- **Datos de referencia** (`institutions.bank_code`, `categories.key`): `UPDATE … FROM (VALUES …)` por id o nombre exacto, y lo mismo en `seed.sql`. Antes del release, contar en producción (solo lectura) que las filas existan con esos nombres.

## UPDATE sobre `transactions` (cuidado)

El trigger de saldos se dispara con **cualquier** `UPDATE`: deshace y vuelve a aplicar cada importe y
**reclasifica** las transferencias. En filas heredadas con nulos rompió saldos en producción
(incidente 2026-11-28, `20261128240000_balance_trigger_null_safe.sql`).
- Un relleno que **no** es dinero (por ejemplo `origin`): `ALTER TABLE … DISABLE TRIGGER trg_transactions_balance_before` (y `trg_transactions_set_updated_at`), el `UPDATE`, y `ENABLE` de nuevo, todo en la misma migración.
- Un cambio que **sí** es dinero: simular en datos como los de producción, contar las filas heredadas afectadas y medir antes y después.
- Verificación local de un relleno: hash de saldos, de `transfer_kind` + `updated_at`, y `account_balance_check()` antes y después: **idénticos**.

## Pruebas SQL (`supabase/tests/*.test.sql`)

Corren contra la BD **local**, cada archivo en una transacción que se revierte, y fallan con
`RAISE EXCEPTION 'FAIL …'`. `npm run test:sql` las corre todas (también en CI, job `e2e`).

```sql
BEGIN;
CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
-- Ayudantes SECURITY DEFINER para leer lo que el rol de prueba no ve (inbound_emails, saldos ajenos).
-- Usuarios y cuentas ficticios con UUID fijos propios del archivo (no reutilices los de otro test).
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000xx', 'xx@test.local');

-- Actuar como el usuario:
SELECT set_config('request.jwt.claims', '{"sub":"…","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;   -- … RESET ROLE;
-- Actuar como el pipeline: SET LOCAL ROLE service_role;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;
ROLLBACK;
```

Trampas conocidas:
- `ingest_record_event` **limpia** `request.jwt.claims` al terminar: vuelve a fijarla antes de actuar como usuario después de una ingesta.
- Leer `reason_params` **antes** de confirmar: al resolver un correo se borra su motivo.
- La BD local es **compartida** entre sesiones: no cuentes filas globales (`requeue_inbound_emails()` cuenta las de todos); si hace falta, borra al inicio de la transacción lo ajeno que estorba (`DELETE FROM public.market_rates`), se revierte al final. Los usuarios E2E viejos de tus worktrees (`audit+ybank-v2-<carpeta>-…`) se pueden borrar; los de otras sesiones no.
- `GRANT EXECUTE` de tus `pg_temp.*` a `authenticated` si los llamas con ese rol.
- Escenarios: un bloque por escenario (E1…En) con etiquetas que digan la regla ("E3 the tax is gone").

## Aplicar

1. **Local:** `docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 -q < supabase/migrations/<archivo>.sql` y registrar la versión en `supabase_migrations.schema_migrations` (o `npx supabase migration up`), luego `npm run test:sql` **completo**.
2. **Staging:** tras la fusión en `dev`: `migration list` → `db push --remote=xmnpqgcrinwuydamrshu --yes` → comprobar con una consulta de solo lectura. **Ojo:** `db push` aplica **todas** las pendientes de `dev`, también las de PRs que no sabías fusionados; mira `migration list` y toma la "foto" de antes si alguna toca `transactions`.
3. **Producción:** solo en el release, con autorización y medición (ver [infraestructura.md](infraestructura.md)).

## Tipos

`npm run db:types` genera desde el proyecto remoto; el generador local (`supabase gen types --local`) reformatea todo el archivo. Edita `src/shared/supabase/database.types.ts` a mano **solo** en lo que cambió (Row/Insert/Update de la tabla, `Args`/`Returns` de la función) para un diff limpio.

## Otras pruebas

- `npm test` (Vitest): TS puro, `ingestion-core` (golden de correos, purity: sin imports de Node/Next/Supabase y con extensión `.ts` para Deno).
- `npm run e2e` (Playwright, Supabase local): el spec `01` crea el usuario; los demás dependen de él. Otro puerto si 3100 está ocupado (`E2E_PORT`), nunca matar servidores ajenos. Mientras se itera: solo los specs afectados; la suite completa la corre CI.
