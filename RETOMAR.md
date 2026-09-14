# Retomar

> Última sesión: **13 de septiembre de 2026**. 1015 pruebas en verde, todo
> commiteado y empujado a `main` en `contentos-proyect/contentos`.

## Arrancar otra vez

```bash
cd "C:\Users\Alberto Local\Desktop\ContentOS"
npm install
npm run db:migrate
npm run dev
```

Y abrir http://localhost:3100. No hace falta Docker, ni cuentas, ni claves.
La base local persiste en `.data/contentos` con lo que ya se investigó.

**Trampa que cuesta media hora, y es peor de lo que parece:** PGlite es una
base EN PROCESO. Si el servidor de desarrollo la tiene abierta mientras la CLI
migra, cada uno trabaja sobre su copia en memoria y el último en volcar pisa al
otro. El síntoma desconcierta: la migración dice «aplicada», el registro queda
escrito, y la tabla **no existe**.

Así que: **parar el servidor SIEMPRE antes de migrar**. Si ya ha pasado, la
salida es reaplicar —las migraciones son idempotentes:

```bash
npx tsx scripts/reaplicar-migracion.mjs 0016_objetos && npm run db:migrate
```

Y si el puerto queda ocupado, liberarlo por puerto, no por nombre de proceso:

```bash
powershell -c "Get-NetTCPConnection -LocalPort 3100 -State Listen | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force }"
```

## Lo primero que hay que probar: háblale a GINO

`/projects/<proyecto>/gino`, la primera entrada de la barra lateral. Se le
pregunta y se le manda, en una frase:

| Escribe esto                                       | Hace esto                                        |
| -------------------------------------------------- | ------------------------------------------------ |
| `dame un resumen de las últimas publicaciones`     | Lee las publicadas y las agrupa por cuenta       |
| `qué se ha publicado en la última hora`            | Lo mismo con la ventana que digas                |
| `qué toca hoy`                                     | El hueco del plan de hoy y el siguiente          |
| `cuánto he gastado esta semana`                    | El gasto por categoría, gratis contra de pago    |
| `genera una imagen de un plato de pasta servido`   | Encola el ciclo de imagen con ese prompt         |
| `adapta la última imagen a historia`               | Recorta la última imagen al lienzo que digas     |
| `ponle un titular que diga «Abrimos los domingos»` | Compone ese texto encima de la última imagen     |
| `investiga` · `dame ideas` · `haz el plan`         | Lanza el ciclo correspondiente                   |
| `monta el vídeo del guion`                         | Monta en vídeo el último guion, sin gastar cuota |
| `pausa el proyecto` · `reanuda`                    | Para y arranca el motor de ese proyecto          |

Tres cosas que conviene saber de él antes de juzgarlo:

- **Entiende una lista cerrada** (veinte cosas: once de leer, nueve de hacer)
  y cuando no se aclara lo dice y pone ejemplos. Es deliberado, no una versión
  provisional: una frase que se traduce a una acción arbitraria es una inyección
  de prompt con interfaz de chat ([ADR-0003](docs/ADR/0003-orquestacion-determinista.md),
  [ADR-0009](docs/ADR/0009-defensa-inyeccion-prompts.md)).
- **Lo que las reglas no reconocen, lo traduce un modelo** —si hay clave— y lo
  traduce a ese mismo menú, nunca a una acción libre
  ([ADR-0026](docs/ADR/0026-el-modelo-elige-ficha.md)). Así «píntame algo con una
  vaca en un campo de girasoles» acaba siendo una imagen. El texto que va al
  generador tiene que estar **en la frase**: si el modelo se lo inventa, se tira y
  GINO pregunta de qué. Sin clave configurada no pide nada y enseña el menú, que
  es como funcionaba antes.
- **No publica.** No existe esa habilidad. Investiga, escribe, dibuja y
  planifica —gestos reversibles—; sacar algo a internet sigue pasando por el
  visto bueno ([ADR-0013](docs/ADR/0013-publicacion-hitl.md)).
- **No inventa números.** Cada cifra sale de una consulta. Si no hay datos, lo
  dice: «todavía no hay nada publicado que medir».
