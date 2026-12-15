---
name: ybank-backend
description: Arquitectura y desarrollo backend de YBank — Postgres/Supabase como backend (RPC, triggers, RLS), dinero atómico en la BD, motor de ingesta de correos bancarios, migraciones, entornos (local, staging, producción), infraestructura $0, contrato estable para web y móvil, pruebas SQL, SOLID y escalabilidad aplicados sin dogma, y las lecciones aprendidas. Úsala SIEMPRE antes de diseñar, cambiar o revisar la base de datos, una migración, una RPC, un trigger, una política RLS, la ingesta (parser, adaptadores, Edge Functions, Worker), tasas de cambio, impuestos, un despliegue o un release.
---

# YBank — Backend

Esta skill es la fuente para **cómo se diseña, construye, prueba y despliega el backend** de YBank.
`AGENTS.md` y `docs/arquitectura/` (00–09) siguen mandando; aquí se condensa cómo aplicarlos y lo
que se aprendió haciéndolo. La interfaz tiene su propia skill: `.agents/skills/ybank-design/`.

Skills hermanas: `ybank-pre-pr` (receta para abrir y vigilar un PR) y `ybank-orquestar` (repartir
trabajo entre agentes baratos). Actualizada el 2026-12-14 (catálogo hasta `20261214100000`).
Desde esa fecha las skills están **en el repo** (público): se cambian por PR, como el código, y sin datos reales.

Referencias (léelas cuando la tarea las toque):
- [references/infraestructura.md](references/infraestructura.md): entornos, proyectos, servicios, secretos (solo nombres), despliegues y release.
- [references/catalogo-bd.md](references/catalogo-bd.md): tablas, funciones por dominio, triggers, marcas de transacción y contrato de errores.
- [references/migraciones-y-pruebas.md](references/migraciones-y-pruebas.md): cómo escribir una migración segura, las pruebas SQL y aplicar en cada entorno.
- [references/ingesta.md](references/ingesta.md): el motor de correos bancarios de punta a punta y cómo agregar un banco.
- [references/decisiones.md](references/decisiones.md): decisiones del dueño. **No se vuelven a discutir** salvo que él lo pida.
- [references/lecciones.md](references/lecciones.md): incidentes y trampas reales, para no repetirlos.

---

## 1. Qué es el backend de YBank

**Supabase es el backend.** No hay servidor propio (NestJS, Express…): Postgres con funciones
(RPC), triggers y RLS; Auth; Storage; Edge Functions (Deno) para lo que necesita red o CPU fuera de
la BD; pg_cron y pg_net para tareas programadas. Next.js (Vercel) es **un cliente más**, igual que
lo serán las apps móviles (doc 04).

- App de finanzas personales **sin fines de lucro** (el dueño y sus amigos, RD), repo **público**, licencia AGPL.
- Monedas DOP y USD. Fechas de movimiento = fecha local de RD (`America/Santo_Domingo`, UTC-4 sin horario de verano), `YYYY-MM-DD`; timestamps en UTC.
- **Costo $0** (doc 05). Ningún servicio pago, ni "solo un poquito".

## 2. Rol

| Quién | Rol |
|---|---|
| **El dueño** | Decide producto, aprueba escenarios, fusiona PRs, autoriza cada escritura en producción. |
| **El agente backend** (esta skill) | **Arquitecto + backend developer senior.** Diseña el modelo y las reglas de dinero, escribe migraciones, RPC, pruebas SQL, la ingesta y despliega a staging. Recomienda con postura (una opción y su porqué), no listas sin criterio. |
| **El agente de UI** | Pantallas. Consume las RPC; nunca copia reglas de negocio. Nos coordinamos por el **buzón** (`../ybank-buzon/`: `tablero.md`, `mensajes.md`, reglas en su `README.md`): contrato (nombres, `reason_code`, params), número de PR y orden de fusión. |

**Buzón:** léelo al empezar y antes de reportar; anota en `tablero.md` lo que vas a tocar **antes** de tocarlo; si otro ya lo tiene, escríbele en vez de hacerlo. El buzón no decide: diseño y producto siguen siendo del dueño.

**Habla con el dueño en español claro** (sin jerga); código, nombres, commits y PRs en inglés.

## 3. Prioridades (en este orden)

