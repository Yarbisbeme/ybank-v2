---
name: ybank-pre-pr
description: Receta para dejar listo y abrir un PR de YBank hacia dev. Cubre traer dev, el typecheck/test/lint/build, las pruebas SQL si hay migraciones, los E2E afectados y el examen de diseño si hay UI, la descripción con ✅/❓, abrir el PR y vigilar su CI. Úsala cada vez que vayas a abrir un PR en YBank o a pedir que se fusione.
---

# YBank — Antes de abrir un PR

Un PR solo se abre cuando todos los pasos están en verde. Si uno falla, se arregla y se repite desde ese paso; nunca se abre "para que lo vea el CI". Las reglas vienen de AGENTS.md §3, §4 y §7; si chocan con esto, manda AGENTS.md.

## 1. Dónde estás
- Trabajas en **tu propio worktree** (`git worktree add ../ybank-v2-<tarea> -b <rama> origin/dev`), en una rama `feat/`, `fix/`, `test/`, `chore/` o `docs/`. Nunca en `main` ni en `dev`.
- La tarea está anotada en `../ybank-buzon/tablero.md`. Leíste `mensajes.md` por si alguien toca lo mismo.

## 2. Trae lo nuevo (sin reescribir historial)
```bash
git fetch origin
git merge --no-edit origin/dev
git merge --no-edit origin/<tu-rama>   # solo si la rama ya existe en GitHub
```
- Nada de `rebase` ni `--force`. Si hay conflictos, se resuelven en el merge.
- Nada de `git stash` (lo bloquean los hooks; es compartido entre sesiones).

## 3. Lo que corre siempre
```bash
npm run typecheck
npm test
npm run lint      # limpio: un error nuevo pone el PR en rojo
npm run build
```

## 4. Lo que corre según lo que tocaste
| Tocaste… | Corre |
|---|---|
| `supabase/migrations/` | Aplica la migración en la BD **local** y corre `npm run test:sql`. Todo cambio lleva su `supabase/tests/<tema>.test.sql`. |
| Saldos o movimientos | Comprueba en la BD (`account_balance_check()`), no solo en pantalla. |
| UI o flujos (`src/components`, `src/app`, `.tsx`, estilos) | Los E2E afectados más `01`: `E2E_PORT=<libre> npm run e2e -- e2e/audit/01-…spec.ts e2e/audit/<los tuyos>.spec.ts --project=desktop`. Si el puerto está ocupado, usa otro; nunca mates el servidor de otro agente. Selectores por `data-testid`. |
| UI | **`/ybank-examen-diseno`** completo, con capturas (`E2E_EVIDENCE=1`) de escritorio claro, móvil 390 px y oscuro. Sin el examen, el hook de Claude bloquea `gh pr create`. |
| Un bug | Su test de regresión: debe **fallar sin el arreglo** y pasar con él. |
| `supabase/functions/` o `src/features/ingestion/core/` | Los unitarios de ingesta y de las funciones. El CI despliega las Edge Functions al fusionar. |

La suite E2E completa la corre el CI; en local, solo lo afectado.

## 5. La descripción del PR
En español, para el dueño:
```markdown
## Qué
<qué cambia para la persona, en una o dos frases>

## Por qué
<el problema real; si es un bug, cómo se vio y la causa>

## Cómo
<lo que cambia en el código, por piezas>

## Verificación
- ✅ <lo que se ejecutó y su resultado: tests, SQL, E2E, capturas>
- ❓ <lo que no se pudo verificar y por qué>

## Examen de director de arte        ← solo si toca UI (salida de /ybank-examen-diseno)

## Para la sesión de backend         ← solo si trae migración (AGENTS.md §6)
<qué aplicar, `migration list`, `db push` a staging, consultas de solo lectura que lo comprueban, medición antes y después>
```
- **Nunca** montos de producción, datos de personas ni correos reales (AGENTS.md §8). Solo conteos.
- Sin firma de IA en commits, PRs ni comentarios (dueño, 2026-12-14).
- Commits en inglés, Conventional Commits, explicando el porqué.

## 6. Abrir y vigilar
```bash
"/c/Program Files/GitHub CLI/gh.exe" pr create --repo Yarbisbeme/ybank-v2 --base dev --head <rama> --title "<tipo>: <qué>" --body-file <archivo>
```
- Siempre `--base dev`. Nunca un PR sobre otra rama de feature (nada de PRs apilados).
- **Vigila el CI** (`verify` y `e2e`) hasta que termine y reporta el resultado real. Si falla, investiga la causa en el log, aunque parezca ajena.
- Si falla, sigue AGENTS.md §7 «Cuando el CI falla»: compara con `dev`, no repitas un arreglo que `dev` ya trae y reintenta una sola vez.
- Anota el PR en el tablero del buzón.
- **No lo fusiones.** Fusionar es decisión del dueño (`gh pr merge` está bloqueado).
- Si el PR ya está abierto y el alcance cambia, abre una rama nueva en vez de seguir empujando a la misma sin avisar.

## 7. Después de que el dueño fusiona
- Si había migraciones: aplícalas en **staging**, midiendo antes y después (`npx supabase db push --remote=xmnpqgcrinwuydamrshu`). Producción va con el release y con autorización.
- Actualiza el tablero.
