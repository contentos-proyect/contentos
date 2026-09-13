# ADR-0025 · El material se mira donde está (`remote_uri`, tercera forma de localizar un activo)

**Estado:** Aceptada · 2026-09-13

**Relación con [ADR-0024](0024-objetos-pequenos-en-postgres.md) y [ADR-0011](0011-almacenamiento-objetos.md):** las extiende, no las sustituye. La 0024 puso los objetos pequeños en Postgres con un techo de 8 MB **deliberado**, y dejó escrito que «no hay sitio para lo grande». Esto no abre ese sitio: decide qué hacer mientras no lo haya.

## Contexto

El sistema sabe hacer muchas cosas con un vídeo —sondarlo, transcribirlo, entenderlo, sacarle fotogramas, resumirlo— y hasta ahora solo tenía dos formas de llegar a sus bytes, las dos definidas en `assets`:

| Columna       | Dónde vive        | Qué lo limita                                                                |
| ------------- | ----------------- | ---------------------------------------------------------------------------- |
| `path`        | Disco del proceso | Muere con la invocación ([ADR-0011](0011-almacenamiento-objetos.md))         |
| `storage_key` | Tabla `objects`   | 8 MB por fila, por diseño ([ADR-0024](0024-objetos-pequenos-en-postgres.md)) |

Entre las dos no hay ninguna que sirva para un vídeo de media hora, que es exactamente el material que Alberto tiene. Y la puerta por la que ese material entra ya existía a medias: `drive_folders` lleva desde la migración 0012 diciendo «vigila esta carpeta», con una pantalla para añadirlas — y nadie iba a mirarlas.

Así que el hueco real no era «falta un bucket». Era: **el material ya está en un sitio que sabe servirlo, y ese sitio es Google Drive.**

## Decisión

Una tercera columna, `assets.remote_uri`, con formato `drive:<fileId>@<version>`, y la invariante de contenido relajada a «al menos una de las tres»:

```sql
check (path is not null or storage_key is not null or remote_uri is not null)
```

Y un paso, `drive.sync`, que barre las carpetas vigiladas y registra lo que encuentra. Cuatro decisiones dentro:

**1 · Lo que se registra, se baja.** Drive da un `md5Checksum` que habría evitado la descarga entera. No se usa: `assets.checksum` es el SHA-256 del contenido y es lo que dedupla contra todo lo demás —subidas, imágenes generadas, fotogramas—. Guardar ahí un MD5 habría convertido la columna en una mentira según de dónde viniera la fila, y roto el `unique (project_id, checksum)` que permite que el mismo vídeo subido antes desde el móvil y visto después en Drive sea **una** fila. El precio es ancho de banda en el carril pesado, que es donde cabe.

**2 · Por debajo de 8 MB, el archivo entra en el almacén igual que una subida.** Por encima, el activo se queda solo con `remote_uri` y quien necesite los bytes se los trae. Esa recuperación vive en `rutaLocal`, que es el único sitio de multimedia que sabe dónde está el contenido, y ordena los tres caminos por lo que cuestan: disco, almacén, remoto.

**3 · La versión va DENTRO del identificador.** Drive sube `version` cuando editas un archivo sin cambiarle el `id`. Con una caché en disco nombrada por `id`, la segunda versión se habría servido con los bytes de la primera y nadie lo habría notado. Con `drive:f1@3` la caché no necesita invalidación: si el archivo está, **es** ese contenido.

**4 · Lo que no se pudo traer NO se marca como visto.** Un archivo saltado por tamaño o por tipo deja un evento con su motivo y sigue pendiente. Subir el techo o añadir soporte lo recoge en el siguiente barrido sin que nadie tenga que acordarse de nada.

## Por qué no `changes.list`

Drive tiene un testigo incremental de verdad, y no se usa. La columna `page_token` de `drive_folders` se queda vacía a propósito: ese testigo pertenece a `changes.list` y es de la **cuenta entera**, no de una carpeta, así que no cabe en una fila por carpeta y obligaría a un estado global por credencial con su propia caducidad.

Lo que sí es por carpeta y sí es consultable es `modifiedTime`. Cada barrido pide solo lo cambiado desde el anterior, con cinco minutos de margen hacia atrás —un archivo subido mientras corría el barrido previo tiene fecha anterior a su final—, y `drive_seen` filtra lo repetido. Repetir un archivo ya visto no cuesta nada; no verlo nunca, sí.

Las subcarpetas se descubren en una consulta aparte, **sin** filtro de fecha, porque Drive no actualiza de forma fiable la fecha de una carpeta cuando cambia lo que hay dentro. Con filtro, una subcarpeta antigua con un vídeo nuevo habría sido invisible: el peor fallo posible, el silencioso.

## Alternativas descartadas

**Esperar al bucket (Supabase Storage / R2).** Es lo correcto a medio plazo y la [ADR-0011](0011-almacenamiento-objetos.md) sigue mandando. Pero habría dejado apagada la única vía de entrada para material grande hasta que exista una cuenta que todavía no existe — y, sobre todo, **copiar** a un bucket un archivo que Google ya sirve gratis es pagar dos veces por tener dos copias que se pueden desincronizar.

**Webhook de Drive (`files.watch`).** Es push, no polling, y sería más elegante. Exige una URL pública con certificado y renovar el canal cada semana, y el canal caducado falla en silencio: el sistema se quedaría quieto creyendo que no hay nada nuevo. El barrido periódico es más tonto y no tiene ese modo de fallo.

**Guardar el `id` de Drive sin la versión.** Una columna menos y una caché envenenada: ver arriba.

**Usar el MD5 de Drive como checksum.** Descrito arriba. Habría ahorrado la descarga y roto el deduplicado.

**Bajar el archivo cada vez que se necesite, sin registrar nada.** Convierte cada paso en una descarga y hace imposible el deduplicado, la biblioteca y el recuento de coste.

## Consecuencias

**A favor**

- «Deja el vídeo en la carpeta» pasa a ser una forma válida de darle trabajo al sistema, sin subir nada por el navegador.
- Un vídeo de cualquier tamaño es un activo de primera clase: se sonda, se transcribe y se entiende como cualquier otro, porque lo único que cambia es de dónde salen los bytes.
- No hay copia duplicada de lo grande ni un segundo almacén que asegurar.
- El día que exista el bucket, es una cuarta forma más en el mismo `rutaLocal`, no un rediseño.

**En contra**

- Depende de que el archivo siga en Drive. Si alguien lo borra, el activo queda con su ficha, su transcripción y su análisis, pero sin bytes. Es una dependencia real y elegida: el original vive donde su dueño lo puso.
- El barrido descarga para registrar. Un techo por archivo (`maxMb`, 600 por defecto) y un presupuesto de archivos por barrido (`maxFiles`, 15) acotan lo que eso cuesta; lo que no entra hoy entra mañana, porque la lista de carpetas viene ordenada por la revisión más antigua.
- Los documentos nativos de Google (Docs, Hojas) quedan fuera: no tienen bytes que bajar, hay que exportarlos con un techo de 10 MB a formatos que este sistema no procesa. Se saltan con su motivo, no fallan.
- Un fallo de una carpeta se escribe en su fila (`last_error`) y el barrido sigue con las demás. Solo la cuenta desconectada y el límite de peticiones paran el paso entero, y conservan su clase para que el motor sepa si reintentar o pedir intervención.
