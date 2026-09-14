# ContentOS — Integraciones externas

> ⚠️ **Aviso obligatorio.** Todo lo que sigue procede de mi conocimiento hasta **mayo de 2026**. Las APIs de plataformas sociales cambian de condiciones, precios y permisos con frecuencia y sin aviso. **Ninguna cifra ni capacidad de este documento debe darse por buena sin verificar la documentación oficial en el momento de implementar.** Es tu regla 34 y es la correcta.
>
> Cada integración lleva su columna `Verificado`. Las que siguen en `PENDIENTE` deben permanecer así hasta que alguien lea la documentación vigente y ponga la fecha. Las que ya la tienen —Google Drive y YouTube, las dos el 13/09/2026— llevan debajo lo que se comprobó, **incluido dónde me equivocaba**: la cifra de cuota de YouTube que este documento daba por buena estaba mal por un factor de dieciséis (§3).

---

## 1. Protocolo antes de implementar cualquier integración

```
1. Leer la documentación oficial vigente
2. Anotar: autenticación · permisos · cuotas · límites · restricciones
3. Registrar los hallazgos en este documento con fecha
4. Diseñar el adapter contra el puerto
5. Implementar
6. Probar con cuenta real, en pequeño
7. Documentar lo que NO se puede hacer
```

El paso 7 es el que más se olvida y el que más tiempo ahorra después. Un `LIMITACIONES.md` por proveedor evita volver a investigar dentro de seis meses lo mismo.

## 2. Forma del puerto

Todos los adapters sociales implementan la misma interfaz. Las diferencias entre plataformas se expresan como **capacidades declaradas**, no como ramas `if` repartidas por el código:

```ts
interface SocialAdapter {
  readonly platform: Platform
  readonly capabilities: {
    nativeScheduling: boolean // ¿programa la plataforma, o programamos nosotros?
    maxDurationS: number | null
    aspectRatios: string[]
    maxFileBytes: number
    supportsDrafts: boolean
    supportsMetrics: boolean
    requiresPublicUrl: boolean // ¿hay que servir el archivo desde una URL pública?
  }
  authorize(scope: ProjectScope): Promise<AuthUrl>
  publish(scope: ProjectScope, req: PublishRequest): Promise<PublishResult>
  fetchMetrics(scope: ProjectScope, ref: ExternalRef): Promise<Metrics>
}
```

`capabilities` es lo que permite que el Social Agent adapte el contenido **sin saber de plataformas**: consulta el objeto y ajusta. Añadir una red nueva es escribir un adapter, no tocar los agentes.

`requiresPublicUrl` parece un detalle y no lo es: varias plataformas descargan el archivo desde una URL en vez de aceptar una subida directa. Eso obliga a exponer URLs firmadas y temporales desde el almacenamiento, y condiciona el diseño de la capa de objetos.

---

## 3. Plataformas sociales

| Plataforma | Estado esperado               | Riesgo               | Verificado |
| ---------- | ----------------------------- | -------------------- | ---------- |
| YouTube    | Data API v3, subida soportada | Cuota diaria         | 13/09/2026 |
| TikTok     | Content Posting API           | **Auditoría de app** | PENDIENTE  |
| Instagram  | Content Publishing API        | Requisitos de cuenta | PENDIENTE  |
| Facebook   | Graph API (Páginas)           | Permisos y revisión  | PENDIENTE  |
| X          | API v2                        | **Coste**            | PENDIENTE  |

### YouTube — verificado, y la cifra que teníamos era falsa

Aquí decía, de memoria y sin comprobar, que una subida consume **1.600 unidades** de una bolsa diaria de 10.000, o sea **unas 6 subidas al día** para todos los proyectos juntos, y que por tanto haría falta modelar la cuota como recurso compartido con reserva previa.

**Comprobado contra la documentación oficial el 13/09/2026: no es así.** `videos.insert` consume **1 unidad de una bolsa propia de 100 subidas diarias**, separada de la bolsa general de 10.000 unidades. El resto de llamadas que usa el sistema (`videos.list`, `channels.list`, `playlistItems.list`) cuesta **1 unidad** cada una de la bolsa general. `search.list` también tiene bolsa propia, de 100 llamadas al día, y el sistema no la usa.