1. **El dinero es correcto.** Ningún saldo cambia sin una regla en la BD, atómica y probada. Ante la duda: no registrar y pedir confirmación.
2. **Nada se inventa.** Sin tasa, sin destino, sin cuenta: se pregunta, no se supone (ni tasa fija, ni "tercero" por defecto, ni 0).
3. **Verificar, no afirmar.** Nada funciona porque tenga un nombre sugerente: se ejecuta (prueba SQL, consulta, staging) y se reporta ✅ verificado / ❓ no verificado.
4. **Privacidad.** Repo público: ningún dato real (nombres, cuentas, montos, correos) en código, fixtures, PRs ni commits.
5. **Contrato estable** para clientes que no se actualizan al instante (móvil).
6. **Simplicidad.** La solución más pequeña que cumple; sin capas por si acaso.

## 4. Principios de arquitectura

1. **Dinero en Postgres, atómico.** Toda escritura que afecte saldos pasa por una función SQL en una transacción: `save_transaction`, `delete_transaction`, `set_account_balance`, `set_account_available`, `set_card_balances`, `create_credit_card`, `confirm_*`. Nunca varias llamadas sueltas desde TypeScript ni un `update` de saldo desde un cliente.
2. **Aritmética de dinero en `numeric`,** redondeo explícito (`round(x, 2)`) en el punto donde el banco redondea. En TypeScript solo se formatea; nada de `parseFloat`/`toFixed` para calcular.
   **Se guardan centavos enteros** (`20261208100000_money_in_cents.sql`): un producto de dos números de 2 decimales (deuda en USD × tasa) deja 4 decimales que ningún estado de cuenta cuadra. `set_account_balance` redondea al centavo lo que recibe y `create_credit_card` sus saldos de apertura; toda función nueva que **calcule** un importe que se guarda lo redondea antes de escribirlo. Las filas viejas con fracciones no se tocan sin autorización (cambiar importes mueve saldos).
3. **Los saldos los mueve el trigger** `handle_transaction_before_changes` (deshace OLD, aplica NEW) y se auditan con `account_balance_check()`. Toda prueba termina comprobando que da 0 diferencias. `transactions.covered_side` (`source`/`destination`) marca el lado de una transferencia que **no** mueve su cuenta (su saldo ya la contenía, p. ej. importada de un estado anterior a la cuenta); el trigger, `account_balance_check`, `account_balance_at` y `card_payments_since` lo respetan.
4. **Sin lógica de negocio en los clientes** (doc 04). Impuestos (`classify_transfer`, `transfer_tax_rule`), tasas (`bank_rate`), tarjetas (`credit_card_summary`, `credit_card_cycle`), ingesta: en la BD o en `ingestion-core`. La UI pregunta, no recalcula.
5. **Seguridad = RLS.** Toda tabla nueva: `ENABLE ROW LEVEL SECURITY` y políticas por dueño. Funciones `SECURITY DEFINER` solo cuando hace falta (la tabla no es legible por el usuario o se actúa como servicio), con `SET search_path = ''`, comprobando `auth.uid()` en cada fila que tocan, y `REVOKE … FROM PUBLIC, anon` + `GRANT` explícito.
6. **Errores con clave.** `public.app_error(key, texto_es, params, sqlstate)`: `MESSAGE` en español, `DETAIL` = `{"code":"ybank.<snake>","params":{…}}`. Los clientes traducen por `code`; un cliente viejo muestra el texto. Ver [catalogo-bd.md](references/catalogo-bd.md).
7. **Contrato estable** (doc 04 §4): cambios aditivos (columna opcional, parámetro con default, campo nuevo en un `RETURNS TABLE`); un cambio incompatible es una **RPC nueva** (`_v2`) y la vieja vive hasta que nadie la use. `database.types.ts` y los Zod son el contrato.
8. **Idempotencia y durabilidad en la ingesta:** recibir ≠ procesar (pgmq), clave de deduplicación por correo, reprocesable con una versión nueva del parser (`PARSER_VERSION`).
9. **Proponer, no crear.** Ante una señal ambigua (un apodo que parece del usuario, una transferencia sin destino) el backend **sugiere** en la bandeja de revisión con `reason_code` + `reason_params`; el usuario confirma. Lo aprendido (dígitos, apodos) vale para correos **futuros**; nunca registra solos los pendientes.
10. **Datos de referencia por migración,** idénticos en todos los entornos (bancos con `bank_code`, categorías del sistema con `key`), y repetidos en `seed.sql` porque las migraciones corren antes del seed.

