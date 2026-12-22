# AGENTS.md — Reglas para agentes de IA en YBank

Este archivo es para cualquier agente que trabaje en el repo (Claude Code, Antigravity, Cursor, Copilot…). Si algo de aquí choca con una instrucción puntual del dueño, manda la del dueño. Si choca con tu costumbre, manda este archivo.

Las decisiones de arquitectura están en [`docs/arquitectura/`](docs/arquitectura/), numeradas del 00 al 09. **Léelas antes de proponer cambios de estructura.**

Dos skills resumen cómo trabajar en cada lado:
- **Backend** (BD, migraciones, RPC, RLS, ingesta, entornos, despliegue): [`.agents/skills/ybank-backend/`](.agents/skills/ybank-backend/SKILL.md).
- **Interfaz** (diseño, UI/UX, movimiento): [`.agents/skills/ybank-design/`](.agents/skills/ybank-design/SKILL.md) (ver §10).

Las skills viven en `.agents/skills/`, la fuente común de todos los agentes. **Están en el repo**: se cambian en una rama con su PR hacia `dev`, como el código, y sin secretos ni datos reales (§8). Todos los agentes usan la misma carpeta: avisa en el buzón antes de editarlas y no las edites en la copia principal. El resto de `.agents/` y `.claude/` sigue siendo local.

---

## 1. Qué es YBank

App de finanzas personales **sin fines de lucro** (el dueño y sus amigos), pública como proyecto de portfolio. Registra cuentas y transacciones en DOP/USD; la entrada principal es la ingesta automática de correos bancarios (doc 06).

- **Stack:** Next.js 16 (App Router), React 19, TypeScript, Supabase (Postgres + Auth + RLS + Storage), TanStack Query (persistido en IndexedDB), Zustand, Zod 4, Tailwind 4, Vitest, Playwright.
- **Costo de infraestructura: $0.** No agregues servicios pagos (doc 05).
- **Habrá apps móviles:** la lógica de negocio no puede vivir en un frontend (doc 04).

## 2. Regla número uno: verificar, no afirmar

Gran parte del código existente **funciona a medias**. Nada de lo que ya existe se da por bueno porque tenga un nombre sugerente, salga en un `grep`, lo diga un comentario o un documento viejo.

- Para afirmar que algo funciona: **ejecútalo** (test, build, consulta a la BD, la app corriendo).
- Al reportar, distingue ✅ verificado (y cómo) de ❓ no verificado.
- Los documentos de `docs/` fuera de `docs/arquitectura/` son **hipótesis**, no hechos.
- El estado verificado de cada flujo está en [`docs/arquitectura/07-AUDITORIA-FUNCIONAL.md`](docs/arquitectura/07-AUDITORIA-FUNCIONAL.md).

## 3. Flujo de trabajo (doc 08)

```
feature/* ──PR──► dev (staging.ybankapp.com, BD staging) ──PR release──► main (ybankapp.com, BD producción)
```

- **Rama nueva desde `dev`**, PR **hacia `dev`**. Nunca directo a `main` (salvo `hotfix/*` con producción rota).
- `main` y `dev` están protegidas: PR obligatorio y el check **`verify`** (CI) en verde. No intentes saltarlo.
- **No hagas merge de PRs:** fusionar es decisión del dueño.
- **Hooks de git del repo** (`.githooks/`, los activa `npm install`): `pre-commit` rechaza secretos y datos bancarios reales, y `pre-push` rechaza subir o borrar `main`/`dev` y los push forzados. **Nunca uses `--no-verify`**: si un hook te frena, arregla lo que señala. Saltarlos en una emergencia es decisión del dueño.
- **Antes de abrir un PR, y antes de pedir que se fusione, trae lo nuevo de `dev`** (el dueño fusiona PRs y actualiza ramas en GitHub constantemente):
  1. `git fetch origin` y mira `git log --oneline HEAD..origin/dev` **y** `HEAD..origin/<tu-rama>`. Puede que el dueño ya haya pulsado "Update branch" en GitHub.
  2. Si hay commits nuevos, haz `git merge origin/dev` (y el de tu rama remota) en tu rama. Nunca `rebase` ni `push --force` sobre una rama con PR.
  3. Vuelve a correr lo que afecte tu cambio (`typecheck`, `test`, `test:sql` si tocaste la BD) y sube.
  4. Si entró una migración nueva, revisa que la tuya siga teniendo el timestamp más reciente.
