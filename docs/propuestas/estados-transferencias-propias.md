# Estados de cuenta: transferencias entre cuentas propias

> Estado: **aprobada** (2026-12-08); ver §6. Pedido del dueño después del incidente de staging del mismo día. Un estado de Scotiabank traía dos "Deb Transf / Pago" que eran transferencias a otra cuenta suya, y la importación los guardó como **gastos**. Pidió también estudiar si, cuando algo indica que el destino es una cuenta propia que no está en YBank, se puede crear la cuenta, "pero hay que pensar bien eso".

## 1. Qué pasa hoy

Al aplicar un estado, cada línea faltante se guarda como **gasto** (débito) o **ingreso** (crédito) de la cuenta del estado (`statement_apply`). Entonces una transferencia entre cuentas propias que YBank no tenía:
- baja la cuenta del estado como un gasto, y aparece en los gastos del mes y en las categorías aunque no lo es;
- **no sube** la otra cuenta, o lo hace dos veces si esa otra cuenta ya la tenía como ingreso (por ejemplo, desde el correo "Transferencia recibida" de LAFISE).

La comparación de hoy ya reconoce una transferencia **si YBank la tiene desde esta cuenta** (paso 2 de `statement_preview`). Lo que falla es cuando YBank solo tiene el **otro lado**, o no tiene ninguno.

## 2. Qué se propone

Para cada línea faltante, en este orden:

### 2.1 El otro lado ya está en YBank: se une, no se duplica

- **Dado** que el estado de Scotiabank trae "Deb Transf / Pago 18,350.00" el 2 de noviembre
  **Y** YBank tiene en LAFISE un **ingreso** de 18,350.00 del 2 o 3 de noviembre, que llegó por correo y no está unido a otra cuenta
  **Entonces** la revisión propone "Transferencia a LAFISE DOP", marcada
  **Y** al aplicar, ese ingreso **se convierte** en la transferencia Scotiabank → LAFISE, igual que lo hace hoy la ingesta cuando llegan los dos correos (#5.9). No se crea un movimiento nuevo.
  **Y** LAFISE no cambia, porque ya lo tenía, y Scotiabank baja lo que el banco dice.
- Lo mismo al revés: un **crédito** en el estado con un **gasto o transferencia a tercero** del mismo monto en otra cuenta tuya se convierte en una transferencia hacia esta cuenta.
- **Condiciones para proponerlo**, las mismas que usa la ingesta: mismo monto (o monto + impuesto DGII), misma moneda, la otra cuenta es tuya y está activa, entre −1 y +3 días, y el movimiento no está ya unido a otro. Si hay **más de un candidato**, no se elige solo: se muestran los candidatos.

### 2.2 No hay otro lado, pero el texto dice que es una transferencia

Pistas: "Transf", "Transferencia", "Pago a tarjeta", tu propio nombre o un apodo tuyo (`nickname_is_own`), o los últimos 4 dígitos de una cuenta tuya en el detalle.

- **Dado** una línea "Deb Transf / Pago" sin otro lado en YBank
  **Entonces** la revisión pregunta: "¿Fue a una cuenta tuya?", con estas opciones:
  - **Una cuenta mía:** lista de tus cuentas. Primero va la sugerida por los dígitos o por tu costumbre (`usual_own_destination`).
  - **Otra persona:** transferencia a tercero, con su impuesto, como hoy en la Bandeja.
  - **Un gasto:** como hoy.
- **Al elegir una cuenta tuya,** se guarda la transferencia. Si esa línea es **anterior al ancla de la otra cuenta** (su creación o su último ajuste), esa cuenta ya la tiene dentro de su saldo: la transferencia se registra **sin mover la otra cuenta**. Ver §3.

### 2.3 "Es una cuenta mía que no está en YBank": crear la cuenta

Aquí está lo delicado. Crear una cuenta es fácil; lo difícil es **su saldo**:

- Si la creas hoy con su saldo de hoy y además le registras la transferencia de noviembre, esa transferencia se cuenta **dos veces**: es el mismo error de hoy, desde el otro lado.
- La regla de §3 lo resuelve: la cuenta nueva tiene como ancla su día de creación, y la transferencia anterior no la mueve.

Propuesta:
- **Dado** una línea con pistas de cuenta propia (tu nombre, o dígitos que no son de ninguna cuenta tuya)
  **Cuando** eliges "Es una cuenta mía que no está en YBank"
  **Entonces** se abre "Crear cuenta" ya llenado con el banco (si se sabe), los últimos 4 dígitos (si vienen) y la moneda
  **Y** **el saldo lo escribes tú: el de hoy, como en cualquier cuenta nueva.** YBank no lo calcula.
  **Y** la transferencia queda registrada hacia esa cuenta sin mover su saldo, porque es anterior a su creación.
- **Nunca se crea una cuenta sola**, sin que la persona lo pida, ni aunque las pistas sean fuertes: una cuenta nueva cambia el capital y aparece en Inicio.

## 3. La regla de saldo que lo hace seguro

Es la misma del #228, aplicada al **otro lado**. Un movimiento con fecha hasta el ancla de una cuenta (su creación o su último ajuste) ya está dentro de su saldo:
- Al importar, si la **cuenta del estado** está cubierta, la línea es `covered` y no se agrega (#228).
- Al convertir o registrar una transferencia hacia **otra cuenta** cuya ancla es posterior a la fecha, la transferencia se guarda **sin mover esa otra cuenta**.
  - Técnicamente: un "lado cubierto" en el movimiento, para que el disparador de saldos no lo aplique y `account_balance_check()` lo sepa.
  - Hoy eso no existe. Es la pieza más delicada de este trabajo y lleva sus propias pruebas de dinero.

## 4. Lo que no cambia

- Una línea que ya está en YBank no se toca.
- Montos, impuestos y tasas salen del estado y de las reglas, como hoy.
- Nada se aplica sin que la persona lo marque: la revisión **propone** y la persona confirma.

## 5. Piezas

| Pieza | Dónde |
|---|---|
| Candidatos del otro lado y pistas de cuenta propia por línea | `statement_preview` (backend) |
| Convertir el movimiento del otro lado en transferencia, o crear la transferencia, al aplicar | `statement_apply` (backend) |
| "Lado cubierto" de una transferencia | migración en `transactions` y en el disparador de saldos, con pruebas de dinero (backend) |
| Preguntar "¿A dónde fue?" en la revisión y "Crear cuenta" llenada desde una línea | `StatementReviewStep` (frontend o Antigravity) |

## 6. Decisiones del dueño (2026-12-08)

1. ✅ **Unir con el otro lado (§2.1): se propone ya marcado.** La persona puede desmarcarlo o cambiarlo.
2. ✅ **Sin otro lado (§2.2): se pregunta con cualquier pista**, también con "Transf" a secas, porque Scotiabank no dice a dónde fue.
3. ✅ **Crear la cuenta (§2.3): después**, con la fase D (crear una cuenta desde un estado), que resuelve el mismo problema del saldo.
4. ✅ **Una transferencia hacia una cuenta cubierta se registra sin mover esa cuenta (§3).** Lleva el "lado cubierto" en el disparador de saldos, con pruebas de dinero.

Orden de trabajo:
1. El "lado cubierto" (BD, con pruebas de dinero).
2. Los candidatos y las pistas en `statement_preview`, y la conversión al aplicar.
3. La UI de "¿A dónde fue?", de frontend o Antigravity.