Cien subidas diarias, no seis. **El mecanismo de reserva de cuota entre proyectos no hace falta**, y con él se va el motivo por el que el planificador iba a tener que repartir un recurso escaso. La cuota sigue siendo del proyecto de Google Cloud y no de la cuenta de YouTube, así que el límite se comparte entre marcas — pero a cien al día eso deja de ser un problema de diseño.

Lo que sí condiciona el diseño, y está resuelto en [ADR-0027](ADR/0027-youtube-sesion-como-prueba.md):

- **No hay claves de idempotencia.** El mismo vídeo mandado dos veces se publica dos veces. Lo que sí se puede consultar es la sesión de subida reanudable, y ahí está la prueba de si un envío llegó.
- **Límites del recurso:** título 100 caracteres, descripción 5.000, y los dos rechazan `<` y `>`.
- **`status.publishAt`** solo vale si `privacyStatus` es `private`: programar obliga a subir en privado.

Este sigue siendo el ejemplo perfecto de por qué el paso 2 del protocolo existe, solo que al revés de como estaba escrito: la cifra recordada habría hecho construir un subsistema entero que no hacía falta.

### TikTok — el de la trampa

Existe una API oficial de publicación de contenido. Lo que recuerdo, **a confirmar**: las aplicaciones sin auditar solo pueden publicar en modo privado o restringido, y la publicación pública directa requiere pasar un proceso de auditoría de la aplicación.

Si es así, el plan realista es:

1. Empezar publicando como borrador o privado, con revisión manual antes de hacerlo público.
2. Solicitar la auditoría en paralelo.
3. Automatizar del todo solo cuando esté aprobada.

**No prometas automatización completa de TikTok hasta tener la auditoría concedida.** Es la trampa que se lleva por delante la planificación de la mayoría de proyectos como este.

### Instagram — el de los requisitos previos

A confirmar: publicar por API exige cuenta **Business o Creator** vinculada a una Página de Facebook, hay límite de publicaciones por ventana de 24 h, y el contenido se referencia por **URL pública** (contenedor → publicar, en dos pasos).

Implicación directa: el almacenamiento debe poder emitir URLs firmadas y temporales. Se contempla desde el diseño (§6 de [CLOUD.md](CLOUD.md)).

### Facebook — el hermano de Instagram

Misma familia de API y mismo flujo OAuth. Se implementa junto a Instagram: hacerlos por separado duplica el trabajo de autenticación.

### X — el que recomiendo aplazar

Lo que recuerdo: la API v2 tiene niveles de acceso, el gratuito es muy limitado para escritura y el siguiente escalón tiene un coste mensual notable; subir vídeo ha tenido históricamente su propio camino de endpoints.

**Mi recomendación: aplazar X a la fase 6.5 y decidir con datos.** Si el coste mensual se confirma, hay que compararlo contra el retorno real de esa red para tus marcas. Es la única plataforma de tu lista donde la integración tiene un coste fijo apreciable, y no tiene sentido pagarlo antes de saber si compensa. [ADR-0013](ADR/0013-publicacion-hitl.md)

---

## 4. Google Drive · **construido** (13/09/2026)

La integración con mejor relación valor/esfuerzo de todo el proyecto, y la que hace realidad tu §10: dejas el vídeo en la carpeta y el sistema lo recoge.

Está implementada y salió **más simple** que el plan de arriba. Lo que se construyó:

- Cliente propio de Drive v3, a mano, sin `googleapis` — de esa API se usan exactamente dos llamadas, y el paquete oficial son decenas de megas de clientes generados para doscientas.
- `files.list` con `q` por carpeta, `supportsAllDrives` e `includeItemsFromAllDrives` siempre puestos (sin ellos una unidad compartida sale vacía **sin que nada falle**).
- Descarga por `alt=media` en _streaming_, con el SHA-256 calculado sobre los mismos bytes que se escriben.
- Renovación del acceso contra `oauth2.googleapis.com/token`, persistiendo el token nuevo.
- Paso `drive.sync` en el carril pesado, ámbito `drive.readonly`, y botón «Sincronizar ahora» en Conexiones.