- Para que **genere imágenes de verdad** hacen falta las dos variables de
  Cloudflare (abajo). Sin ellas encola el trabajo y el paso falla con un mensaje
  que dice exactamente qué falta, que es lo correcto: no se finge una imagen.

## Dónde se quedó

| Fase                   | Estado                                                      |
| ---------------------- | ----------------------------------------------------------- |
| 0 · Cimientos          | completa                                                    |
| 1 · Fundación          | completa                                                    |
| 2 · Investigación      | completa · **Drive barre solo; falta conectar la cuenta**   |
| 3 · Ingesta multimedia | completa · se sube desde el navegador hasta 8 MB            |
| 4 · Motor de vídeo     | completa: Remotion + FFmpeg                                 |
| 5 · Contenido          | completa: ideas, guiones y textos, con guardarraíles        |
| 6 · Publicación        | motor + **YouTube** + el vídeo enlazado · falta subirlo     |
| 7 · Aprendizaje        | completa: métricas y análisis · faltan datos que analizar   |
| 8 · Plan de 30 días    | completa: plan versionado, adaptación y calendario          |
| 9 · Imagen             | genera y adapta a los cuatro lienzos · **clave Cloudflare** |
| 10 · GINO              | completa: entiende, traduce lo raro, responde y ejecuta     |
| **Producto (web)**     | **14 pantallas conectadas al motor**                        |

**1015 pruebas en verde** en 52 ficheros (`npm test`). Lint, formato, tipos y
build limpios (`npm run verify`).

En la base local ya existen dos proyectos: _Vacas_, con investigación
autónoma activa y 60 hallazgos reales de un RSS público, y _Ropa infantil_,
vacío, que sirve de testigo del aislamiento.

**Decisiones que conviene conocer antes de tocar nada:**

- **El registro de módulos manda.** `apps/web/lib/modules.ts` es la única fuente
  sobre qué existe y en qué estado. Desde hoy eso no es una promesa escrita en un
  comentario: `apps/web/lib/rutas.test.ts` comprueba contra las carpetas que cada
  módulo tiene su pantalla, que ninguna pantalla se queda fuera del catálogo y
  que **ningún enlace del producto lleva a un 404**.
- **El aprendizaje no usa modelo.** Es estadística con tres umbrales, y se
  calla cuando la muestra no da. Un LLM siempre encontraría un patrón.
- **El ensayo no inventa métricas.** Devuelve `null`. Números falsos acabarían
  cambiando cómo escribe el sistema de verdad.
- **Las credenciales se cifran atadas al proyecto.** Copiar la fila a otro
  proyecto no sirve: no descifra.

## Lo que se hizo el 13 de septiembre

1. **Generar una imagen funciona de punta a punta y gratis.** Cloudflare Workers
   AI, los bytes al almacén de objetos (migración `0016`,
   [ADR-0024](docs/ADR/0024-objetos-pequenos-en-postgres.md)), un activo que
   apunta a ellos, el gasto apuntado como petición y la misma imagen dos veces no
   duplica nada. El estilo visual de la marca se añade al prompt sin repetirlo.
2. **GINO.** Capa de intención sin modelo y sin claves (95 pruebas), capa de
   respuestas que solo dice lo que ha leído de la base, y una sola acción de
   servidor por la que pasa todo lo que ejecuta. Cada turno queda guardado como
   un hecho del proyecto en `events`, así que lo que se le pide es auditable.
3. **Ningún enlace roto en todo el producto.** GINO salió enlazando a `/plan` y
   a `/aprendizajes`, que no existen. Arreglado, y con dos pruebas que impiden
   que vuelva a pasar en cualquier pantalla.
4. **Se sube un archivo desde el navegador** (imagen, audio, vídeo o documento,
   hasta 8 MB). Se guarda ANTES de procesarse, en una sola transacción: si fuese
   al revés, un vídeo subido con FFmpeg caído se perdería sin rastro. A una
   imagen se le miran los bytes y no la extensión, porque la ruta que sirve los
   objetos manda `nosniff` y un PNG etiquetado como JPEG no se vería nunca. Y el
   motor aprendió a leer del almacén: un activo sin ruta se vuelca a disco la
   primera vez que FFmpeg lo necesita, con el hash por nombre, así que la
   segunda vez sale gratis.
