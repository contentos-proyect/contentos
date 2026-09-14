# ADR-0027 · La sesión de subida como prueba (YouTube)

**Estado:** Aceptada · 2026-09-13 · Responde a [ADR-0021](0021-publicar-sin-duplicar.md)

## Contexto

[ADR-0021](0021-publicar-sin-duplicar.md) termina con un aviso: cada adaptador
real que se escriba tiene que **decidir honestamente si puede implementar
`findByIdempotency`**, y la tentación será devolver `null` —"no llegó"— para que
el sistema reintente solo.

YouTube es el primer adaptador real, así que es el primero que tiene que
contestar. Y la respuesta de partida es mala: **la API de YouTube no tiene claves
de idempotencia**. Se le puede mandar dos veces el mismo vídeo y las dos veces lo
publica. Preguntar «¿llegó lo mío?» no tiene respuesta directa.

Lo que sí existe es el **protocolo de subida reanudable**, que es como se suben
los vídeos de todas formas:

1. `POST …/upload/youtube/v3/videos?uploadType=resumable` con los metadatos →
   Google devuelve una **URI de sesión** en la cabecera `Location`.
2. `PUT <uri de sesión>` con los bytes → cuando termina, devuelve el vídeo.

Y el paso que lo cambia todo: **esa sesión se puede consultar**. Un `PUT` con
`Content-Length: 0` y `Content-Range: bytes */TOTAL` contesta una de tres cosas:

| Respuesta               | Lo que significa                        |
| ----------------------- | --------------------------------------- |
| `308 Resume Incomplete` | Tengo N bytes de M. El vídeo no existe. |
| `200` / `201`           | Esto ya terminó; aquí está el vídeo.    |
| `404` / `410`           | No sé de qué sesión me hablas.          |

## Decisión

**Se apunta la URI de sesión antes de mandar un solo byte**, en la propia fila
del envío (`publications.upload_session`, migración
[0019](../../packages/db/migrations/0019_sesion_de_subida.sql)). Con eso,
`findByIdempotency` puede contestar los tres casos del puerto **con prueba**:

| Lo que se encuentra         | Respuesta       | Por qué se puede demostrar                                                               |
| --------------------------- | --------------- | ---------------------------------------------------------------------------------------- |
| No hay sesión apuntada      | `null`          | La sesión se apunta **antes** de enviar. Sin fila no hubo bytes; sin bytes no hay vídeo. |
| La sesión dice `308`        | `null`          | Lo afirma YouTube: no tiene el archivo entero, así que no ha publicado nada.             |
| La sesión devuelve el vídeo | `PublishResult` | Es el vídeo. No hay nada que interpretar.                                                |
| `404`, `410`, u otra cosa   | `undefined`     | La sesión caduca (una semana). Que ya no exista **no dice** si terminó o no.             |
| La consulta falla por red   | `undefined`     | No saber nada obliga a parar ([ADR-0021](0021-publicar-sin-duplicar.md)).                |

El orden de las escrituras es lo único que hace válida la primera fila, y por eso
está probado aparte: hay una prueba que tumba la subida a propósito y comprueba
que la sesión quedó apuntada igual.

Se guarda también el **tamaño en bytes**, porque la consulta de estado lo exige
(`Content-Range: bytes */TOTAL`). Sin él la sesión sería inconsultable, o sea
inútil.

## Lo que esto NO resuelve

La sesión caduca a la semana. Un envío que muere y se consulta once días después
recibe `404` → `undefined` → mesa de alguien. Es correcto, y sigue siendo el
peor caso: molestar es más barato que duplicar.

## Por qué el publicador se arma dentro del paso

`buildPublishStack` monta los destinos al arrancar el proceso, con lo que hay en
el entorno. No sirve aquí: la credencial de YouTube es **del proyecto**, vive
cifrada en la base ([ADR-0008](0008-gestion-de-secretos.md)) y se renueva sobre
la marcha. Un publicador construido al arrancar no tiene ni proyecto ni
transacción con la que leerla.

