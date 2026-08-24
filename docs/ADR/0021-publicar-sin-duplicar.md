# ADR-0021 · Publicar sin duplicar: `undefined` no es `null`

**Estado:** Aceptada · 2026-08-24 · Desarrolla [ADR-0013](0013-publicacion-hitl.md)

## Contexto

Publicar es la única acción de todo el sistema que no se puede deshacer. Un
render malo se borra, un hallazgo equivocado se corrige, un guion se reescribe.
Un vídeo publicado ya lo ha visto alguien.

[ADR-0013](0013-publicacion-hitl.md) resolvió **quién autoriza**: un humano, a
través de la capacidad PUBLISH y la rampa de confianza. Dejó abierto algo más
sucio: **qué hacer cuando no se sabe si el envío llegó**.

Y ese caso no es raro. Es el caso normal. Una subida de vídeo dura minutos: la
función se queda sin tiempo, el socket se cae, la plataforma responde 502
después de haber aceptado el archivo. En todos esos casos el sistema tiene
exactamente la misma información —ninguna— y dos salidas opuestas.

## El error que casi cometo

La forma obvia de escribirlo es:

```ts
const previo = await publisher.buscar(marca)
if (previo) return previo        // ya estaba: no reenviar
await publisher.publicar(...)    // no estaba: reenviar
```

Se lee bien y está mal. Colapsa **tres** situaciones en dos ramas:

| Situación                      | Lo que se sabe    | Lo que hay que hacer |
| ------------------------------ | ----------------- | -------------------- |
| El envío llegó                 | Certeza de que sí | Cerrar               |
| El envío no llegó              | Certeza de que no | Reenviar             |
| **No se puede saber si llegó** | **Nada**          | **Preguntar**        |

El tercero cae en el `else` y se convierte en un reenvío. Y el tercero es
justo el que producen las plataformas reales: la mayoría no tiene claves de
idempotencia, así que la pregunta "¿llegó lo mío?" muchas veces **no tiene
respuesta**.

## Decisión

El puerto distingue los tres casos en el tipo:

```ts
findByIdempotency(key): Promise<PublishResult | null | undefined>
//                              ^ llegó        ^ no llegó  ^ NO SE PUEDE SABER
```

`undefined` no es un hueco ni un descuido: es una respuesta, y es la que
devuelven por defecto las plataformas sin adaptador probado. Con ella, el
sistema marca el envío como `needs_review`, avisa, y **no vuelve a intentarlo
solo**.

Un fallo al _consultar_ recibe el mismo trato que `undefined`. Si la consulta
falla, no se sabe nada, y no saber nada obliga a parar.

## Lo que se sigue de ahí

**`send` no reintenta.** `retries: 0` en el spec del paso. Reintentar
automáticamente una acción irreversible es la vía más rápida a la doble
publicación: un timeout no dice que la petición fallara, solo que no llegó la
respuesta. La recuperación existe, pero va por otro sitio y pregunta antes.

**Un error de red deja la fila en `publishing`, no en `failed`.** El estado
`publishing` representa el hueco entre "he mandado la petición" y "sé que
llegó". Sin ese estado en los datos, ese hueco no existe para el sistema y no
puede distinguir un envío en vuelo de uno que nunca salió. Bajarlo a `failed`
invitaría a reenviar sin comprobar.

**El estado se mueve antes de tocar la red.** Si el proceso muere durante el
envío, la fila ya dice "esto estaba en vuelo". Es el mismo razonamiento que en
[ADR-0020](0020-carriles-de-computo.md) con la marca del disparo: lo que se
escribe _después_ de la acción arriesgada no se escribe cuando la acción
arriesgada mata al proceso.

**La reconciliación vive en el mantenimiento, no en el workflow de
publicación.** El caso que resuelve es precisamente aquel en el que ese
workflow murió sin llegar al final, y un mecanismo de recuperación que vive
dentro de lo que puede morir no recupera nada.

## La cuenta se verifica en cada envío

No al conectarla. Se le pregunta a la plataforma _quién eres_ antes de cada
publicación y se compara con lo que el canal registró.

Parece redundante y no lo es: un token puede reasignarse a otra cuenta sin que
nadie lo note, y el síntoma sería publicar el contenido de una marca en el canal
de otra — el fallo exacto que todo el aislamiento del sistema existe para
impedir ([ADR-0005](0005-aislamiento-multiproyecto.md)). Releer lo que tenemos
guardado no lo detecta nunca, porque lo guardado sigue diciendo lo mismo.

## El destino por defecto publica en ninguna parte

Sin ninguna cuenta conectada queda un `DryRunPublisher` que recorre el circuito
entero —aprobar, verificar la cuenta, enviar, reconciliar— y no manda nada.

No es un doble de pruebas. Es el destino por defecto, y compra dos cosas:

1. El código más irreversible del sistema se puede estrenar contra un ensayo el
   día que se conecte una cuenta, en vez de estrenarse contra el público.
2. El fallo por defecto pasa a ser «no se publicó» en vez de «se publicó donde
   no tocaba». Si falta configuración, lo peor que pasa es que no salga nada.

Las plataformas reales se declaran como `NoConectado` con su motivo concreto
—faltan credenciales OAuth, falta pasar la auditoría— en vez de desaparecer del
catálogo. Un destino que no existe da «plataforma desconocida»; uno declarado
dice qué le falta.

## Un hueco que aparecería con o sin esto

Escribiendo las pruebas salió un fallo del motor que no tiene que ver con
publicar: **aprobar y reanudar son dos escrituras distintas**. La interfaz marca
la aprobación y después llama a `resumeApprovedStep`. Si se cae entre las dos —o
si alguien aprueba desde fuera de la interfaz— el paso se queda esperando un
permiso que ya tiene.

Desde fuera eso parece que el sistema te está esperando a ti, que es el fallo
más difícil de notar de todos porque no parece un fallo. El latido ahora barre
las aprobaciones decididas sin reanudar, por el mismo motivo por el que existe
el resto del segador: en un sistema que trabaja sin nadie mirando, todo lo que
puede quedarse a medias necesita a alguien que pase después a recogerlo.

## Consecuencias

**Buenas.** Publicar dos veces requiere ahora que fallen dos mecanismos
independientes. El circuito completo es ejecutable y está probado sin ninguna
credencial. Y el sistema nunca reintenta a ciegas algo que no puede deshacer.

**Malas.** Un envío que no se puede confirmar acaba en la mesa de alguien. Es
deliberado: molestar es más barato que duplicar.

**A vigilar.** Cada adaptador real que se escriba tiene que decidir
honestamente si puede implementar `findByIdempotency`. La tentación será
devolver `null` para que el sistema reintente solo. Devolver `null` sin poder
demostrarlo es exactamente el bug que este ADR existe para impedir.