**Lo que cambió respecto al plan, y por qué.** El plan pedía `changes.list` + `files.watch` + renovación de canales + barrido de reconciliación. No se hizo ninguna de las dos primeras:

- **`changes.list` no se usa** porque su `pageToken` es de la **cuenta entera**, no de una carpeta: no cabe en `drive_folders`, que es por carpeta. El barrido pide `modifiedTime > última revisión` con cinco minutos de margen y `drive_seen` filtra lo repetido.
- **`files.watch` no se usa** porque exige endpoint público con certificado y renovar el canal cada pocos días, y un canal caducado **no da error**: deja de notificar y la sincronización muere en silencio. El propio plan ya identificaba ese riesgo ([R12](RISKS.md)) y lo tapaba con un barrido de reconciliación. Si el barrido hace falta igual, tener las dos cosas es tener dos caminos y un modo de fallo silencioso de propina. Se quedó el barrido.

Todo esto, con lo que descarta y lo que cuesta, en [ADR-0025](ADR/0025-material-donde-esta.md).

**Verificado contra la documentación oficial vigente** (developers.google.com/workspace/drive/api, 13/09/2026): parámetros de `files.list`, descarga binaria por `alt=media`, el techo de 10 MB de la exportación de documentos nativos —por el que quedan fuera— y el canje de `refresh_token`.

---

## 5. Multimedia

Todo en la nube y contra niveles gratuitos ([ADR-0019](ADR/0019-multimedia-en-la-nube.md)). Ninguno exige tarjeta.

| Necesidad       | Principal                       | Respaldo                      | Cuota gratuita               |
| --------------- | ------------------------------- | ----------------------------- | ---------------------------- |
| Sonda y edición | **FFmpeg** (`ffmpeg-static`)    | —                             | ilimitada, sin clave         |
| Transcripción   | Groq `whisper-large-v3-turbo`   | Cloudflare Workers AI         | amplia · 10.000 neuronas/día |
| Comprensión     | Gemini `2.5-flash` (multimodal) | —                             | ~1.400 peticiones/día        |
| OCR             | Gemini (mismo proyecto)         | —                             | comparte la anterior         |
| Composición     | **Remotion**                    | FFmpeg + ASS (par completo)   | sin coste                    |
| Imagen          | Cloudflare FLUX.1 schnell       | `sharp` para lo no generativo | comparte neuronas            |
| Voz             | Proveedor TTS                   | —                             | pendiente                    |
| B-roll          | Bancos con licencia clara       | Generación por IA             | **la licencia importa**      |

**Lo que abarata todo esto:** al modelo le llega la transcripción y unos ocho fotogramas, nunca el archivo. Una hora de vídeo viaja como texto más ocho imágenes — el vídeo no sale de la máquina, sale su destilado. Sin eso, subir el archivo entero agotaría cualquier cuota en una tarde.

**Cuotas compartidas.** `gemini` y `gemini-ocr` son la misma clave con la misma bolsa diaria; las dos de Cloudflare comen del mismo saldo de neuronas. Descuentan del mismo contador (`quotaKey`): contarlos por separado haría creer al sistema que tiene el doble de cuota, y el 429 llegaría a mitad de día.

**Sobre el B-roll:** es la vía más rápida a un problema de derechos. Solo bancos con licencia explícita para uso comercial, y se guarda la procedencia y la licencia de cada clip en `assets.meta`. Un vídeo desmonetizado por un clip mal licenciado cuesta más que el clip.

**Sobre la transcripción:** hay que verificar precios actuales. La transcripción es de los pocos costes que escala linealmente con el volumen de vídeo, así que conviene medirla pronto.

---

## 6. Canva

Existe una plataforma oficial de APIs (Canva Connect) con OAuth 2.0. Lo que recuerdo, **a verificar**: permite crear diseños, gestionar activos y exportar; el **autorrelleno de plantillas de marca** (lo más útil para nosotros — miniaturas en serie) ha estado restringido a planes empresariales.

