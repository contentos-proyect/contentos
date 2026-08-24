# Informe comparativo · capa multimedia e IA

> Verificado el **24 de agosto de 2026** contra fuentes oficiales y de terceros.
> Las capas gratuitas cambian sin aviso: antes de tomar una decisión con dinero
> de por medio, volver a comprobar.

---

## 1. La restricción que ordena todo lo demás

Antes de comparar nada hay que fijar **dónde corre el cómputo**, porque eso
descarta o habilita familias enteras de herramientas.

ContentOS es, por diseño, un sistema que **trabaja con el ordenador del usuario
apagado** (ARCHITECTURE.md §2, problema nº1). Eso significa que el sustrato de
cómputo es la nube, no la máquina de desarrollo.

Y la máquina de desarrollo, además, lo confirma por si hubiera duda:

|             |                                                            |
| ----------- | ---------------------------------------------------------- |
| CPU         | Intel i5-3210M · 2 núcleos · 4 hilos · **2012**            |
| GPU         | Intel HD Graphics 4000 · sin CUDA · sin cómputo utilizable |
| RAM         | 11,9 GB                                                    |
| Disco libre | ~22 GB                                                     |
| Python      | no instalado                                               |

**Conclusión inmediata:** cualquier alternativa que exija GPU, o que solo
exista como librería de Python pesada, queda descartada — no por preferencia,
sino porque no puede ejecutarse ni aquí ni en una función serverless.

Eso elimina de raíz: SAM/SAM3, Grounding DINO, Stable Diffusion local, modelos
multimodales locales de 7B+, generación de vídeo local, y diarización con
pyannote.

**Pero no elimina la capacidad.** Todas esas capacidades existen en capas
gratuitas de nube. La prioridad de coste cero se satisface con **cuotas
gratuitas**, no con CPU propia.

---

## 2. Transcripción (ASR)

| Opción                          | Calidad    | Coste                             | Licencia   | Local | Hardware                 | Veredicto              |
| ------------------------------- | ---------- | --------------------------------- | ---------- | ----- | ------------------------ | ---------------------- |
| **Groq whisper-large-v3-turbo** | muy alta   | **gratis · 2.000 req/día**        | API        | no    | ninguno                  | ✅ **elegido**         |
| Cloudflare Workers AI Whisper   | alta       | gratis dentro de 10k neuronas/día | API        | no    | ninguno                  | ✅ **respaldo**        |
| faster-whisper                  | alta       | gratis                            | MIT        | sí    | GPU recomendada; Python  | ❌ sin Python ni GPU   |
| whisper.cpp (nodejs-whisper)    | media-alta | gratis                            | MIT        | sí    | CPU; compila C++         | ⚠️ opt-in local        |
| transformers.js + ONNX          | media      | gratis                            | Apache-2.0 | sí    | CPU; **sin AVX2 dudoso** | ❌ riesgo en esta CPU  |
| Qwen ASR (DashScope)            | alta       | **de pago**                       | API        | no    | ninguno                  | ⛔ bloqueado por coste |
| Deepgram / AssemblyAI           | alta       | créditos iniciales, luego pago    | API        | no    | ninguno                  | ⛔ coste recurrente    |

**Decisión: Groq como principal.** No es solo que sea gratis — es que
transcribe a **217× tiempo real** (una hora de audio en ~15 segundos) y usa
`whisper-large-v3-turbo`, que es _mejor_ que cualquier modelo que cupiera en
local. Aquí la nube gratuita gana también en calidad, no solo en velocidad.

Cloudflare Workers AI queda como segundo, y whisper.cpp local queda **declarado
y opt-in** para el día que haya material que no deba salir de la máquina.

## 3. Comprensión de vídeo e imagen

| Opción                         | Calidad  | Coste                                    | Vídeo nativo | Veredicto           |
| ------------------------------ | -------- | ---------------------------------------- | ------------ | ------------------- |
| **Gemini 2.5 Flash**           | alta     | **gratis · 1.500 req/día · contexto 1M** | sí           | ✅ **elegido**      |
| Gemini 2.5 Pro                 | muy alta | gratis · 50 req/día                      | sí           | ✅ escalada puntual |
| Qwen `video-memory`            | alta     | **DASHSCOPE de pago**                    | sí           | ⛔ bloqueado        |
| Modelos multimodales locales   | media    | gratis                                   | parcial      | ❌ sin GPU          |
| Cloudflare Workers AI (visión) | media    | gratis                                   | limitado     | ✅ respaldo         |

**Decisión: Gemini free tier.** El contexto de 1M de tokens y la entrada de
vídeo nativa resuelven el caso de vídeo largo sin necesidad de una arquitectura
de "memoria de vídeo" propia.

### La decisión de diseño que más importa aquí

**El vídeo no sale de la máquina; sale su destilado.**