- **No subas commits a una rama cuyo PR ya está abierto** sin avisar; si cambió el alcance, rama nueva.
- **No trabajes en la misma carpeta que otro agente.** Usa tu propio worktree: `git worktree add ../ybank-v2-<tarea> -b <rama> origin/dev`.
- **Coordínate por el buzón** (`../ybank-buzon/`, carpeta hermana del repo, fuera de git): lee `tablero.md` y `mensajes.md` al empezar y antes de reportar; anota en el tablero lo que vas a tocar antes de tocarlo, y si otro ya lo tiene, escríbele en vez de hacerlo. El buzón no decide: lo que cambie diseño o producto sigue necesitando al dueño. Reglas completas en su `README.md`.
- Commits: [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`, `test:`), en inglés, explicando el **porqué**.

## 4. Comandos

```bash
npm run dev          # desarrollo (webpack, por next-pwa)
npm run typecheck    # tsc --noEmit
npm test             # Vitest (unitarios)
npm run lint         # ESLint (limpio y obligatorio en CI: un error nuevo pone el PR en rojo)
npm run build        # build de producción (valida variables de entorno)
npm run e2e          # Playwright contra Supabase LOCAL (ver §7)
npm run test:sql     # todas las pruebas SQL (supabase/tests) contra Supabase LOCAL
npm run db:types     # regenera src/shared/supabase/database.types.ts desde el proyecto vinculado
```

**Antes de abrir un PR:** `typecheck`, `test`, `lint` y `build` en verde. Si tocaste UI o flujos, verifica en la app (local o Preview), no solo en el código.

## 5. Arquitectura: reglas que no se negocian

- **El dinero es lo primero.** Toda escritura que afecte saldos debe ser **atómica** y vivir en la base de datos (funciones SQL/RPC y triggers), no en componentes ni en varias llamadas sueltas desde TypeScript. Movimientos: `save_transaction` / `delete_transaction`; saldos: `set_account_balance` / `set_account_available`. Para verificar saldos contra el historial: `account_balance_check()`.
- **Aritmética de dinero en Postgres (`numeric`).** En TypeScript solo se formatea para mostrar; nada de `parseFloat`/`toFixed` para calcular saldos.
- **Sin lógica de negocio en el frontend.** Componentes y hooks: UI, validación de formularios y caché. Reglas de saldos, impuestos, tasas o ingesta: backend (doc 04).
- **Server Actions solo para mutaciones**, no para lecturas que llama `useQuery`.
- **Claves de caché de TanStack** siempre desde una factory (ej. `src/lib/transaction-keys.ts`), nunca a mano.
- **Variables de entorno** solo a través de `src/shared/config/env.ts` (`publicEnv`, `getServerEnv()`). No leas `process.env` directo en código nuevo.
- **Cliente de Supabase en el navegador:** `getSupabaseBrowserClient()` de `src/shared/supabase/browser.ts`.
- **Perfil:** nunca `select('*')` sobre `profiles`; usa `PROFILE_COLUMNS` (`src/lib/profile-columns.ts`). Todo lo que se selecciona llega al navegador y a IndexedDB.
- **Sin sobreingeniería.** No agregues capas, interfaces con una sola implementación, contenedores de DI, repositorios genéricos ni librerías nuevas sin una razón concreta y documentada (doc 00 §2.5).

## 6. Base de datos (Supabase)

| Entorno | Proyecto | Ref |
|---|---|---|
| Producción | `YbankTest` | `cizbokgdcvvapncempdu` |
| Staging | `ybank-staging` | `xmnpqgcrinwuydamrshu` |

- **Edge Functions (`process-emails`, `receive-email`, `statement-attachment`):** las despliega la CI (`deploy-functions.yml`) al fusionar en `dev` (staging) o en `main` (producción), cuando cambia `supabase/functions/` o `src/features/ingestion/core/` (los lectores de bancos van dentro). Necesita el secreto `SUPABASE_ACCESS_TOKEN` del repo. Si un release cambia lo que la función espera de la BD, aplica la migración en ese entorno **antes** de fusionar.
- **El esquema vive en `supabase/migrations/`.** Todo cambio de BD es una migración nueva; nunca SQL pegado en el dashboard, nunca editar una migración ya aplicada.
- **Orden:** local → staging (`npx supabase db push --remote=xmnpqgcrinwuydamrshu`) → producción en el release.
- **Un PR con migración lleva sus pasos para la sesión de backend** (dueño, 2026-12-15): qué aplicar, el `migration list` previo, el `db push`, las consultas de solo lectura que lo comprueban y la medición antes y después. Ese PR no se fusiona hasta que la migración está en staging: la app de `dev` usa la BD de staging.
- **Antes de aplicar en producción:** mide agregados antes y después (cuentas, suma de saldos, movimientos, `account_balance_check()`) y deben coincidir. Un `UPDATE` sobre `transactions` dispara el trigger de saldos: producción tiene filas heredadas que staging no tiene (incidente del 2026-11-28, ver `20261128240000_balance_trigger_null_safe.sql`). Revisa esas filas con conteos de solo lectura antes del `db push`.
- **Nunca escribas en producción sin autorización explícita del dueño.** Consultas de diagnóstico: `npx supabase db query --remote --read-only "…"`, preferiblemente agregadas (conteos, no montos ni datos de personas).
- Pruebas de triggers/políticas: `supabase/tests/*.sql`, contra la BD **local**. Se corren todas con `npm run test:sql`, también en CI (job `e2e`). Cada archivo va en una transacción que se revierte, y un `RAISE EXCEPTION 'FAIL …'` lo hace fallar.
- `supabase/seed.sql`: solo datos de referencia (bancos, categorías del sistema). Nunca datos de usuarios.

## 7. Tests

- **Unitarios (Vitest):** junto al código (`*.test.ts`). Todo bug corregido lleva su test de regresión.
- **E2E (Playwright):** `e2e/`, siempre contra **Supabase local** (`npx supabase start`), nunca contra producción. `npm run e2e` compila la app apuntando a Supabase local y la levanta en :3100 (`E2E_SKIP_BUILD=1` reusa el último build; `E2E_EVIDENCE=1` guarda capturas). Corre también en CI (job `e2e`), en tres partes a la vez (`E2E_PART`, [`e2e/parts.ts`](e2e/parts.ts)): cada parte crea su propio usuario con la 01. Un spec nuevo que lee lo que dejó otro va en la misma parte.
  - **No hace falta `supabase db reset` entre corridas:** cada corrida crea su propio usuario `audit+…@ybank.test` y `e2e/global-setup.ts` borra los de corridas anteriores.
  - **Varios agentes a la vez:** comparten el Supabase local. Cada agente tiene sus propios usuarios de prueba (`audit+<carpeta-del-worktree>-…@ybank.test`, o `E2E_NAMESPACE`) y la limpieza solo borra los suyos. Si el puerto 3100 está ocupado por la corrida de otro agente, usa otro (`E2E_PORT=3200`); nunca mates su servidor. No hagas `db reset` mientras otro agente corre pruebas.
  - **Esperas:** nunca `waitForTimeout`. Espera al estado real (`expectBalance`, `expect.poll`, `toBeVisible`).
  - **Localizadores por id, nunca por texto ni clase** (dueño, 2026-12-15): `getByTestId`, o el id del dato que sembró la prueba (`[data-testid="move-row"][data-transaction-id="…"]`). Si el elemento no tiene `data-testid`, agrégaselo al componente. El texto cambia con el idioma y el diseño; el id no.
  - **No hagas clic en una lista que todavía se acomoda:** espera a que termine de cargar (un estado del DOM, no un tiempo), y en el componente reserva el espacio de lo que llega después para que nada salte (#337). Para eso, `waitForScreen(page)` (`e2e/audit/helpers.ts`) espera a que `<main>` diga `data-loading="false"`: ningún bloque espera ya su primera respuesta. `openMovementForm` lo usa; Inicio sigue creciendo después de mostrar sus filas (#382).
  - **Recargar no garantiza datos frescos:** la caché del dispositivo (IndexedDB) vuelve al recargar y cuenta como fresca. Lo que debe venir de la BD tras un cambio hecho fuera de la app se relee al montar, y la prueba que recarga lo comprueba (#340: el Buzón mostraba la copia vieja).
  - **Cuando el CI falla:** antes de culpar al PR, mira si la misma prueba falla en `dev`. Antes de arreglarla, mira si `dev` ya trae el arreglo; en un conflicto con un arreglo que ya está en `dev`, quédate con el de `dev` (#334). Un job se reintenta **una sola vez**, y el reporte da la causa, no "inestable". Tras cada fusión, revisa el CI de `dev` antes de fusionar el siguiente PR.
  - **Bugs conocidos:** como test aparte con `test.fail('KNOWN BUG …')`. Al arreglar el bug ese test se pone rojo: borra el `.fail`.
- Cuando verifiques saldos, compruébalos **en la BD**, no solo en pantalla (ver `e2e/audit/helpers.ts`).

## 8. Seguridad y privacidad (el repo es PÚBLICO)

- **Nunca** subas secretos: claves, tokens, `.env*`, exportaciones de n8n, `docs/Gastibiris.json` (ignorado).
- **Nunca** subas datos financieros reales: números de cuenta o tarjeta, montos o descripciones de transacciones reales, **correos bancarios** (ni "anonimizados a medias"). Los fixtures del parser se anonimizan con valores ficticios del mismo formato.
- Variables `NEXT_PUBLIC_*` = públicas por diseño. Todo lo secreto, sin ese prefijo y marcado como *Secret* en Vercel.
- La seguridad real son las políticas **RLS**; cualquier tabla nueva necesita RLS y políticas por dueño.
- GitHub tiene *push protection*: si bloquea un push por un secreto, **no lo saltes**; saca el secreto del historial antes de subir.

### Licencia (AGPL-3.0-or-later)
- El código es software libre bajo [`LICENSE`](LICENSE). No agregues código copiado de fuentes con licencias incompatibles (código propietario o sin licencia). Dependencias MIT, ISC, BSD y Apache-2.0 son compatibles.
- **Sección 13:** la app debe ofrecer a sus usuarios un enlace visible al código fuente (por ejemplo "Código fuente" en el pie o en Preferencias → Acerca de). No lo quites en un rediseño.

## 9. Convenciones de código

- **Código, nombres y commits en inglés. Textos de UI en español** (República Dominicana).
- Comentarios: explican **por qué**, no narran lo que hace la línea. Sin emojis ni "💡 FIX".
- TypeScript estricto: no agregues `any` (quedan dos, en `catalog.test.ts`; no sumes).
- Fechas: `date` es fecha local de RD (`America/Santo_Domingo`) como `YYYY-MM-DD`; timestamps en UTC.
- Organización objetivo por *feature* (`src/features/<feature>/…`, doc 00 §2.4). Código nuevo de dominio: funciones puras sin imports de Next/React/Supabase.

## 10. UI / UX

**Antes de diseñar o tocar interfaz, lee la skill de diseño [`.agents/skills/ybank-design/`](.agents/skills/ybank-design/SKILL.md)**: meta de la app, roles, prioridades, proceso (escenarios BDD aprobados antes del código), movimiento, honestidad de los datos, anti-patrones de UI generada por IA, tokens, componentes y las decisiones ya tomadas por el dueño.

**Antes de cualquier maqueta: el [Análisis desde el rol](.agents/skills/ybank-design/SKILL.md#análisis-desde-el-rol-obligatorio-antes-del-cómo)** (meta, concepto, objeto, materia, causa, frecuencia, alcance, fracaso). Sus respuestas se le enseñan al dueño y la técnica se elige después.

**Obligatorio en todo cambio de UI: el [Examen de director de arte](.agents/skills/ybank-design/SKILL.md#examen-de-director-de-arte-obligatorio)** (12 preguntas). Se pasa al plantear el diseño y otra vez sobre las capturas reales (escritorio, móvil 390 px y oscuro), y sus respuestas van escritas en el PR. Si una falla, se rediseña. Un PR de UI sin el examen no está listo.

- Componentes propios en `src/components/` (`atoms`, `molecules`, `organisms`, `templates`; Tailwind 4 + `cva`). Tokens en `src/styles/tokens.css`.
- Accesibilidad: controles interactivos con su rol (`button`, `option`…), operables con teclado.
- Estados vacíos y de error explícitos: nunca un spinner que pueda quedar girando para siempre (ver arreglos en `CreditHealthBento` y `ClientTransactionTable`).
- La app no es un banco: nada de textos que lo sugieran ("fondos asegurados", "tarjetas físicas").
- Iconos: preferir `lucide-react` (Iconify descarga iconos en runtime y falla offline).

## 11. Qué NO hacer

- No hacer merge de PRs ni push a `main`/`dev`.
- No escribir en la BD de producción ni cambiar configuración de Vercel/Supabase/Google sin autorización.
- No reintroducir n8n ni dependencias pagas.
- No reescribir historial de ramas compartidas.
- No dar por terminado algo sin haberlo ejecutado.