5. **Una imagen ya se adapta al lienzo de cada sitio.** Los generadores devuelven
   cuadrado y una historia son 1080×1920: publicar el cuadrado tal cual era dejar
   que recortase la plataforma, por el centro y sin avisar. Ahora lo decide el
   sistema, y es gratis —FFmpeg y aritmética, ni una clave—. El ajuste se elige
   solo: recorta cuando se pierde poco, difumina los lados cuando se perdería
   media imagen. Cada versión queda apuntada con de quién viene y en qué formato
   (migración `0017`), así que pedirla dos veces no vuelve a codificar nada. En la
   biblioteca, cada imagen lleva su desplegable —Historia, Muro, Cuadrado,
   Miniatura— con un «ya está» en las que existen.
6. **Y GINO sabe hacerlo hablando.** «adapta la última imagen a historia», «pásala
   a cuadrado», «recórtala para tiktok». Qué imagen no se dice en la frase: la
   coge de la biblioteca —la última original, nunca una derivada— y **dice cuál ha
   cogido**, para que equivocarse se vea en la misma respuesta. Si no se nombra
   formato no se inventa uno en silencio: usa Historia · 9:16 y lo cuenta. El
   vocabulario de lienzos es ahora uno solo, el mismo que usa el desplegable de la
   biblioteca. Y añadir una habilidad de hacer sin decir qué ciclo lanza ya no
   compila: la tabla de ciclos es `Record<Accion, …>`.
7. **Titulares y collages encima de la imagen, también gratis.** Era la pieza que
   faltaba entre generar una imagen y publicarla: casi nada se publica desnudo.
   Una tarjeta es **un EDL de un solo fotograma** —el mismo documento que
   describe un vídeo, congelado—, así que no hay un segundo compositor ni una
   segunda plantilla que sincronizar: la portada de un vídeo y la tarjeta que lo
   acompaña salen del mismo sitio. El texto va por **ASS**, el camino de los
   subtítulos, y no por `drawtext`, que en este repositorio ya se estrelló contra
   el escapado. El fondo pasa antes por el mismo encuadre que el recorte al
   lienzo, y en un collage **cada viñeta se encuadra a su propia caja**, no al
   lienzo entero. En la biblioteca hay un formulario, y GINO lo entiende
   hablando: «ponle un titular que diga «Abrimos los domingos» en cuadrado». El
   titular se pide entre comillas porque es texto literal, y una palabra de
   formato dentro del titular ya no cambia el formato del rótulo.
8. **Dejas el vídeo en una carpeta de Drive y el sistema lo recoge.** Era el
   único agujero que quedaba para el material grande: el navegador sube hasta
   8 MB y un vídeo de media hora no cabe. Ahora un activo puede decir dónde está
   su contenido de **tres** formas —disco, almacén, o `drive:<id>@<versión>`
   (migración `0018`, [ADR-0025](docs/ADR/0025-material-donde-esta.md))—, y quien
   necesita los bytes los pide en ese orden. Lo que cabe en 8 MB entra en el
   almacén y se comporta igual que una subida; lo que no, se queda apuntando a
   Drive y se trae cuando hace falta. El `checksum` sigue siendo el SHA-256 de
   los bytes de verdad —no el MD5 que regala Drive—, así que el mismo vídeo
   subido antes desde el móvil y visto después en la carpeta es **una** fila. La
   carpeta decide qué pasa con lo nuevo (`on_new`), y con «procesarlo entero»
   arranca sola la transcripción y la comprensión. Lo que no se pudo traer
   —demasiado grande, tipo no tratado, documento nativo de Google— deja un
   evento con su motivo y **no se marca como visto**, así que subir el techo lo
   recoge en el siguiente barrido. Un fallo de una carpeta se escribe en su fila
   y se enseña en Conexiones, donde además hay un botón «Sincronizar ahora».
   Trece pruebas, con el doble puesto en `fetch` y no en el cliente: la
   construcción de la consulta, la paginación, la descarga en streaming y el
   hash se ejecutan de verdad.