El pipeline extrae primero señales baratas con FFmpeg —escenas, silencios,
sonoridad, fotogramas clave— transcribe con Groq, y solo entonces envía al
modelo multimodal **la transcripción y un puñado de fotogramas**, nunca el
archivo completo.

Eso da tres cosas a la vez:

1. **Coste**: un vídeo de 20 minutos cabe en una sola petición gratuita.
2. **Privacidad**: el material original no se sube a ningún sitio.
3. **Velocidad**: no hay que esperar a subir cientos de megas.

## 4. OCR

| Opción              | Calidad  | Coste   | Sin clave | Sin Python     | Veredicto                 |
| ------------------- | -------- | ------- | --------- | -------------- | ------------------------- |
| **Gemini (visión)** | muy alta | gratis  | no        | sí             | ✅ **elegido**            |
| **tesseract.js**    | media    | gratis  | **sí**    | sí (WASM)      | ✅ **respaldo sin clave** |
| PaddleOCR           | alta     | gratis  | sí        | ❌ Python      | ❌                        |
| Tesseract nativo    | media    | gratis  | sí        | binario aparte | ❌ instalación manual     |
| Qwen OCR            | alta     | de pago | no        | sí             | ⛔ bloqueado              |

**Decisión: Gemini principal, tesseract.js como respaldo sin clave.** Tesseract
es peor con texto sobre imagen compleja, pero funciona con cero credenciales, y
la prioridad nº4 del encargo era precisamente "sin API key".

## 5. Segmentación y detección de objetos

| Opción                             | Coste  | Hardware            | Veredicto                |
| ---------------------------------- | ------ | ------------------- | ------------------------ |
| SAM / SAM3                         | gratis | **GPU obligatoria** | ❌ no viable             |
| Grounding DINO                     | gratis | **GPU obligatoria** | ❌ no viable             |
| Gemini (grounding por descripción) | gratis | ninguno             | ✅ **sustituto parcial** |

**Decisión: no implementar segmentación real.** Lo que ContentOS necesita de
verdad —"¿qué hay en este fotograma?", "¿dónde está el sujeto?"— lo cubre
Gemini describiendo y localizando por lenguaje. La máscara pixel-perfect de SAM
no tiene un uso concreto en el pipeline actual, y fingir que la tenemos sería
peor que no tenerla. Se declara el puerto y se deja sin implementar, como se
hizo con Adobe en ADR-0012.

## 6. Generación de imagen

| Opción                                  | Calidad                          | Coste                                 | Hardware | Veredicto        |
| --------------------------------------- | -------------------------------- | ------------------------------------- | -------- | ---------------- |
| **Cloudflare Workers AI (Flux / SDXL)** | alta                             | **gratis dentro de 10k neuronas/día** | ninguno  | ✅ **elegido**   |
| Stable Diffusion local                  | alta                             | gratis                                | **GPU**  | ❌               |
| Gemini image                            | alta                             | según cuota                           | ninguno  | ✅ respaldo      |
| `sharp` + plantillas                    | n/a — composición, no generación | gratis                                | ninguno  | ✅ sigue vigente |

Esto **corrige** lo que asumí en ADR-0012, donde di la generación de imagen por
inalcanzable. En la capa gratuita de Cloudflare sí es alcanzable. `sharp` sigue
siendo la herramienta correcta para miniaturas y composición determinista; lo
generativo se suma, no lo sustituye.

## 7. Edición y composición de vídeo

Ya decidido en [ADR-0018](ADR/0018-motor-de-video.md) y **no se toca**: Remotion
como principal y FFmpeg como par, ambos tras el puerto `VideoRenderer`.

| Opción evaluada   | Por qué no reemplaza a lo que hay                                                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| MoviePy           | Python; más lento que FFmpeg directo; sin ventaja                                                                                        |
| OpenTimelineIO    | formato de intercambio, no motor de render. **Interesante**: si algún día hace falta exportar a Premiere/Resolve, el EDL se mapea a OTIO |
| Qwen `video-edit` | de pago, y genera en vez de componer                                                                                                     |

## 8. Audio

| Necesidad                  | Herramienta                                       | Coste           |
| -------------------------- | ------------------------------------------------- | --------------- |
| Normalización de sonoridad | **FFmpeg `loudnorm`** (EBU R128)                  | gratis          |
| Reducción de ruido         | **FFmpeg `afftdn` / `anlmdn`**                    | gratis          |
| Filtro de graves           | **FFmpeg `highpass`**                             | gratis          |
| Detección de silencios     | **FFmpeg `silencedetect`**                        | gratis          |
| Separación de pistas       | Demucs                                            | ❌ Python + GPU |
| RNNoise                    | ⚠️ vía `arnndn` de FFmpeg, requiere modelo aparte | gratis          |

**Decisión: todo con FFmpeg.** Demucs no tiene un caso de uso concreto en el
pipeline (no separamos voz de música: la música la ponemos nosotros y ya viene
separada). Lo que sí hace falta —que la voz se oiga bien y a nivel de
plataforma— lo resuelve `loudnorm` + `afftdn`, gratis y sin dependencias.

