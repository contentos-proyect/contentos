# ADR-0013 · Publicación con humano en el bucle

**Estado:** Aceptada · 2026-08-19

## Contexto

El documento maestro contempla `AUTONOMÍA = COMPLETA`, donde el sistema investiga, crea, edita, programa, **publica**, analiza y aprende sin intervención.

Publicar es la única acción del sistema que es a la vez **irreversible**, **pública** y capaz de **costar una cuenta**.

## Decisión

**`PUBLISH` pasa siempre por el `PolicyEngine`**, incluso en autonomía completa. Y la autonomía no es un interruptor: es una **rampa de confianza** por proyecto y por tipo de acción.

```
Nivel 0   Propone. Tú ejecutas.
Nivel 1   Prepara y deja en borrador. Tú apruebas de un clic.
Nivel 2   Ejecuta y te avisa. Ventana de deshacer de N minutos.
Nivel 3   Ejecuta en silencio. Solo informa en el resumen.
```

- Sube un nivel tras **K aprobaciones consecutivas sin corrección** (K configurable, por defecto 10).
- Baja **de golpe al nivel 0** ante un rechazo, una corrección sustancial o un incidente.
- `DELETE`, `FINANCIAL` y `ADMIN` **nunca** llegan al nivel 3. Está codificado, no es configurable.
- Una acción cuya cadena de origen incluye contenido no confiable **arranca siempre en nivel 0** ([ADR-0009](0009-defensa-inyeccion-prompts.md)).

## Por qué no autonomía total desde el principio

**1. Riesgo de baneo.** Las plataformas detectan patrones automáticos. Una cuenta madura restringida o cerrada es a veces irrecuperable, y el valor que se pierde no es el post: es el histórico.

**2. La calidad no se conoce todavía.** Antes de tener 20 o 30 piezas revisadas, nadie —ni tú ni yo— sabe si el contenido generado está a la altura de tus marcas. Publicar en silencio antes de saberlo es apostar la reputación de la marca contra una hipótesis sin datos.

**3. Los errores factuales existen.** El FactCheck reduce mucho el riesgo; no lo elimina.

**4. La rampa da lo mismo, más tarde y más seguro.** Si el sistema acierta, en unas semanas está en nivel 2 o 3 y el resultado práctico es idéntico al de haber activado la autonomía total el primer día — pero **con la evidencia de que funciona**. Si no acierta, te has ahorrado el desastre.

Esta es la diferencia entre configurar la confianza y **ganarla**.

## Además: verificación de destino

Antes de cada publicación, tres comprobaciones encadenadas:

1. `social_accounts.project_id` coincide con el scope del run.
2. El token resuelve a un `external_account_id` que coincide con el guardado. **Si no coincide, se aborta.**
3. El `handle` devuelto coincide con el declarado.

La segunda es la que de verdad protege: detecta que se reconectó una cuenta distinta sin actualizar el proyecto, que es el camino realista hacia "publicó en la cuenta equivocada". Se revalida en **cada** publicación, no solo al conectar.

## Sobre X (Twitter)

Caso aparte, por coste y no por riesgo. Si se confirma que la escritura por API tiene un coste mensual apreciable, **es la única plataforma de la lista con coste fijo relevante**.

**Recomendación:** aplazar a la fase 6.5 y decidir con datos de las otras cuatro redes. Si el retorno de X para tus marcas no lo justifica, no integrarla es una decisión perfectamente válida — y ahorra más que cualquier optimización de tokens que podamos hacer.

## Alternativas descartadas

**Autonomía total configurable desde el día uno.** Es lo que pedía el documento. Descartado en su forma literal por los cuatro motivos de arriba. **La rampa llega al mismo sitio**, con evidencia en vez de fe.

**Aprobación manual para siempre.** Descartado en el otro extremo: anula la promesa del sistema. La rampa evita ambos extremos.

## Consecuencias

**A favor**

- Riesgo irreversible acotado mientras el sistema demuestra su calidad.
- La autonomía crece con evidencia medible, no con una casilla.
- El "publicó en la cuenta equivocada" se vuelve estructuralmente imposible.

**En contra**

- Las primeras semanas hay que aprobar contenido. _Es una función, no un defecto_: es cuando más vas a aprender sobre qué ajustar.
- Hay que construir la cola de aprobaciones y el seguimiento de la rampa. Trabajo real, en la fase 6.