9. **GINO entiende frases que no están en su tabla.** Era lo último que le
   faltaba. Las reglas siguen mandando y siguen siendo gratis: solo lo que no
   reconocen llega a un modelo, y ese modelo hace UNA cosa —elegir una de las
   veinte fichas del menú, o decir que ninguna
   ([ADR-0026](docs/ADR/0026-el-modelo-elige-ficha.md))—. Tres cierres que es lo
   que permitió abrir esa puerta: la clave se valida contra un
   `Record<Habilidad, …>` (una habilidad nueva sin describir no compila), el
   texto que va al generador de imágenes tiene que aparecer **en la frase**
   —comparado sin tildes y sin caja, así que «Una Vaca» vale y «un logotipo de
   Coca-Cola» que nadie escribió no—, y los cuatro lienzos los sigue leyendo la
   función determinista de siempre. Cuando actúa por una traducción lo dice, para
   poder desautorizarlo a tiempo. Sin clave, devuelve `null` sin pedir nada y
   GINO enseña el menú como hasta hoy. Once pruebas, y las que importan son las
   de cuando se equivoca.

10. **YouTube ya tiene adaptador real, y con prueba.** Era el que tenía que
    contestar la pregunta que [ADR-0021](docs/ADR/0021-publicar-sin-duplicar.md)
    deja abierta a cada plataforma: ¿puedes saber, sin adivinar, si tu envío
    llegó? YouTube no tiene claves de idempotencia —el mismo vídeo mandado dos
    veces se publica dos veces—, pero su subida reanudable deja una **sesión que
    se puede consultar**. Así que la sesión se apunta en la fila del envío
    (migración `0019`) **antes de mandar un solo byte**, y con eso las tres
    respuestas del puerto se demuestran en vez de suponerse: sin sesión apuntada
    no hubo bytes, un `308` es el propio YouTube diciendo que no lo tiene entero,
    y una sesión caducada es «no se puede saber» y va a la mesa de alguien
    ([ADR-0027](docs/ADR/0027-youtube-sesion-como-prueba.md)). El publicador se
    arma **dentro del paso**, porque la credencial es del proyecto y vive cifrada;
    si armarlo falla, cae en el declarado y el envío no sale. Sigue detrás de
    `PUBLISH_LIVE`. De paso salió que `docs/INTEGRATIONS.md` mentía: una subida no
    cuesta 1600 unidades de 10 000 —seis vídeos al día— sino **1 unidad de una
    bolsa propia de 100 subidas diarias**, así que el reparto de cuota entre
    proyectos que iba a construirse no hace falta. Y la renovación del token de
    Google, que estaba dentro del cliente de Drive, se movió a `google/acceso.ts`:
    dos copias del mismo refresco habrían sido arreglar una y dejar la otra
    caducando.

11. **Y ya hay vídeo que subir: el timeline recuerda de qué guion salió.** Era el
    hueco que dejaba al adaptador de YouTube sin archivo. El sistema sabía
    escribir un guion y sabía renderizar un vídeo, pero ninguna columna decía que
    ESTE vídeo es ESE guion, así que `publications.media_path` se quedaba a nulo.
    El enlace vive en el timeline (`video_edls.script_id`, migración `0020`) y no
    en el envío, por dos razones: de un guion salen varios archivos —9:16, 1:1,
    16:9— y varios envíos, uno por cuenta, y el timeline es el activo que
    sobrevive a que se borren los MP4 ([ADR-0006](docs/ADR/0006-edl-intermedia.md),
    [ADR-0028](docs/ADR/0028-de-que-guion-salio-este-video.md)). Montar el guion
    **no gasta ni un token** —el guion ya está escrito— y es idempotente: el reloj
    llama a diario y un timeline por vuelta acabaría siendo el mismo vídeo
    publicado varias veces. La atribución se reconstruye al montar: `sections`
    solo guarda texto, así que la fuente se saca de `citations` y acaba pintada en
    pantalla, gratis. Y hay una tabla nueva de **qué formato quiere cada sitio**,
    que es de preferencia y no de formato único: YouTube prefiere 16:9 porque es
    el formato del canal, pero un 9:16 corto es un Short y subirlo es
    infinitamente mejor que no subir nada. Si no hay ningún render, el envío se
    planifica igual y se emite `publish.sin_video` —avisar al planificar es avisar
    cuando todavía se puede renderizar—. `CONTENT_WORKFLOW` y `PLAN_WORKFLOW` van
    ya por la versión 2 y terminan en un MP4.

