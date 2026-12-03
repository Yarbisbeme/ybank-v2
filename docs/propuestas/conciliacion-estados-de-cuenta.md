# Propuesta: Conciliación con los estados de cuenta del banco

> **Reemplazada** el 2026-12-03 por [`importar-estados-de-cuenta.md`](importar-estados-de-cuenta.md), que conserva sus principios.
>
> **Estado:** Propuesta futura (**no implementada**). Pedida por el dueño el 2026-12-01. Registra el
> problema, lo que ya existe y un diseño por fases para una iteración posterior.

---

## 1. Problema

La ingesta de correos (doc 06) no ve **todo** lo que pasa en una cuenta:

- **Hay bancos que no avisan ciertos movimientos.** Caso real (2026-12-01): una transferencia de 501
  pesos sin impuesto a una persona no generó ningún correo; el dueño tuvo que anotarla a mano. Ese
  mismo día, un ACH de Scotiabank a LAFISE tampoco tuvo aviso de "recibido".
- **Un correo puede no llegar** (filtro de Gmail sin ese remitente, aviso que el banco dejó de enviar).
- **Un dato puede quedar mal** (un emparejamiento equivocado, una anotación con otro monto).

Hoy nada le dice a la persona *"en YBank falta algo"*. El saldo de la app se separa del banco en
silencio, y solo lo descubre si compara a mano.

**Objetivo:** que YBank compruebe, con el estado de cuenta del banco, que la app coincide, y que diga
**qué** falta o sobra.

## 2. Lo que ya existe y sirve

| Pieza | Para qué servirá |
|---|---|
| `account_balance_at(cuenta, fecha)` | Saldo de la app a la fecha de corte del estado, para compararlo con el saldo final del banco. |
| `account_balance_check()` | Garantiza que cada saldo de la app coincide con su historial: si el estado no cuadra, la diferencia es de **movimientos**, no de un saldo corrupto. |
| `card_statements`, `credit_card_cycle` | Cortes de tarjeta y saldo al corte ya modelados (doc 09). |
| Bandeja de revisión (`inbound_emails`, `reason_code`) | Donde proponer "este movimiento del estado no está en YBank" sin registrar nada solo. |
| Plantilla `apap/account-statement` | APAP ya envía su estado mensual por correo (PDF adjunto); hoy se ignora. |
| `save_transaction(client_id)` | Crear un movimiento propuesto de forma idempotente si la persona lo acepta. |

## 3. Principios

- **Proponer, no crear** (doc 06): el estado señala diferencias; la persona decide. Nada se registra ni se corrige solo.
- **Nada se inventa:** si el estado no se puede leer con seguridad, se dice; no se adivina.
- **Privacidad:** un estado trae número de cuenta completo, nombre y todos los movimientos. Se lee, se compara y **no se guarda** el archivo (como los avisos de seguridad). Si el PDF viene con contraseña (cédula u otra), YBank **no la guarda**.
- **Costo $0:** sin servicios pagos de OCR ni agregadores bancarios.
- **Cada banco tiene su formato:** un lector por banco, con muestras anonimizadas y pruebas golden, como los correos.

## 4. Diseño por fases

### Fase 1: ¿Cuadra el saldo? (lo mínimo útil)
- La persona escribe el **saldo final** y la **fecha de corte** del estado (o, más adelante, se leen del correo del estado).
- YBank compara con `account_balance_at(cuenta, fecha)` y responde: **"Cuadra"** o **"Hay una diferencia de RD$ X desde el DD/MM"**.
- Con eso la persona ya sabe que falta algo y en qué periodo buscar.
- Backend: una RPC `reconcile_balance(account, statement_date, statement_balance)` que devuelve diferencia y movimientos del periodo. Sin archivos.

### Fase 2: ¿Qué falta o sobra? (movimiento por movimiento)
- La persona sube el **estado en CSV** (muchas bancas en línea lo exportan) o en PDF.
- Se emparejan los movimientos del estado con los de YBank por cuenta, monto exacto y fecha (±2 días):
  - **Faltan en YBank** → propuestas en la bandeja ("El banco dice: transferencia de 501 el 01/12. ¿La agrego?"), cada una se confirma por separado.
  - **Sobran en YBank** (no están en el banco) → aviso para revisarlos, nunca borrado automático.
  - **Montos distintos** → aviso con ambos valores.
- El lector de CSV/PDF corre fuera de la BD (Edge Function o en el navegador) y solo envía a Postgres los movimientos normalizados; el archivo no se guarda.

### Fase 3: Automático por correo
- Los estados que llegan por correo (APAP: `statements.apap.com.do`, PDF) disparan la conciliación sola cada mes, y el resultado aparece en la bandeja.
- Requiere leer PDF dentro del límite gratuito de Edge Functions y resolver PDFs con contraseña sin guardarla.

## 5. Escenarios a definir antes de implementar (borrador)

- *Dado* un estado cuyo saldo final coincide con el de YBank a esa fecha, *entonces* "Cuadra" y no se propone nada.
- *Dado* un movimiento del estado que no está en YBank (la transferencia de 501), *entonces* se propone en la bandeja con monto, fecha y cuenta; *cuando* la persona lo acepta, se crea **una sola vez** aunque concilie el mismo estado de nuevo.
- *Dado* un movimiento anotado a mano que ya está en YBank con la misma fecha y monto, *entonces* no se propone otra vez.
- *Dado* un movimiento en YBank que no aparece en el estado, *entonces* se avisa, no se borra.
- *Dado* un estado ilegible o de un banco sin lector, *entonces* se dice claramente y no se compara nada.
- *Dado* un estado en dólares, *entonces* solo se compara con la cuenta en dólares (sin conversiones).

## 6. Preguntas abiertas

1. ¿Qué bancos permiten exportar CSV desde la banca en línea? (Empezar por esos en la Fase 2.)
2. ¿Los PDF de estado traen contraseña? ¿Cuál? (Define si la Fase 3 es viable sin guardarla.)
3. ¿Frecuencia? Mensual al corte, o a demanda desde la cuenta.
4. Tarjetas de crédito: ¿conciliar contra el estado de la tarjeta (corte, pagos, intereses) en la misma fase o aparte (doc 09)?
5. Muestras: hace falta al menos un estado real por banco (anonimizado fuera del repo, como los correos).