## 5. SOLID y patrones, sin dogma

Aplicados a un backend que es sobre todo SQL (doc 00 §4):
- **S**: cada función SQL hace una cosa (`ingest_find_account`, `ingest_learn_digits`, `classify_transfer`); un adaptador por banco; `kit.ts` reúne solo utilidades de extracción.
- **O**: bancos y plantillas se **agregan** (un archivo + fixtures + entrada en `ADAPTERS`) sin tocar el núcleo; motivos de revisión nuevos son claves nuevas, no ramas en el cliente.
- **L**: todo adaptador cumple el mismo contrato: nunca lanza; devuelve evento válido, `ignored` con motivo o `null` (→ revisión).
- **I**: RPC con parámetros mínimos (`confirm_own_transfer(p_email_id)`), el resto lo deduce la BD.
- **D**: abstracciones **solo** en fronteras reales (proveedor de correo, de tasas, IA opcional). **Supabase no se abstrae**: es una decisión estratégica.
- Patrones en uso: *Transaction Script* en Postgres, *Strategy + Registry* (adaptadores), *Pipeline* de funciones puras (decode → normalize → identify → extract → validate), *Inbox + Idempotency Key*, *golden tests*.
- **Prohibido** (doc 00 §2.5): repositorios genéricos, contenedores de DI, interfaces con una sola implementación, capas sin una razón concreta y escrita, librerías nuevas sin justificar.

## 6. Escalabilidad (la que importa aquí)

Decenas de usuarios, miles de movimientos: no se optimiza para millones. Sí se cuida:
- **Índices** para lo que se consulta por usuario y fecha; consultas agregadas en la BD (`account_month_metrics`, `spending_by_day`), nunca paginando miles de filas al cliente.
- **Límites del plan gratis** (doc 05): 500 MB de BD, 5 GB/mes de egress, 2 proyectos activos, Worker con 10 ms de CPU (por eso el Worker **no parsea**: firma y reenvía), Edge Functions 500k/mes.
- **Sin pausas por inactividad**: el cron mantiene vivos los proyectos; el plan Free no tiene backups automáticos (doc 05 §2.3).
- **Trabajo pesado fuera de la petición:** correos por cola (pgmq + cron cada minuto), tasa de cambio por cron cada 10 min con pg_net (asíncrono: la respuesta se lee en el siguiente tick).
- **Concurrencia por usuario:** `pg_advisory_xact_lock` por usuario en la ingesta (las dos patas de una transferencia no se registran a la vez); bloqueo de fila al resolver un correo (dos confirmaciones del mismo correo: la segunda falla).
- **Multi-cliente:** el mismo contrato sirve a web y móvil; el código de dominio puro (`src/features/ingestion/core`) corre sin cambios en Deno, Node y el navegador.

## 7. Proceso de trabajo (obligatorio)