12. **Y quien aprueba ve lo que va a soltar.** El aviso de `publish.sin_video`
    solo servía si alguien lo leía, y la bandeja de aprobaciones enseñaba el
    nombre del paso —`publish.send`— y nada más: se podía dar el visto bueno a un
    envío sin archivo sin enterarse. Resultó que la columna que hacía falta ya
    existía desde la migración `0008`: `publications.run_id`, que no rellenaba
    nadie. Como la aprobación también guarda su `run_id`, con rellenarla se puede
    preguntar «qué envíos va a soltar esta aprobación» sin tocar el esquema. La
    tarjeta lista ahora cada envío —plataforma, cuenta, título— y marca en rojo
    los que no tienen vídeo. Aprobar a ciegas es lo único que esa pantalla existe
    para evitar.

13. **Y a GINO se le puede pedir el vídeo sin pagarlo dos veces.** Con el guion
    ya montable, faltaba poder decirlo: «monta el vídeo del guion». Antes, la
    única forma de llegar a un MP4 hablando era «escribe un guion», que lanza
    `content.cycle` entero y escribe uno NUEVO —tres llamadas a un modelo— para
    poder montarlo. El ciclo `video.cycle` son los dos últimos pasos de ese
    mismo ciclo sin los tres primeros, y esa resta es todo lo que aporta:
    montar no llama a ningún modelo. GINO lo dice en la respuesta («no gasta
    cuota»), mira antes si hay guion para poder contestar «no hay ninguno» en el
    momento en vez de encolar un ciclo que no haría nada, y avisa si ese guion
    ya tenía vídeo. No es programable a propósito: `content.cycle` ya termina en
    un MP4, así que un reloj que montara por su cuenta solo repetiría trabajo.

14. **Y el primer día ya no manda a arreglar lo que no está roto.** Con la cuenta
    de Google conectada y `PUBLISH_LIVE` apagado, un envío a YouTube fallaba
    diciendo «falta conectar la cuenta de Google en Conexiones». Está conectada:
    lo que falta es el pestillo. Ese motivo salía de la tabla del arranque, que
    solo ve el entorno y nunca ve credenciales, así que decía lo único que no
    podía saber. Quien acabara de conectar YouTube se iría a conectarlo otra vez
    y volvería a leer lo mismo. Ahora, sin pestillo, una plataforma que **sí**
    tiene adaptador contesta lo único que seguro falta —`PUBLISH_LIVE=true`— y
    las que no lo tienen siguen explicando lo suyo. Y se dice antes, no después,
    en los tres sitios donde se viene a mirar: Conexiones avisa con la cuenta ya
    conectada, Configuración enseña el **pestillo de publicación** al lado del de
    gasto —son la misma idea aplicada a las dos cosas que no se deshacen solas:
    pagar y publicar—, y GINO lo añade a «cómo está el sistema» cuando hay algún
    canal real conectado. El de ensayo no cuenta: ese no envía por diseño.

15. **Y la puerta ya no cuenta de más.** El login es lo único que se ve sin haber
    entrado, y enseñaba en pantalla el error de la base tal cual: cuando no
    responde, ese mensaje trae dentro el anfitrión y el usuario con los que se
    intentó conectar, y al crear la primera cuenta salía el «duplicate key value
    violates unique constraint» en bruto. Ahora el detalle va siempre al registro
    del servidor y a la pantalla solo fuera de producción. En local se diagnostica
    igual de rápido; desplegado, un desconocido ve «no se puede comprobar quién
    eres» y nada más.

