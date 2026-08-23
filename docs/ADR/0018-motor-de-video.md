# ADR-0018 · Dos motores de vídeo: Remotion como principal, FFmpeg como par

**Estado:** Aceptada · 2026-08-22 · Desarrolla [ADR-0006](0006-edl-intermedia.md)

## Contexto

[ADR-0006](0006-edl-intermedia.md) decidió que los agentes producen un **EDL**
—un timeline declarativo— y que un compilador determinista lo traduce. Dejó
abierto **qué** motor hace esa traducción, y mencionaba Remotion como
renderizador secundario para gráficos elaborados.

Al implementarlo aparecieron dos hechos que cambian el reparto.

## Hecho 1 · Remotion no es open source

Verificado el 22 de agosto de 2026 contra la licencia oficial: es gratuito para
individuos, organizaciones de hasta 3 empleados y entidades sin ánimo de lucro
— **automatización incluida**. A partir de 4 personas exige licencia de pago, y
el plan que correspondería a un sistema como este tiene un **mínimo de 100 $/mes**.
Además, las plantillas de varias partes implicadas en un mismo proyecto **se
suman** para alcanzar ese umbral.

Detalle completo en [LICENSING.md](../../LICENSING.md).

Eso no lo descarta —hoy está cubierto— pero lo convierte en algo distinto de
una dependencia técnica normal: es una dependencia **con precipicio**. Y un
precipicio conocido se diseña, no se ignora.

## Hecho 2 · FFmpeg da mucho más de lo que esperaba

La intención inicial era un FFmpeg de mínimos: fondo, imágenes y poco más,
asumiendo que la tipografía animada y los subtítulos resaltados quedarían solo
en Remotion.

Se estrelló contra la realidad y salió mejor. `drawtext` resultó inservible
(§ más abajo), y la alternativa —generar **ASS** y aplicarlo con libass— resultó
ser **más capaz**, no menos:

| Capacidad                   | Vía ASS                                               |
| --------------------------- | ----------------------------------------------------- |
| Posicionado absoluto        | `\pos(x,y)`                                           |
| Desplazamiento de entrada   | `\move(x1,y1,x2,y2,t1,t2)`                            |
| Fundidos                    | `\fad(in,out)`                                        |
| Contorno y sombra           | estilo, con `ScaledBorderAndShadow`                   |
| Resaltado palabra a palabra | **karaoke `\k`**, que hace libass solo                |
| Texto conflictivo           | ninguno: va en un fichero, no en la línea de comandos |

## Decisión

**Dos motores de primera categoría tras el mismo puerto `VideoRenderer`.**

| Motor        | Papel                                                          | Ataduras                   |
| ------------ | -------------------------------------------------------------- | -------------------------- |
| **Remotion** | Principal. React, animación arbitraria, gráficos de datos      | Licencia con precipicio    |
| **FFmpeg**   | Par, no suplente. Composición, Ken Burns, ASS, mezcla de audio | Ninguna (proceso separado) |

La elección **no está codificada**: `chooseRenderer()` deduce del EDL qué
capacidades hacen falta y escoge el primer motor disponible que las cubra. Si
ninguno cubre todo, **renderiza igual con el más capaz y declara lo que falta**
— un vídeo sin la palabra resaltada sigue siendo un vídeo; no renderizar nada
no le sirve a nadie.

Con las plantillas actuales, **FFmpeg cubre el 100%**. Hay una prueba que lo
verifica, precisamente para que el plan de contingencia no sea una promesa.

## Lo que se estrelló, y por qué se documenta

Tres fallos reales, encontrados ejecutando FFmpeg de verdad y no leyendo la
documentación. Se dejan por escrito porque volverían a costar el mismo tiempo:

**1. `textfile=` está roto en la build de `ffmpeg-static` (6.1.1).** Devuelve
siempre `Both text and text file provided` aunque solo se pase `textfile`.
Se había elegido justamente para no escapar texto a mano. Fuera `drawtext`.

**2. La ruta escapada sin comillas no vale.** `subtitles=C\:/ruta/x.ass` falla
con `Error applying option 'original_size'`, un mensaje que no menciona la ruta
por ningún lado. La forma entrecomillada `subtitles='C\:/ruta/x.ass'` sí
funciona.

**3. La solución buena elimina el problema en vez de resolverlo.** FFmpeg se
ejecuta con `cwd` en el directorio de trabajo y los auxiliares se referencian
por **nombre relativo**. Sin letra de unidad no hay dos puntos, y desaparece la
clase entera de problema de rutas de Windows dentro del grafo de filtros.

## Alternativas descartadas

**Solo Remotion.** Más simple hoy y frágil mañana: ata todo el pilar de vídeo a
una licencia que puede cambiar o volverse cara. Y arrastra un navegador
completo para hacer un rótulo sobre un color plano.

**Solo FFmpeg.** Sin coste ni ataduras, pero el techo llega pronto: gráficos de
datos, animación compuesta y composiciones tipográficas ricas piden un motor de
render de verdad. Renunciar a eso limitaría el producto por ahorrar una
dependencia que hoy es gratuita.

**Un motor comercial de vídeo por API.** Contradice la prioridad de coste cero
y añade dependencia de red a un paso que funciona perfectamente en local.

## Consecuencias

**A favor**

- El precipicio de licencia deja de ser un riesgo: hay salida probada.
- FFmpeg resultó cubrir las plantillas actuales al completo.
- La selección por capacidades hace que añadir un tercer motor sea registrarlo.
- El compilador de FFmpeg es una función pura: se prueba entero sin el binario,
  que es donde estaban los errores tontos.

**En contra**

- Dos motores que mantener y dos caminos que probar.
- Las salidas no son idénticas píxel a píxel. **Aceptado**: el criterio es que
  ambas sean correctas y publicables, no clones.
- El ancho de línea en ASS se estima sin métricas tipográficas reales
  (~0,52 del cuerpo por carácter). Es aproximado; si algún rótulo se sale, hay
  que ajustar la constante o el rectángulo.
