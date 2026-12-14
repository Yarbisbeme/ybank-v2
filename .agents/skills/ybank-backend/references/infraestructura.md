# Infraestructura, entornos y despliegue

Fuente: `docs/arquitectura/05-INFRAESTRUCTURA-GRATUITA.md` y `08-FLUJO-DE-TRABAJO.md`. Aquí el estado
operativo y los comandos. **Nunca** valores de secretos: solo sus nombres.

## Entornos

| Entorno | Web | Supabase (ref) | Rama | Quién aplica |
|---|---|---|---|---|
| Local | `localhost:3000` (`npm run dev`), E2E en `:3100` | contenedor `supabase_db_ybank-v2` (`npx supabase start`) | worktree propio | el agente |
| Staging | `staging.ybankapp.com` | `ybank-staging` · `xmnpqgcrinwuydamrshu` | `dev` | el agente, tras cada fusión |
| Producción | `ybankapp.com` | `YbankTest` · `cizbokgdcvvapncempdu` | `main` | el agente **solo con autorización** en el release |

**Producción tiene datos reales** del dueño y de otros usuarios (desde el reinicio del 2026-12-07, ver [decisiones.md](decisiones.md)). Trátala como tal: solo lectura y agregados salvo autorización.

Flujo: `feature/*` → PR a `dev` (staging) → PR de release `dev` → `main` (producción). `hotfix/*` directo a `main` solo con producción rota.

## Servicios ($0)

| Pieza | Servicio | Notas |
|---|---|---|
| BD, Auth, API, Storage | Supabase Free | 500 MB BD, 5 GB/mes egress, 2 proyectos activos, sin backups automáticos |
| Lógica con red/CPU | Supabase Edge Functions (Deno 2) | `receive-email`, `process-emails`, `statement-attachment` (entrega a su dueño el PDF de un estado de cuenta llegado por correo; comprueba el token del usuario). Con `--no-verify-jwt` (ver `supabase/config.jsonc`); **las despliega la CI** |
| Tareas programadas | pg_cron + pg_net | `ingestion-process-emails` (cada minuto), `market-rate-refresh` (cada 10 min) |
| Cola | pgmq (`inbound_emails`) | durable, con *visibility timeout* |
| Correo entrante | Cloudflare Email Routing + Email Worker `workers/email-ingest` | el Worker **no parsea** (10 ms de CPU): firma HMAC y reenvía |
| Web | Vercel Hobby | variables por entorno, `NEXT_PUBLIC_*` son públicas |
| CI | GitHub Actions | `verify` (typecheck, lint, test, build) y `e2e` (Supabase local, `test:sql`, Playwright); `deploy functions` (push a `dev` → staging, a `main` → producción, si cambió `supabase/functions/**` o `src/features/ingestion/core/**`; necesita el secreto `SUPABASE_ACCESS_TOKEN` del repo) |
| Tasa USD/DOP | open.er-api.com | leída por la BD (`refresh_market_rate`), nunca por la app |

## Correo entrante (Cloudflare)

- Dominio `ybankapp.com`. Cada usuario tiene un alias de 12 caracteres (`my_ingestion_address()`): `<alias>@ybankapp.com`.
- Workers: `ybank-email-ingest-staging` y `ybank-email-ingest-production` (`wrangler.jsonc`, `--env staging|production`; `RECEIVE_URL` apunta a `receive-email` de cada proyecto).
- **Enrutamiento actual (decisión del dueño, 2026-12-08):** el *catch-all* va a **producción** (cualquier usuario nuevo funciona ahí). Una regla propia ("staging: owner alias") envía **solo el alias de staging del dueño** al Worker de staging; si ese alias cambia, se actualiza la regla. El *catch-all* lo cambia el dueño en el dashboard (`wrangler email routing rules update … catch-all` no acepta acción *worker*). Ver: `npx wrangler email routing rules list ybankapp.com`.
- Tras el reinicio de producción, el alias de producción del dueño se crea de nuevo (son aleatorios) cuando vuelva a entrar con Google; con el *catch-all* en producción no necesita regla propia.
- **El Worker se despliega a mano**, en cada entorno y con autorización: fusionar no lo despliega. Antes de afirmar qué versión corre, compruébalo con `wrangler deployments status` (ver Comandos); no copies aquí el estado del día, que caduca (va en el tablero del buzón).
- **Correos de más de 5 MB:** el Worker envía solo los encabezados, marcados, y queda un aviso en el Buzón (`email_too_large`, doc 06 §3.2, O1–O4). En un entorno con un Worker anterior a #288, siguen rebotando.
- Un alias desconocido rebota a propósito (`404` → `setReject`): el remitente se entera.