16. **Y el modo autónomo ya llega solo a la bandeja.** Era el último metro, y
    faltaba entero: con el Estratega encendido el sistema investigaba,
    planificaba el mes, adelantaba el hueco del día, escribía su guion y montaba
    el vídeo —y ahí se paraba—. `encargateAction` programa mantenimiento,
    investigación, plan y aprendizaje, pero **nunca** el ciclo de publicación,
    así que la bandeja de aprobaciones se quedaba vacía para siempre y «gestiona
    el contenido durante los próximos 30 días» terminaba en un MP4 que nadie iba
    a ver. No valía con ponerle horario al publicador: la puerta de aprobación se
    abre **antes** de que corra el paso (`packages/engine/src/runner.ts:339`), así
    que correr «cada seis horas por si hay algo» habría creado una aprobación
    vacía cada vuelta —y una bandeja con ruido se aprende a ignorar—. Ahora el
    ciclo del plan termina en `plan.propose` (v3), que arranca un `publish.cycle`
    **aparte** —no pasos añadidos al propio ciclo: el envío se para a esperar a
    una persona, y eso dejaría el plan entero aparcado— y solo cuando hay a dónde
    y hay qué: canal conectado, vídeo montado y guion que pasó los guardarraíles.
    Una propuesta por guion, con marca de idempotencia, así que ofrecer dos veces
    la misma pieza no crea una segunda aprobación. Lo que **no** hace es publicar:
    la puerta sigue estando donde estaba, en `publish.send`, y con `PUBLISH_LIVE`
    apagado ni siquiera un sí saca nada. Cinco pruebas nuevas, una de ellas
    recorre el camino entero: del plan vacío a `publish.send` esperando visto
    bueno, con el MP4 ya apuntado en el envío.

17. **Y el calendario dejó de mentir.** Tres cosas que solo se ven cuando el
    circuito llega hasta el final, y que aparecieron al mirar el paso siguiente
    al de arriba. **Una**: el camino de un hueco está escrito en la migración
    `0015` —`planned → ideated → scripted → scheduled → published`— y solo se
    recorrían los tres primeros tramos. `plan.bind` movía el hueco a
    «programado» **si ya existía la publicación**, y nunca existía: `bind` corre
    en el ciclo del plan y la publicación nace después, en el de publicación.
    Los dos últimos estados eran código muerto, así que el calendario decía
    «guion escrito» de una pieza que estaba esperando el visto bueno —y lo
    seguía diciendo cuando ya estaba publicada, para siempre, porque
    `plan.advance` solo vuelve a mirar los huecos en `planned`. Ahora el hueco lo
    mueve quien mueve la publicación: pasa a «en cola para salir» cuando el envío
    se escribe y a «publicado» cuando sale de verdad, también si quien lo cierra
    es la reconciliación. **Dos**: el plan repartía el mes entre Instagram,
    YouTube y TikTok por defecto, hubiera cuentas conectadas o no. Un proyecto
    con solo YouTube recibía dos tercios del mes en redes donde no puede
    publicar: veinte huecos que se escriben, se montan y no llegan a ninguna
    parte. Ahora rota entre los canales conectados; lo que se pide a mano sigue
    mandando —planificar antes de conectar es una forma legítima de empezar— y
    sin ninguna cuenta el plan sale igual con la lista de siempre, que es lo que
    se mira el primer día. **Tres**: la pieza sale a la red que el hueco eligió,
    no a todas las conectadas. El texto de publicación se escribe para ESA red y
    para ninguna otra, así que ofrecerla a las tres cuentas publicaría en tres
    sitios con el texto de una y pondría tres aprobaciones donde el plan pedía
    una. Si la red del hueco no está conectada, manda lo que haya —que es lo que
    hace el botón «Publicar» de la pantalla, y lo que mantiene utilizable el
    canal de ensayo. Siete pruebas nuevas.