## 9. Generación de vídeo por IA

| Opción                      | Coste                     | Veredicto                           |
| --------------------------- | ------------------------- | ----------------------------------- |
| Modelos locales (Wan, LTX…) | gratis                    | ❌ **GPU de gama alta obligatoria** |
| APIs de generación de vídeo | de pago, caro por segundo | ⛔ bloqueado por coste              |

**Decisión: no implementar.** Ninguna opción cumple a la vez "gratis" y
"viable". El B-roll se resuelve con bancos de imagen con licencia clara y con
Ken Burns sobre imagen fija, que es lo que ya hace el motor.

## 10. Cómputo pesado

Renderizar y transcodificar no es una llamada a una API: necesita CPU real
durante minutos. Comparación de carriles:

| Carril                | Coste                    | Duración máx. | Veredicto                                 |
| --------------------- | ------------------------ | ------------- | ----------------------------------------- |
| **Vercel Function**   | incluido                 | 300 s         | ✅ vídeos cortos (el resumen diario cabe) |
| **GitHub Actions**    | **2.000 min/mes gratis** | 6 h           | ✅ **elegido para lo largo**              |
| Cloudflare Containers | tiene capa gratuita      | —             | 🔍 reevaluar si Actions se queda corto    |
| Máquina local         | gratis                   | ilimitado     | ⚠️ opt-in; **nunca por defecto**          |

---

## 11. Qwen-MM-Plugins · evaluación específica

Repositorio **real y activo**: `QwenLM/Qwen-MM-Plugins`, Apache-2.0, ~2,8k
estrellas.

| Plugin               | Requiere                     | Veredicto para ContentOS                               |
| -------------------- | ---------------------------- | ------------------------------------------------------ |
| `core`               | `uv` (Python) + FFmpeg       | ❌ visor para agentes interactivos; ContentOS no lo es |
| `api`                | **DASHSCOPE_API_KEY (pago)** | ⛔ bloqueado por coste                                 |
| `video-memory`       | **DASHSCOPE_API_KEY (pago)** | ⛔ bloqueado; Gemini 1M lo cubre gratis                |
| `video-edit`         | **DASHSCOPE_API_KEY (pago)** | ⛔ bloqueado                                           |
| `search`             | Serper / Exa / Tavily (pago) | ⛔ ya tenemos RSS + fetch propio                       |
| `blender`, `freecad` | software de escritorio       | ❌ sin utilidad aquí                                   |
| `edu-agent`          | DashScope opcional           | ❌ fuera de alcance                                    |

**No se instala ninguno.** Dos razones independientes, y basta con una:

1. **Desajuste arquitectónico.** Se instalan como _Skills + servidores MCP_ para
   harnesses interactivos (Claude Code, Gemini CLI), con configuración en
   `~/.qwen-mm-plugins/config`. Instalarlos daría herramientas **al agente que
   los instala**, no a ContentOS ejecutándose solo a las 4 de la mañana en un
   servidor. ContentOS orquesta con un DAG determinista ([ADR-0003](ADR/0003-orquestacion-determinista.md)),
   no con un bucle de agente.
2. **Coste.** Todo lo multimodal útil está detrás de DashScope, que es de pago.

**Lo que sí se hace:** el puerto `MultimodalProvider` incluye un adaptador
Qwen/DashScope **implementado y detrás del mismo pestillo que el resto de lo de
pago**. El día que se autorice, es una variable de entorno.

---

## 12. Selección final

| Capa                 | Principal             | Respaldo                 | Bloqueado tras pestillo     |
| -------------------- | --------------------- | ------------------------ | --------------------------- |
| Sondas de medios     | FFmpeg (local o nube) | —                        | —                           |
| Transcripción        | Groq                  | Cloudflare AI            | Deepgram, Qwen ASR          |
| Multimodal           | Gemini 2.5 Flash      | Cloudflare visión        | Qwen/DashScope, GPT, Claude |
| OCR                  | Gemini                | tesseract.js (sin clave) | Qwen OCR                    |
| Generación de imagen | Cloudflare Flux       | Gemini image             | APIs de pago                |
| Composición de vídeo | Remotion              | FFmpeg                   | —                           |
| Audio                | FFmpeg                | —                        | —                           |
| Segmentación         | —                     | —                        | declarado sin implementar   |
| Generación de vídeo  | —                     | —                        | descartado por coste        |

**Coste total del conjunto: 0 €/mes.** Ninguna capa exige tarjeta.

Claves que hay que crear (todas gratuitas y sin tarjeta): `GROQ_API_KEY`,
`GOOGLE_AI_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`.

Sin ninguna de ellas el sistema **arranca igual**: las sondas de FFmpeg
funcionan, y lo que necesita modelo lo dice claramente en vez de fallar de
forma rara.
