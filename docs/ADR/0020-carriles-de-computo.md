# ADR-0020 · Tres carriles de cómputo, y quién drena cada uno

**Estado:** Aceptada · 2026-08-24 · Consecuencia de [ADR-0019](0019-multimedia-en-la-nube.md) · El latido cada minuto lo sustituye [ADR-0023](0023-presupuesto-vercel.md)

## Contexto

[ADR-0019](0019-multimedia-en-la-nube.md) sacó el cómputo multimedia del
ordenador del usuario. Eso deja una pregunta abierta y urgente: **sondar un
vídeo de una hora, extraer su audio o codificar un render duran minutos**, y una
función serverless de Vercel muere a los 300 segundos.

Hasta ahora ese trabajo iba a un carril llamado `local` que drenaba un worker en
la máquina de casa. Con esa máquina apagada —que es el estado normal— el trabajo
simplemente esperaba. Nadie lo hacía.

## Decisión

Tres carriles, nombrados por **la naturaleza del trabajo**, no por dónde acaba
corriendo:

| Carril   | Qué lleva                                             | Quién lo drena               |
| -------- | ----------------------------------------------------- | ---------------------------- |
| `inline` | Pasos cortos: red, SQL, una llamada a un modelo       | Vercel, cada minuto          |
| `heavy`  | Pasos largos: sondar vídeo, extraer audio, renderizar | GitHub Actions, bajo demanda |
| `local`  | Material que NO debe salir de la máquina              | Worker de casa · **opt-in**  |

El antiguo `container` se renombra a `heavy`. El nombre importa: `container`
describía una tecnología, y ató el diseño a ella. `heavy` describe el trabajo, y
deja libre quién lo ejecuta — hoy Actions, mañana un contenedor o una máquina
propia, sin tocar un solo workflow.

`local` deja de ser el destino del trabajo pesado y pasa a significar solo lo que
su nombre dice: aquí, y por privacidad. Es **opt-in**; nada lo usa por defecto.

## El disparo es bajo demanda, y esa es la decisión difícil

GitHub Actions da 2.000 minutos al mes en repositorios privados. La forma obvia
de drenar una cola es un cron:

```
cada 15 min × 2 min por arranque × 24 h × 30 días ≈ 5.760 min/mes
```

Casi el triple del límite, **sin haber hecho nada útil** — la mayoría de esas
ejecuciones encontrarían la cola vacía. Un cron que pregunta es más caro que el
trabajo que despacha.

Así que no se pregunta desde fuera. El **latido barato** —el que ya corre cada
minuto en Vercel, y que ya está pagado— mira la cola y **solo cuando hay trabajo
pesado** despierta al corredor:

```
pg_cron (1/min) → /api/worker/tick → ¿hay jobs en `heavy`?
                                      └── sí → repository_dispatch → Actions
```

Se paga por trabajo hecho, no por preguntar si lo hay.

Se eligió `repository_dispatch` y no `workflow_dispatch` porque el primero no
necesita saber el nombre del fichero ni la rama: se puede renombrar o mover el
workflow sin romper el disparador.

## Tres detalles que no son opcionales

**El silencio mínimo.** Un corredor tarda cerca de un minuto en estar listo. Sin
un intervalo mínimo entre disparos, cada latido volvería a encontrar la cola
llena y encendería otra máquina: cinco trabajos, cinco máquinas, y la cuota del
mes en una tarde. Cinco minutos de silencio por defecto.

**La marca se pone antes de disparar, no después.** Si se pusiera después, un
disparo fallido dejaría el hueco abierto y el siguiente latido lo reintentaría
de inmediato — que es exactamente cuando GitHub está devolviendo 403 por límite
de API. Fallar consume el silencio igual que acertar.

**Un disparo que falla no tumba el latido.** `dispatchHeavy` nunca lanza. Un
corredor que no arranca retrasa el trabajo pesado; un latido que revienta detiene
**todo**, incluida la programación del resto del sistema.

Y el corredor no se despierta a sí mismo: solo dispara quien no está drenando ya
ese carril, y solo desde dentro del cerrojo del tick, para que dos latidos
solapados no enciendan dos máquinas.

## Red de seguridad

El workflow también responde a un cron de cada seis horas. No es el mecanismo
principal: es lo que recoge la cola si un disparo se pierde, en vez de dejar el
trabajo ahí para siempre. Cuatro ejecuciones al día caben de sobra en la cuota.

Y sigue existiendo la salida manual: `npm run worker:heavy` drena el carril
desde cualquier máquina, sin depender de nada de esto.

## Consecuencias

**Buenas.** El trabajo largo ocurre con el ordenador del usuario apagado, que es
el requisito del que cuelga todo el producto. Sigue costando cero. Y el sistema
no queda atado a GitHub: `HeavyDispatcher` es un puerto de un método.

**Malas.** El trabajo pesado tiene ahora una latencia de arranque de en torno a
un minuto, más el silencio mínimo. Para renderizar un vídeo no importa; sería
inaceptable para algo interactivo, y por eso nada interactivo va en este carril.

**A vigilar.** Si el volumen de trabajo pesado crece hasta agotar los 2.000
minutos, la salida no es pagar Actions: es mover el drenaje a un contenedor de
larga duración. El puerto ya lo permite; solo cambia quién implementa
`HeavyDispatcher`.

**Sin configurar no es un error.** Sin `GITHUB_DISPATCH_TOKEN` no se despierta a
nadie y el carril espera a que lo drene otro. El sistema arranca igual.