18. **Y decir que no pasó a valer lo mismo que decir que sí.** Siguiendo el
    mismo hilo un paso más: aprobar reanudaba el paso, rechazar solo escribía la
    fila de `approvals`. Como la bandeja lista únicamente lo pendiente, el
    rechazo desaparecía de la vista y parecía resuelto; por debajo el paso seguía
    en `awaiting_approval` y la ejecución seguía «esperándote» para siempre,
    porque nadie vuelve a preguntar por algo ya decidido. Eso era lo visible.
    Lo grave estaba una capa más abajo: el envío se escribe **antes** de pedir
    permiso —esa es la idea de `publish.plan`, dejarlo todo listo y parar en la
    puerta— y `publish.send` drena lo pendiente del **proyecto**, no lo de su
    propia ejecución. La pieza rechazada se quedaba en `planned` siendo la más
    antigua de la cola, así que el siguiente sí —a otra pieza, otro día— la
    sacaba a ella primero. Rechazar no cancelaba nada: lo aplazaba hasta el
    próximo sí. Ahora el no cierra el paso y cancela la ejecución
    (`cancelRejectedStep`, con su barrido en el latido para los rechazos que no
    pasan por la interfaz), `publish.send` no mira siquiera los envíos de una
    ejecución cancelada —el guardarraíl que aguanta aunque no corra nada más—,
    los envíos quedan en `cancelled` diciendo por qué, y el hueco del calendario
    pasa a «descartado» en vez de anunciar una cola que ya no existe. El repaso
    de huérfanos vive en `publish.reconcile` porque una ejecución se cancela por
    tres vías más que no pasan por la bandeja: la aprobación que caduca, el paro
    global y una cancelación pedida a mano. Cinco pruebas nuevas.

## Lo siguiente, en orden

1. **Las claves de la lista de abajo.** Es lo único que separa al sistema de
   trabajar solo de verdad. Con Cloudflare y Google AI ya hay imagen, visión y
   transcripción; con OpenRouter o Groq, texto.
2. **El reloj de Vercel está creado pero NO activo**
   ([ADR-0023](docs/ADR/0023-presupuesto-vercel.md)). Mientras no se active, el
   motor avanza cuando alguien abre la web o corre `npm run worker`. Activarlo es
   lo que convierte «gestiona los próximos treinta días» en algo que pasa sin
   que nadie mire.
3. **Convertir en reglas las frases que se repitan.** Los turnos de GINO quedan
   guardados como eventos. Lo que el traductor resuelva una y otra vez merece
   entrar en la tabla de `intencion.ts`, donde sale gratis y para siempre; el
   modelo es para la cola larga, no para lo que ya se sabe que se pide.

## Lo que hace falta de Alberto

Nada de esto es urgente para que el sistema arranque, pero sí para que trabaje
solo. **Todas son gratuitas y ninguna pide tarjeta.** Van a `.env.local` en la
raíz del repositorio; `.env.example` explica cada una con su porqué.

| Qué                                            | Dónde                                                                          | Para qué                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------- |
| `CLOUDFLARE_ACCOUNT_ID` `CLOUDFLARE_API_TOKEN` | https://dash.cloudflare.com/profile/api-tokens (permiso **Workers AI · Read**) | Imágenes y respaldo de audio |
| `GOOGLE_AI_API_KEY`                            | https://aistudio.google.com/apikey                                             | Visión, OCR y texto          |
| `GROQ_API_KEY`                                 | https://console.groq.com/keys                                                  | Transcripción y texto        |
| `OPENROUTER_API_KEY`                           | https://openrouter.ai/keys (modelos `:free`)                                   | Texto                        |
| `MISTRAL_API_KEY`                              | https://console.mistral.ai/api-keys                                            | Respaldo para leer capturas  |
| `CONTENTOS_KEK`                                | se genera en casa (el comando está en `.env.example`)                          | Cifrar las credenciales      |

Y cuando toque desplegar de verdad:

1. Proyecto **Supabase** nuevo, región europea. **Pooler en modo transacción**
   (puerto 6543): el modo sesión tiene techo de clientes y además rompe el
   aislamiento por RLS.
