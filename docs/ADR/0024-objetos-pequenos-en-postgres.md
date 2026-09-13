# ADR-0024 · Los objetos pequeños viven en Postgres (precede a 0011)

**Estado:** Aceptada · 2026-09-13

**Relación con [ADR-0011](0011-almacenamiento-objetos.md):** no la sustituye. La 0011 decide el almacén de **vídeo** —Supabase Storage ahora, R2 cuando el egreso duela— y sigue en pie tal cual. Esta añade una etapa anterior que allí no existía: qué hacer con los objetos de kilobytes **antes** de tener un bucket.

## Contexto

El generador de imagen ya funciona: flux-1-schnell en la capa gratuita de Cloudflare, sin tarjeta. Devuelve un JPEG en base64 de entre 100 y 300 KB. Y al ir a guardarlo apareció el agujero: no había dónde.

Las tres opciones que había sobre la mesa, con lo que cuesta cada una **hoy**:

| Opción                           | Lo que cuesta                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------- |
| Disco de la función              | Cero, y no sirve: no sobrevive a la invocación ([ADR-0011](0011-almacenamiento-objetos.md)) |
| Bucket (Supabase Storage, R2)    | Otra cuenta, otras credenciales, otro SDK — y el usuario no lo tiene                        |
| La base de datos que ya está ahí | Una migración                                                                               |

El disco está descartado desde la 0011 con una frase que sigue siendo cierta: «no persiste entre ejecuciones». Una imagen «guardada» en `/tmp` de una función serverless es una imagen perdida, y peor que perdida: una fila en `assets` apuntando a una ruta que no existe.

El bucket es lo correcto a medio plazo y es exactamente lo que dice la 0011. Pero montarlo ahora significa bloquear la capacidad entera —«genera una imagen de esto», que es el ejemplo con el que GINO se presenta— detrás de una cuenta que todavía no está creada. Y el requisito de coste cero no deja contratar nada por iniciativa propia.

## Decisión

Una tabla `objects` en la misma base, como **primera implementación del puerto `Storage`** que la 0011 ya define:

- `body bytea`, con un `check` de **1 byte a 8 MB** por fila.
- Clave **direccionada por contenido**: `imagenes/<sha256>.jpg`. La identidad del objeto son sus bytes.
- `unique (project_id, key)`, aislamiento por filas como cualquier otra tabla ([ADR-0005](0005-aislamiento-multiproyecto.md)).
- Se sirve por una ruta propia (`/api/proyectos/<slug>/objetos/<clave>`) que comprueba sesión de verdad y resuelve la clave **dentro** del proyecto del slug.
- `system.prune` borra los objetos huérfanos de más de siete días.

El techo de 8 MB no es un número prudente: es una **barrera de diseño**. Un vídeo no cabe, así que no se puede «probar a ver si funciona» y descubrir seis meses después que la base de datos es un almacén de vídeo. Cuando llegue el vídeo habrá que implementar el bucket, que es lo que la 0011 ya manda.

## Por qué el hash es la clave

Porque el motor reintenta. Un paso que generó la imagen, la guardó y falló al escribir el activo se reintenta, y con una clave aleatoria eso duplica los bytes cada vez: el fallo transitorio más normal del mundo se convierte en crecimiento silencioso del almacén.

Con la clave derivada del contenido, guardar dos veces lo mismo es una operación gratuita que devuelve `nuevo: false`. Y es lo que permite que el `on conflict` de `assets` sobre `(project_id, checksum)` no sea una excepción a tragar sino el camino normal.

El cálculo de la clave vive en `@contentos/db`, no en el handler que genera imágenes, por una razón concreta: el direccionamiento por contenido solo sirve si **todos** los productores calculan la clave igual. En cuanto haya un segundo (una subida manual, un fotograma, una portada recortada) tiene que ser literalmente el mismo código o el deduplicado desaparece sin que nada falle.

## Lo que esto NO resuelve

Queda escrito porque la pantalla de proveedores lo enseña como hueco y tiene que seguir enseñándolo:

**No hay URL pública.** La ruta que sirve los objetos pide sesión. Varias APIs de publicación no aceptan una subida directa: descargan el archivo desde una URL que ellas puedan abrir. Con esto, una imagen generada **no se puede publicar todavía** — se puede ver, descargar y usar a mano. Eso necesita el bucket con URL firmada de la 0011, o una ruta pública con token de un solo uso, y ninguna de las dos se decide aquí.

**No hay sitio para lo grande.** Vídeo y renders siguen fuera por construcción.

## Alternativas descartadas

**Esperar al bucket.** Habría dejado la capacidad entera apagada por una cuenta que aún no existe, cuando lo que falta para el 95% del uso —generar, guardar, ver, reutilizar— cabía en una migración.

**`text` con base64.** Un 33% más de bytes y una conversión en cada lectura y cada escritura, para nada. `bytea` es el tipo que existe para esto.

**Clave aleatoria (uuid) con deduplicado aparte en `assets`.** Dedupla el activo pero no los bytes: los reintentos seguirían dejando cuerpos duplicados sin dueño. Y requiere que el que guarda sepa buscar antes, que es el paso que se olvida.

**Almacenar solo el activo y regenerar la imagen cuando haga falta.** Un modelo generativo no es determinista ni con semilla garantizada entre versiones: «regenerar» devuelve otra imagen. Y gastaría cuota de la bolsa compartida para recuperar algo que ya se tenía.

## Consecuencias

**A favor**

- La capacidad de imagen funciona de punta a punta sin una credencial nueva ni un euro.
- Los reintentos son gratis: misma entrada, misma clave, cero bytes nuevos.
- Aislamiento y copias de seguridad los hereda de la base; no hay un segundo sitio que asegurar ni un segundo juego de permisos que razonar.
- El cambio a bucket es cambiar una implementación del puerto, no el pipeline.

**En contra**

- Consume el espacio de la base, que en el plan gratuito de Supabase son 500 MB. A 200 KB por imagen son del orden de 2.500 imágenes, y la poda de huérfanos es lo único que devuelve espacio. **Es el contador que hay que mirar** ([ADR-0023](0023-presupuesto-vercel.md) vigila el de Vercel; este es el de la base).
- Las lecturas de cuerpos pasan por la conexión a la base, que es el recurso más escaso del sistema. Por eso hay una sola consulta en todo el código que lee `body`, y la ruta que la usa marca la respuesta como inmutable: la clave es el hash, así que el mismo URL no puede devolver bytes distintos.
- Dos implementaciones del puerto convivirán un tiempo. La de Postgres se queda para lo pequeño; no es deuda que haya que retirar.
