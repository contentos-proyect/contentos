# ADR-0019 · La capa multimedia vive en la nube, no en el ordenador de casa

**Estado:** Aceptada · 2026-08-24 · Corrige un supuesto de [ADR-0014](0014-prioridad-coste-cero.md)

## Contexto

[ADR-0014](0014-prioridad-coste-cero.md) fijó la prioridad de coste cero y
ordenó las opciones así: gratuito, open source, **local**, sin clave de API, sin
costes recurrentes. Al implementar la capa multimedia leí ese orden de forma
literal y empecé a montar transcripción y comprensión de vídeo **en el
ordenador del usuario**: ONNX Runtime, un Whisper local, modelos descargados a
disco.

Era una lectura equivocada de la prioridad, y el usuario la cortó:

> «se supone que todo va a estar online (…) mi pc en local no creo que sea buena
> idea y eso deberías haberlo pensado tú en automático, decir NO y buscar
> opciones investigar respecto a hacerlo como queremos online.»

Tenía razón, y el error es más profundo que una preferencia de despliegue.

## El supuesto que estaba mal

ContentOS existe para **trabajar mientras nadie mira**. Está escrito en el
primer párrafo de [ARCHITECTURE.md](../ARCHITECTURE.md): el sistema investiga,
edita y publica con el ordenador del usuario apagado.

Poner el cómputo en esa máquina no es una decisión de coste: **contradice el
requisito principal del producto**. Un pipeline que necesita el portátil
encendido no es autónomo, es un script con pasos manuales disfrazados.

Y aun ignorando eso, la aritmética tampoco salía. La máquina es un portátil de 2012. Transcribir una hora de audio con Whisper en CPU habría durado más que la
propia hora de audio, y el sistema procesa material de varios proyectos.

«Local» en ADR-0014 significaba **sin coste marginal**, no **en el hardware del
usuario**. Un nivel gratuito de nube cumple lo primero sin romper lo segundo.

## Decisión

**Todo el cómputo pesado de multimedia ocurre en la nube, contra niveles
gratuitos.** El carril `local` sigue existiendo pero es **opt-in y solo por
privacidad** — material que no debe salir de la máquina — nunca el camino por
defecto.

La capa queda así:

| Función         | Proveedor                                  | Cuota gratuita        | Clave |
| --------------- | ------------------------------------------ | --------------------- | ----- |
| Sonda / edición | FFmpeg (`ffmpeg-static`)                   | ilimitada             | no    |
| Transcripción   | Groq · `whisper-large-v3-turbo`            | amplia, sin tarjeta   | sí    |
| Transcripción   | Cloudflare Workers AI · Whisper (respaldo) | 10.000 neuronas/día   | sí    |
| Comprensión     | Gemini `2.5-flash` (multimodal)            | ~1.400 peticiones/día | sí    |
| OCR             | Gemini (mismo proyecto)                    | comparte la anterior  | sí    |
| Imagen          | Cloudflare · FLUX.1 schnell                | comparte neuronas     | sí    |

Ninguno exige tarjeta de crédito. Todos van detrás del mismo puerto, así que
ninguno es indispensable: sin claves, el sistema arranca igual y cada paso dice
lo que le falta cuando le toca.

## Lo que hace que esto sea barato de verdad

La pieza que sostiene el ahorro no es qué proveedor se elige, sino **qué se le
manda**.

FFmpeg no necesita clave ni cuota, y con él se extrae del vídeo todo lo que se
puede saber sin un modelo: duración, escenas, silencios, sonoridad, segmentos
de habla. Con eso, el vídeo se reduce a:

- una **transcripción** (texto), y
- unos **ocho fotogramas** elegidos en los cambios de plano.

Eso es lo que viaja al modelo. Una hora de vídeo se convierte en unos pocos
miles de palabras y ocho imágenes — cabe de sobra en una petición gratuita.

> **El vídeo no sale de la máquina; sale su destilado.**

La frase resuelve coste y privacidad con la misma decisión, y es también lo que
hace viable el nivel gratuito: sin ella, subir el archivo entero agotaría
cualquier cuota en una tarde.

## Consecuencias

**Buenas.** El sistema cumple por fin su requisito principal en la capa
multimedia. El coste sigue siendo cero. La comprensión es mejor que la que daría
un modelo pequeño en CPU. Y no hay modelos que descargar ni mantener.

**Malas.** Aparece dependencia de red y de terceros donde antes no la había, y
las cuotas diarias son un límite real que hay que contar. Se cuentan: ver
`provider_usage` y el `quotaKey` compartido.

**A vigilar.** Los niveles gratuitos cambian sin avisar. El diseño lo asume: los
proveedores son intercambiables, hay al menos dos para transcripción, y el
`describeStack` del arranque deja por escrito qué hay disponible en cada
despliegue.

## Sobre Qwen-MM-Plugins

Se investigó por petición expresa. **No se instala**, por dos razones
independientes, cualquiera de las dos suficiente:

1. **Encaje arquitectónico.** Está pensado como Skills/MCP para un arnés de
   agente interactivo, no como biblioteca embebible en un servicio Node
   autónomo.
2. **Coste.** `api`, `video-memory` y `video-edit` requieren `DASHSCOPE_API_KEY`,
   que es de pago.

Queda declarado como adaptador detrás del pestillo de gasto, por si algún día
se autoriza. Detalle completo en [RESEARCH-MULTIMEDIA.md](../RESEARCH-MULTIMEDIA.md).

## Relación con otras decisiones

- Corrige la lectura de [ADR-0014](0014-prioridad-coste-cero.md): «local» era
  «sin coste marginal», no «en el hardware del usuario».
- Se apoya en [ADR-0010](0010-router-de-modelos.md): mismo patrón de
  free-first con pestillo de gasto, ahora también para multimedia.
- Obliga a [ADR-0020](0020-carriles-de-computo.md): si el cómputo pesado no va
  al ordenador de casa, hace falta decir a dónde va.