2. Proyecto **Sentry** nuevo.
3. `GITHUB_DISPATCH_TOKEN` (permiso de escritura en Contents) y
   `GITHUB_REPOSITORY`, para que el carril pesado se despierte solo
   ([ADR-0020](docs/ADR/0020-carriles-de-computo.md)).
4. La **app de Meta** y el dominio `app.contentosredes.top` apuntando a la
   instalación, que es lo que fija la URI de redirección de OAuth.

## Deuda apuntada, con fecha

- **Antes de desplegar:** probar la cola contra Postgres real con varias
  conexiones. PGlite serializa las transacciones, así que `SKIP LOCKED` se
  ejercita pero la carrera de verdad no se reproduce. Anotado en
  [ADR-0016](docs/ADR/0016-pglite.md).
- **Antes de tocar cualquier integración externa:** rellenar el registro de
  verificación de [INTEGRATIONS.md](docs/INTEGRATIONS.md) §9. Drive y YouTube ya
  tienen su fila; el resto sigue vacío a propósito. YouTube es la prueba de que
  el registro vale: la cuota que dábamos por buena estaba mal por dieciséis.
- **Cuando haya vídeo real:** el corredor pesado nunca ha corrido en GitHub
  Actions de verdad, solo sus piezas por separado. La primera ejecución con
  `DATABASE_URL` apuntando a Supabase es la que lo demuestra.
- **Al escribir cada adaptador de plataforma:** decidir honestamente si puede
  implementar `findByIdempotency`. La tentación será devolver `null` para que el
  sistema reintente solo; devolver `null` sin poder demostrarlo es exactamente
  el bug que [ADR-0021](docs/ADR/0021-publicar-sin-duplicar.md) existe para
  impedir. YouTube ya lo contestó y el razonamiento está escrito
  ([ADR-0027](docs/ADR/0027-youtube-sesion-como-prueba.md)); sirve de plantilla,
  no de excusa para copiarlo sin comprobar.
- **La primera subida real de YouTube.** Todo está probado contra dobles
  construidos desde la documentación, no contra la API. Esa primera vez va con
  `PUBLISH_LIVE` apagado hasta ver el circuito entero.
- **Verificar la API de vídeo de OpenRouter** antes de escribir su adaptador. Lo
  que se lee por ahí no coincide con su documentación oficial, y esa es la regla:
  nada de integrar por lo que dice internet.

## Recordatorio de criterio

- Nada de pago sin autorización explícita. `ALLOW_PAID_MODELS` solo se abre
  con la cadena exacta `"true"`, y `PUBLISH_LIVE` funciona igual para publicar.
- El ordenador de Alberto **no** es el sustrato de cómputo. Si una solución lo
  necesita encendido, es la solución equivocada: hay que buscarla en la nube.
- **Vecindad sin dependencia** ([ADR-0022](docs/ADR/0022-vecindad-sin-dependencia.md)):
  ContentOS no toca nada de DinerControl —carpeta, base de datos, `.env`,
  `launch.json`, dependencias— y tampoco depende de él para nada. Si una
  herramienta de desarrollo apunta por error a la configuración del vecino, se
  mueve la herramienta, no se modifica al vecino.

## Notas de la máquina (ahorran tiempo en la sesión siguiente)

- **La herramienta Bash devuelve vacío** en este equipo: ocho comprobaciones,
  ni `echo` sale. Todo el trabajo de consola va por PowerShell con rutas
  absolutas.
- **Los here-strings de PowerShell rompen `git commit -m`.** El mensaje se
  escribe a un fichero del scratchpad y se usa `git commit -F`. Y `Set-Content
-Encoding utf8` mete BOM: para escribir mensajes hay que usar
  `[System.IO.File]::WriteAllText` con `UTF8Encoding $false`.
- **El push ya va solo**: el token vive en el remoto local y caduca el
  11/12/2026. Nunca imprimir `git remote -v` sin enmascararlo.
- **`preview_start` lee el `launch.json` del vecino**, así que el servidor de
  desarrollo de ContentOS no se puede levantar desde la herramienta. El
  sustituto es `npx turbo run build --filter=@contentos/web`.