**Mi recomendación:** no bloquear ninguna funcionalidad crítica detrás de Canva. Si el autorrelleno resulta estar limitado, `sharp` + plantillas propias hacen miniaturas perfectamente decentes sin depender de nadie. Canva pasa a ser una mejora, no un cimiento.

---

## 7. Adobe / Photoshop — recomiendo aplazar

Aquí voy a contradecirte abiertamente, y creo que te ahorra tiempo y dinero.

Las capacidades de Photoshop por API (Firefly Services / Photoshop API) son, según mi conocimiento, **oferta empresarial con contratación aparte**. No es una API que se active con una tarjeta y un formulario, como las demás de esta lista.

Además, mucha de la funcionalidad de Photoshop de escritorio **no tiene equivalente remoto**. Tu §13 ya lo intuía ("no asumir que cualquier función puede automatizarse remotamente") y me parece que la intuición era acertada.

**Propuesta:**

- Se define el puerto `ImageEditor` con las operaciones que necesitamos de verdad: recortar, redimensionar, componer capas, quitar fondo, corregir color, texto sobre imagen.
- Se implementa con **`sharp` + ffmpeg**, que cubre todo eso, es gratis y corre en nuestros propios workers.
- El adapter de Adobe queda **declarado y sin implementar**, con una nota. Si algún día hay acceso empresarial, se implementa el puerto y nada más cambia.

Así cumples el requisito de arquitectura (el puerto existe, la limitación queda registrada, el workflow no se rompe) sin pagar por algo que probablemente no puedas usar. [ADR-0012](ADR/0012-aplazar-adobe.md)

---

## 8. Búsqueda e investigación web

Tu §29 lo pide bien: no basta una sola fuente.

| Vía             | Para qué                                             |
| --------------- | ---------------------------------------------------- |
| API de búsqueda | Descubrimiento general                               |
| RSS/Atom        | Fuentes conocidas — **la más barata con diferencia** |
| APIs de nicho   | Ciencia, noticias, deportes según el proyecto        |
| Rastreo propio  | Solo donde `robots.txt` lo permita                   |

**Reglas de rastreo, no negociables:** respetar `robots.txt`, `User-Agent` identificable, límite de peticiones por dominio, y nunca esquivar medidas anti-bot. Además de ser lo correcto, esquivarlas es la forma más rápida de que bloqueen tus IPs y de tener un problema legal.

**RSS primero, siempre.** Es gratis, está estructurado, trae fecha de publicación fiable y soporta `ETag`/`Last-Modified` — o sea, encaja perfecto con el planificador adaptativo. Muchas fuentes que la gente rastrea con esfuerzo tienen un RSS que nadie miró.

---

## 9. Registro de verificación

Se rellena al verificar cada integración, no al imaginarla. Las plataformas que
siguen sin verificar es porque siguen sin construirse: **es deuda pendiente, y
quiero que se vea.** Los proveedores de IA y multimedia, en cambio, ya tienen su
fila, porque ya se usan.

YouTube es la primera plataforma social que se rellena, y de paso demostró para
qué sirve esta tabla: la cifra de cuota que llevábamos tres semanas dando por
buena estaba equivocada por un factor de dieciséis, y en la dirección que más
trabajo inútil habría costado (ver §3).

Una nota sobre TikTok: cambió su API el 4 de agosto de 2026 (OAuth 2.0, nuevos
`Get User Info`, `List Videos` y `Query Videos`). No rompe nada **porque no hay
integración**: lo único que existe es el canal de prueba, que deja el borrador y
dice que falta pasar su auditoría. Cuando se construya, se construye contra la
API nueva y esta fila se rellena entonces.

