# Diario

Por que se hizo cada cosa, en orden. Lo que `RETOMAR.md` resume en una linea,
aqui esta contado entero: que estaba roto, que se decidio y por que se decidio
asi y no de la otra forma.

Es historia, no estado. Para saber **como esta hoy** el sistema, RETOMAR.md.

---

## Del 13 al 14 de septiembre de 2026

1. **Generar una imagen funciona de punta a punta y gratis.** Cloudflare Workers
   AI, los bytes al almacén de objetos (migración `0016`,
   [ADR-0024](ADR/0024-objetos-pequenos-en-postgres.md)), un activo que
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
   (migración `0018`, [ADR-0025](ADR/0025-material-donde-esta.md))—, y quien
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
   ([ADR-0026](ADR/0026-el-modelo-elige-ficha.md))—. Tres cierres que es lo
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
    contestar la pregunta que [ADR-0021](ADR/0021-publicar-sin-duplicar.md)
    deja abierta a cada plataforma: ¿puedes saber, sin adivinar, si tu envío
    llegó? YouTube no tiene claves de idempotencia —el mismo vídeo mandado dos
    veces se publica dos veces—, pero su subida reanudable deja una **sesión que
    se puede consultar**. Así que la sesión se apunta en la fila del envío
    (migración `0019`) **antes de mandar un solo byte**, y con eso las tres
    respuestas del puerto se demuestran en vez de suponerse: sin sesión apuntada
    no hubo bytes, un `308` es el propio YouTube diciendo que no lo tiene entero,
    y una sesión caducada es «no se puede saber» y va a la mesa de alguien
    ([ADR-0027](ADR/0027-youtube-sesion-como-prueba.md)). El publicador se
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
    sobrevive a que se borren los MP4 ([ADR-0006](ADR/0006-edl-intermedia.md),
    [ADR-0028](ADR/0028-de-que-guion-salio-este-video.md)). Montar el guion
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
