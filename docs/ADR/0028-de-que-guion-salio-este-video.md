# ADR-0028 · De qué guion salió este vídeo

**Estado:** Aceptada · 2026-09-13 · Cierra el hueco que deja [ADR-0027](0027-youtube-sesion-como-prueba.md)

## Contexto

El sistema sabía escribir un guion. Sabía renderizar un vídeo. No había ninguna
columna que dijera que **este** vídeo es **ese** guion.

La consecuencia no era teórica. `publications.media_path` existía desde la
migración [0008](../../packages/db/migrations/0008_publicacion.sql) y **no lo
rellenaba nadie**, así que el adaptador de YouTube —terminado el mismo día,
[ADR-0027](0027-youtube-sesion-como-prueba.md)— no tenía archivo que subir.
Fallaba con «este envío no tiene ningún vídeo asociado», que era la respuesta
correcta y también un callejón sin salida: todo lo demás estaba, y no se podía
publicar nada.

El planificador de envíos tenía a mano una salida tentadora —coger el render más
reciente del proyecto— y es exactamente la que no se podía tomar. Publicar el
vídeo de ayer con el texto de hoy es peor que no publicar: nadie lo mira dos
veces para descubrirlo.

Había además una segunda pregunta escondida detrás de la primera. De un guion no
sale _un_ archivo: salen 9:16, 1:1 y 16:9. Aunque existiera el enlace, seguiría
faltando saber **cuál de ellos va a cada cuenta**.

## Decisión

### 1 · El enlace vive en el timeline

`video_edls.script_id` (migración
[0020](../../packages/db/migrations/0020_guion_del_video.sql)), con `on delete
set null`. Dos razones, y ninguna es de comodidad:

- **De un guion salen varios archivos y varios envíos**, uno por plataforma.
  Guardar el enlace en el envío obligaría a repetir la misma respuesta en cada
  fila y a mantenerlas de acuerdo entre ellas.
- **El timeline es el activo reutilizable** ([ADR-0006](0006-edl-intermedia.md));
  el render es derivado y desechable. Lo que hay que poder reconstruir es «de qué
  guion salió este montaje», y eso tiene que sobrevivir a que se borren los MP4.

`set null` y no `cascade`: borrar un guion no puede llevarse por delante un vídeo
que quizá ya está publicado. El montaje queda huérfano y **se ve** que lo está,
que es la verdad de lo que pasó.

### 2 · Montar el guion no gasta ni un token

El paso nuevo (`video.plan_script`) lee el guion de la base y lo convierte en un
EDL con la plantilla que ya existía. No hay modelo en medio: el guion ya está
escrito, y volver a pedirle a un LLM que lo trocee en escenas sería pagar por
deshacer un trabajo hecho ([ADR-0014](0014-prioridad-coste-cero.md)).

Es **idempotente**: un guion que ya tiene timeline devuelve el que hay. El reloj
llama a esto a diario, y un timeline por vuelta sería un render por vuelta y, al
final, el mismo vídeo publicado varias veces.

El identificador del guion entra en el `slug`, porque el nombre del archivo sale
de ahí: dos timelines con el mismo slug escribirían el mismo MP4 y el segundo se
llevaría por delante al primero **sin que nada avisara**.

### 3 · La atribución se reconstruye al montar

`scripts.sections` guarda `{heading, text}` y nada más. La fuente de cada
afirmación vive aparte, en `scripts.citations`, que ata cada frase con el
hallazgo que la respalda.

Al construir las escenas se juntan las dos cosas: la sección que contiene el
texto de una cita hereda la etiqueta de **su** fuente, y esa etiqueta acaba
pintada en pantalla y anotada en `provenance`. Una consulta más, cero tokens, y
el vídeo se puede auditar sin volver al guion.

### 4 · Qué formato va a cada sitio

`ASPECTOS_POR_PLATAFORMA` en `packages/video/src/edl.ts`, junto a `SAFE_AREA`,
que es donde ya vivía el conocimiento sobre la interfaz de cada plataforma. No
podía ir en `publish`, que solo depende de `core` y no conoce el tipo `Aspect`.

Es una **lista de preferencia** y no un formato único a propósito: el sistema
renderiza lo que el timeline pida, que puede no incluir el preferido, y subir un
1:1 a YouTube es infinitamente mejor que no subir nada. YouTube es el único con
dos respuestas legítimas —16:9 es un vídeo del canal, 9:16 corto es un Short— y
se prefiere el horizontal porque es el formato del canal.

Cuando no hay ningún archivo, la función devuelve `null` y no un formato
cualquiera: quien pregunta necesita distinguir «este sitio prefiere otra cosa» de
«no hay vídeo», y las dos respuestas llevan a sitios muy distintos.

### 5 · Un envío sin vídeo se planifica igual, y avisa

No se esconde ni se omite. El envío se crea con `media_path` a nulo y se emite
`publish.sin_video` en el momento de planificar.

Avisar al planificar es avisar **cuando todavía se puede renderizar**. El
adaptador se enteraría minutos u horas después, cuando ya solo queda mirar un
error.

## Alternativas descartadas

- **El envío apuntando directamente al render** (`publications.render_id` como
  única verdad). Se descartó por lo de arriba: la misma respuesta repetida en N
  filas, y el enlace se pierde en cuanto se borra el MP4. `render_id` se rellena
  igual, pero como **caché de la decisión**, no como el enlace.
- **Coger el render más reciente del proyecto.** Es la que hace que se publique
  el vídeo equivocado, y el fallo es silencioso.
- **Pedirle a un modelo que ate guion y vídeo.** Un enlace factual no se infiere;
  se escribe cuando se crea la cosa.
- **Renderizar en un run aparte**, como hace `drive.sync` con
  `media.understand`. Se consideró y se dejó: en producción `WORKER_LANES` drena
  `inline,heavy`, así que el paso pesado termina dentro del mismo run, y
  `VIDEO_DIGEST_WORKFLOW` ya tenía esa misma forma. Además es honesto que un
  ciclo diario que solo produjo texto **no** se dé por terminado con éxito.

## Consecuencias

**Buenas.** La cadena `guion → vídeo → envío` está cerrada: `CONTENT_WORKFLOW` y
`PLAN_WORKFLOW` (los dos en versión 2) terminan con un MP4, y el envío que se
planifica apunta a él. YouTube ya tiene qué subir. La atribución de fuentes llega
a la pantalla sin gastar cuota.

**Malas.** Dos pasos más en los dos ciclos que más se ejecutan, uno de ellos en
el carril pesado. El coste es de CPU, no de dinero ([ADR-0023](0023-presupuesto-vercel.md)).

**A vigilar.** La tabla de preferencias por plataforma es conocimiento sobre
productos de terceros, o sea que caduca. Vive en un solo sitio y con sus razones
escritas justamente para que revisarla sea leer veinte líneas.