## Secretos (solo nombres; se generan y guardan sin imprimirlos)

| Dónde | Nombre | Para qué |
|---|---|---|
| Secretos de Edge Functions (cada proyecto) | `INGEST_WEBHOOK_SECRET` | HMAC entre el Worker y `receive-email` |
| | `INGEST_CRON_SECRET` | el cron autoriza `process-emails` |
| Secreto del Worker (cada env) | `INGEST_WEBHOOK_SECRET` | el mismo valor que el de su proyecto |
| Vault de cada proyecto | `ingest_process_url`, `ingest_cron_secret` | `ingestion_tick()` llama a `process-emails`; sin ellos no hace nada |
| Vercel | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (públicas; la última es el cliente OAuth del proveedor Google de Supabase, el mismo en staging y producción, y debe tener cada dominio en sus orígenes de JavaScript); `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `TOKEN_ENCRYPTION_KEY`… (secretas) | leídas solo vía `src/shared/config/env.ts` |

Cabeceras del webhook: `x-ybank-signature`, `x-ybank-timestamp`, `x-ybank-recipient`.

## Comandos

```bash
# Local
npx supabase start                       # BD local (compartida entre sesiones: no hagas db reset si otra corre pruebas)
npm run test:sql                         # todas las pruebas SQL contra local
docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/<x>.test.sql

# Staging (tras fusionar en dev)
npx supabase migration list --remote=xmnpqgcrinwuydamrshu
npx supabase db push --remote=xmnpqgcrinwuydamrshu --yes
# Edge Functions: NO a mano. Las despliega la CI al fusionar; comprueba que "deploy functions" quedó en verde.
# Solo si el dueño lo pide (p. ej. la CI falló por falta del token): workflow_dispatch del mismo workflow.
npx supabase db query --remote=xmnpqgcrinwuydamrshu --read-only "select …" -o table

# Producción (solo release autorizado)
npx supabase db query --remote=cizbokgdcvvapncempdu --read-only "…"     # medir antes
npx supabase db push --remote=cizbokgdcvvapncempdu --yes                  # aplicar
# medir después y comparar (conteos, hashes, account_balance_check)

# Worker
npx wrangler deployments status --config workers/email-ingest/wrangler.jsonc --env staging   # qué versión corre
npx wrangler deploy --config workers/email-ingest/wrangler.jsonc --env staging
```

- `--yes` en un comando remoto: el CLI pide consentimiento en modo agente. Usarlo **solo** para lo ya acordado (staging tras fusión; producción con autorización explícita).
- `gh` en Windows: `"/c/Program Files/GitHub CLI/gh.exe"` si no está en el PATH de Git Bash.
- Leer un `.eml` crudo de Storage (diagnóstico de un caso real): API de Storage con la clave de servicio obtenida por `npx supabase projects api-keys`, sin imprimirla; el archivo va a una carpeta temporal y **nunca** al repo.

## Release `dev` → `main` (resumen; doc 08 §4)

0. **Sincronizar `main` primero:** fusionar `main` en `dev` por un PR (el check estricto deja el release "behind" si `main` tiene commits que `dev` no tiene, p. ej. un hotfix).
1. PR de release con la lista de PRs y **migraciones pendientes en producción** (`migration list`).
2. Pedir autorización al dueño nombrando cada migración.
3. Medir producción antes: conteos por tabla, `account_balance_check()` (diferencias = 0), hash de saldos (`md5(string_agg(id||':'||current_balance …))`). Si alguna migración hace `UPDATE` sobre `transactions`, contar primero las filas heredadas que tocaría.
4. `db push` a producción; desplegar funciones si cambiaron; medir después: deben coincidir (salvo lo que la migración cambia a propósito, explicado).
5. Reportar solo conteos y "idénticos": **nunca montos** de producción en PRs, commits o docs.
6. Las Edge Functions de producción las despliega la CI al fusionar en `main`: comprobar que quedó en verde.

**Tras el reinicio (2026-12-07):** el dueño volvió a entrar en producción y cargó sus datos él mismo (confirmado 2026-12-09); **no se migra nada desde staging** (duplicaría sus datos).