De ahí una fábrica (`publish/vivo.ts`) que arma el adaptador **dentro** del paso,
que es el único sitio donde existen las dos cosas. Desde fuera sigue siendo un
`Publisher` y nadie más se entera. Dos reglas la acompañan:

- **Si la fábrica falla, cae en el declarado.** Un destino nulo sería un camino
  distinto y sin explicación; `NoConectado` al menos dice qué falta, y el envío
  no sale. Publicar de menos es recuperable.
- **Sigue detrás de `PUBLISH_LIVE`.** Tener la cuenta conectada no basta. El
  estreno de lo único irreversible del sistema no debería depender de que alguien
  recuerde que conectó una cuenta hace tres semanas.

## Lo que se deja sin decidir a propósito

Tres campos de la API son declaraciones sobre el canal de Alberto, no detalles
técnicos, y decidirlos por él sería decidir sobre su canal
([«no decidir por el negocio»](../../apps/web/CLAUDE.md)):

- **`containsSyntheticMedia`** no se rellena sola. Un vídeo compuesto de imágenes
  generadas y uno que él grabó con una cámara y solo pasó por aquí para montarse
  no son la misma declaración. Sin `YOUTUBE_CONTENIDO_SINTETICO`, el campo no
  viaja y manda la configuración del canal.
- **`selfDeclaredMadeForKids`** no se envía nunca; aplica el ajuste del canal.
- **`categoryId`** por defecto es `22` («Gente y blogs»), la neutra, y se cambia
  con `YOUTUBE_CATEGORY_ID`.

También se deja fuera **`tags`**: los hashtags ya viajan en la descripción, que
es donde YouTube los muestra, y el límite total de caracteres de las etiquetas no
está documentado con precisión suficiente para recortarlas sin adivinar.

## Una corrección a lo que teníamos escrito

`docs/INTEGRATIONS.md` decía que una subida cuesta **1600 unidades** de las 10 000
diarias, o sea seis vídeos al día, y que haría falta un sistema de reserva de
cuota entre proyectos. **Es falso a día de hoy** (verificado contra la
documentación oficial el 13/09/2026): `videos.insert` consume **1 unidad de una
bolsa propia de 100 subidas diarias** por proyecto de Google Cloud, separada de
la bolsa general. Cien vídeos al día, no seis.

El mecanismo de reparto de cuota que asumían INTEGRATIONS §3 y la fase 6 del
roadmap **no hace falta**. Queda como recordatorio de por qué existe el registro
de verificación: lo que se dio por bueno sin comprobar aguantó tres semanas.

## Consecuencias

**Buenas.** El primer adaptador real contesta las tres ramas del puerto con
prueba, no con optimismo. La prueba sobrevive a la muerte del proceso, que es el
caso que la hace falta. El mecanismo (`MemoriaDeSubida`) es un puerto, así que la
siguiente plataforma que tenga algo consultable lo reutiliza sin tocar la base.

**Malas.** Una columna más en `publications` que solo usa una plataforma. Se
asume: es `jsonb`, y lo que guarde TikTok el día que llegue no será un `alter
table` nuevo.

**A vigilar.** Nada de esto se ha ejecutado contra la API real todavía: está
probado contra dobles construidos a partir de la documentación. La primera subida
de verdad va en `DRY_RUN` y con `PUBLISH_LIVE` apagado hasta verla entera.

**El hueco que quedaba, ya cerrado.** `publications.media_path` no lo rellenaba
nadie: no había enlace entre un guion y el vídeo renderizado a partir de él. El
adaptador fallaba con un error claro («este envío no tiene ningún vídeo
asociado») en vez de coger el render más reciente y arriesgarse a publicar el
vídeo equivocado. Ese enlace es ahora `video_edls.script_id`, y el planificador
elige además **qué formato** va a cada cuenta
([ADR-0028](0028-de-que-guion-salio-este-video.md)).
