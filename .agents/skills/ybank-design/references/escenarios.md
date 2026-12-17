# Escenarios BDD y cómo probarlos

## Formato

En español, por pantalla, con la regla que protegen. Cubrir siempre:

1. El camino feliz.
2. **Las excepciones**: vacío, error al cargar, error al guardar, sin permiso, datos incompletos (sin tasa, sin límite, sin días de corte), casos límite (0, negativo, vencido, una sola moneda).
3. **El movimiento**: cuándo se anima *y cuándo NO* (al cargar, al navegar, al cambiar de elemento).
4. La comodidad: qué viene preseleccionado, qué se conserva si algo falla, cuántos toques cuesta.

```gherkin
Pantalla: Cuentas → tarjeta de crédito → "Próximo pago"

Regla: responde "¿cuándo y cuánto pago?"
  Escenario: tarjeta con días de corte y pago
    Dado una tarjeta con corte hace 3 días y pago en 6 días
    Entonces veo "Vence en 6 días · 5 dic" como dato principal
    Y debajo, en columnas DOP | USD, lo pendiente y el mínimo

  Escenario: no anoté el pago mínimo
    Entonces en su lugar veo "Anotar", que abre "Registrar corte"
    Y nunca un mínimo inventado ni 0

Regla: animar cambios, no presencias
  Escenario: al abrir la pantalla
    Entonces ninguna cifra se anima
  Escenario: pago el corte en pesos
    Entonces "Pendiente DOP" cambia animándose y "Pendiente USD", que no cambió, no
```

Presentarlos al dueño **antes** de escribir código y esperar su OK.

## De escenario a prueba

| Qué decide el escenario | Dónde se prueba |
|---|---|
| Qué mostrar, qué opción viene elegida, textos ("Vence mañana") | Función pura en `src/lib/` o `*.ts` junto al componente, con Vitest (rojo → verde) |
| Que la pantalla lo muestra y el flujo funciona | Un `test(...)` E2E por escenario en `e2e/audit/NN-*.spec.ts`, títulos en español |
| Que el dinero quedó bien | En el mismo E2E, **en la BD** (`sql(...)`, `account_balance_check()`), no solo en pantalla |
| Que algo NO se anima | E2E: atributo de estado (`data-changed`, clase de animación) ausente al cargar y presente tras la acción |

Reglas de los E2E (ver `AGENTS.md` §7):
- Contra Supabase **local**; cada spec siembra sus datos con SQL y depende de `01` (usuario de auditoría).
- Fechas relativas a `public.today_rd()` para que pasen cualquier día del mes.
- Nunca `waitForTimeout`: esperar al estado real (`expect.poll`, `toBeVisible`).
- Errores de red simulados con `page.route` (p. ej. abortar el POST de la server action) para probar "si falla, no se pierde lo escrito".
- Capturas con `E2E_EVIDENCE=1` (`snap(page, 'NN-nombre', errors)`) para revisar el diseño.
- Bug conocido sin arreglar: test aparte con `test.fail('KNOWN BUG …')`.