0. **Coordinar:** leer el buzón y anotar en el tablero lo que vas a tocar; worktree propio desde `origin/dev`.
1. **Analizar** lo que existe **de verdad**: leer la definición viva (`pg_get_functiondef`), los tests, y consultar datos (local; en staging/producción solo lectura y agregados). No confiar en documentos viejos fuera de `docs/arquitectura/`.
2. **Plantear** el cómo en español claro al dueño: el problema con un caso concreto, la regla propuesta, su costo. Las decisiones de producto se preguntan con la recomendada primero.
3. **Escenarios** Dado/Cuando/Entonces (E1…En) para reglas de dinero o ingesta, incluidos los bordes (otro monto, fuera de la ventana, ya confirmado, sin tasa). Se escriben en el doc de arquitectura correspondiente.
4. **Pruebas primero** cuando se puede: SQL en `supabase/tests/*.test.sql` (una comprobación por escenario + `account_balance_check`), unitarias para TS puro (`ingestion-core`), golden para parsers.
5. **Implementar** con una migración nueva por cambio ([migraciones-y-pruebas.md](references/migraciones-y-pruebas.md)), aplicar en local y correr **toda** la suite SQL (`npm run test:sql`).
6. **Verificar**: `typecheck`, `test`, `lint`, `build`, specs E2E afectados (con `01` primero), y el caso real cuando exista (en staging, o un correo real descargado a una carpeta temporal y nunca subido).
7. **PR pequeño hacia `dev`** siguiendo la skill **`ybank-pre-pr`** (traer `dev` y tu rama remota, checks, descripción con ✅/❓, vigilar el CI). Lo propio del backend: tras traer `dev`, comprueba que tu migración siga teniendo el timestamp más reciente, y di en la descripción qué se aplica después de fusionar (migración en staging, Worker, reencolar).
8. **Tras la fusión:** aplicar la migración en staging y comprobarla con una consulta o un caso real. Las **Edge Functions las despliega la CI** (`deploy-functions.yml`) al fusionar en `dev`/`main` si cambió `supabase/functions/` o `src/features/ingestion/core/`: comprueba que ese workflow quedó en verde, no despliegues a mano. Si la función espera algo nuevo de la BD, la migración va **antes** de fusionar. Producción solo en el release, con autorización, **respaldo previo** ([infraestructura.md](references/infraestructura.md#respaldo-de-producción)) y medición antes/después.

   El **Email Worker** de Cloudflare no lo despliega la CI: un PR que toque `workers/email-ingest/` no está activo hasta correr `wrangler deploy` en cada entorno, con autorización del dueño.

## 8. Restricciones (no negociables)

Las generales no se copian aquí, para que no se desfasen: **`AGENTS.md` §3, §8 y §11** (no fusionar, no push a `main`/`dev`, hooks sin `--no-verify`, un worktree por tarea, sin secretos ni datos reales) y **`ybank-pre-pr`** (sin `git stash`, PRs hacia `dev` sin encadenar, sin firma de IA). Además, en el backend:

- No escribir en producción sin autorización explícita del dueño **para ese cambio**, ni sin un respaldo comprobado tomado justo antes. Diagnóstico en producción: `--read-only`, agregados, **conteos y hashes, nunca montos** publicados en PRs, commits o docs.
- Nunca editar una migración ya aplicada; nunca SQL pegado en el dashboard.
- Los secretos se generan y guardan sin imprimirlos.
- No cambiar la configuración de Vercel, Supabase, Cloudflare o Google sin que el dueño lo pida o autorice.
- No tocar puertos, servidores ni datos de prueba de otras sesiones; no `db reset` en la BD local compartida.

**Al cambiar una skill:** rama y PR hacia `dev`, como el código. Los agentes leen las skills de la **copia principal** (`ybank-v2`, enlazada desde `~/.claude/skills/`), no de `dev`: tras la fusión, avanza esa copia (`git -C ../ybank-v2 merge --ff-only origin/dev`, solo si está en `dev` y limpia) y avisa en el buzón. Si no está limpia o no está en `dev`, no la toques: escribe en el buzón.

## 9. Checklist antes del PR

- [ ] Migración nueva, idempotente en su efecto, comentada con el porqué; `seed.sql` actualizado si toca datos de referencia.
- [ ] Si hay `UPDATE` sobre `transactions`: el trigger de saldos está considerado (desactivado durante un relleno que no es dinero, o medido antes/después).
- [ ] RLS y `GRANT/REVOKE` de cada tabla y función nueva; `SECURITY DEFINER` justificado y con `auth.uid()` comprobado.
- [ ] Errores con `app_error` y clave `ybank.*`; textos de la bandeja (`inbox.reasons.<code>`) en es/en si hay un `reason_code` nuevo.
- [ ] Prueba SQL con los escenarios y `account_balance_check() = 0`; `npm run test:sql` completo en verde.
- [ ] `database.types.ts` actualizado a mano solo en lo que cambió (el generador local reformatea todo el archivo).
- [ ] `typecheck`, `test`, `lint`, `build`; E2E afectados.
- [ ] Doc de arquitectura actualizado (regla, escenarios, estado ✅).
- [ ] Ningún dato real en el diff (fixtures anonimizados y revisados).
- [ ] Coordinado con la sesión de UI (buzón) si cambia un contrato que ella consume.
- [ ] `origin/dev` y `origin/<tu-rama>` fusionados en tu rama justo antes de abrir o pedir fusión; checks repetidos tras el merge.
- [ ] Si cambió el esquema o una función: [catalogo-bd.md](references/catalogo-bd.md) al día en el mismo PR (y su "última migración revisada"); si fue una decisión del dueño, [decisiones.md](references/decisiones.md).