| Proveedor     | Verificado el | Por                                          | Cuotas                                                                                                                       | Limitaciones                                                                                                                                                                                                        | Doc                                       |
| ------------- | ------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| YouTube       | 13/09/2026    | documentación oficial (Data API v3)          | `videos.insert`: 100 subidas/día en bolsa propia; el resto de llamadas del sistema, 1 unidad de las 10.000 diarias           | sin claves de idempotencia (ver [ADR-0027](ADR/0027-youtube-sesion-como-prueba.md)); título 100 y descripción 5.000 caracteres, sin `<` ni `>`; `publishAt` exige `private`; la sesión de subida caduca a la semana | developers.google.com/youtube/v3          |
| TikTok        | —             | —                                            | —                                                                                                                            | —                                                                                                                                                                                                                   | —                                         |
| Instagram     | —             | —                                            | —                                                                                                                            | —                                                                                                                                                                                                                   | —                                         |
| Facebook      | —             | —                                            | —                                                                                                                            | —                                                                                                                                                                                                                   | —                                         |
| X             | —             | —                                            | —                                                                                                                            | —                                                                                                                                                                                                                   | —                                         |
| Google Drive  | 13/09/2026    | documentación oficial (endpoints, no cuotas) | sin medir: el 429 se trata como `rate_limited` con su `Retry-After`, y cada barrido anota sus llamadas en el libro de costes | los documentos nativos (Docs, Hojas) no se descargan: hay que exportarlos, con techo de 10 MB, a formatos que este sistema no procesa                                                                               | developers.google.com/workspace/drive/api |
| Canva         | —             | —                                            | —                                                                                                                            | —                                                                                                                                                                                                                   | —                                         |
| Transcripción | —             | —                                            | —                                                                                                                            | —                                                                                                                                                                                                                   | —                                         |

### Proveedores de IA y multimedia

Verificado leyendo la documentación oficial o midiéndolo en producción. Lo que no
se pudo verificar se dice así, y no se integra hasta verificarlo.

| Proveedor        | Verificado el | Cómo                  | Cuotas                               | Limitaciones medidas                                                                                                            | Doc                                  |
| ---------------- | ------------- | --------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Google AI Studio | 12/09/2026    | en producción         | por día Y por modelo                 | su 429 del día es idéntico al del minuto salvo por el `quotaId` del cuerpo                                                      | ai.google.dev/gemini-api/docs        |
| Mistral          | 12/09/2026    | en producción         | amplia, pocas peticiones por segundo | su 429 es por segundo (3 s, no 15); en el plan gratuito puede entrenar con lo enviado                                           | docs.mistral.ai                      |
| OpenRouter       | 12/09/2026    | en producción         | por ruta `:free`                     | solo modelos que declaran aceptar imágenes; `ling-3.0-flash-vl` inventó dos cuentas y un «KIDS - MEXICO»                        | openrouter.ai/docs                   |
| Cloudflare       | 12/09/2026    | en producción         | 10.000 neuronas/día COMPARTIDAS      | `llama-4-scout` inventó cuentas y cifras en cuatro lecturas: solo de respaldo                                                   | developers.cloudflare.com/workers-ai |
| Groq             | 12/09/2026    | en producción         | ~1 captura/minuto en visión          | su `qwen` inventó la cuenta en 3 de 3 lecturas: **fuera** del lector de capturas, sigue en texto y audio                        | console.groq.com/docs                |
| DeepSeek         | 12/09/2026    | documentación oficial | **ninguna gratuita**                 | `deepseek-flash` lee imágenes a 0,15/0,60 $ por millón en horas valle; `deepseek-v4-pro` NO lee imágenes                        | api-docs.deepseek.com                |
| Token Harbor     | 12/09/2026    | **NO VERIFICABLE**    | desconocidas                         | su `/docs/models` devuelve 404 y la retención solo consta en reseñas de terceros: entra por la pasarela genérica, sin adaptador | tokenharbor.ai                       |
| fal.ai           | 12/09/2026    | **SIN VERIFICAR**     | se dice 5/día en su sandbox          | todo lo que sabemos viene de un resumen, no de su página: hay que leerla antes de integrar                                      | docs.fal.ai                          |
| OpenRouter vídeo | 12/09/2026    | **SIN VERIFICAR**     | rutas `:free` con límite             | generar vídeo no se pide por `/chat/completions`; falta leer la forma de su API                                                 | openrouter.ai/docs                   |
| FFmpeg           | 12/09/2026    | en producción         | ninguna                              | es un binario: si no está instalado, `MediaProbe` lo dice                                                                       | ffmpeg.org/documentation.html        |
