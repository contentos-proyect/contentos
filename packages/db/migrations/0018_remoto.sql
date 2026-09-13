-- 0018 · El activo cuyo contenido vive fuera.
--
-- Hasta aquí un activo estaba en uno de dos sitios: en el disco de la máquina
-- que ejecuta el trabajo (`path`) o en el almacén de objetos (`storage_key`).
-- Los dos se quedan cortos justo donde más duele:
--
--   · `path` no sobrevive a la invocación de una función serverless, y esa es
--     la razón por la que existe el almacén (ADR-0024).
--   · el almacén tiene un techo de 8 MB por fila, puesto a propósito para que
--     nadie meta ahí un vídeo. Un vídeo de Drive son cientos de megas.
--
-- O sea: sin una tercera forma, un vídeo largo NO SE PUEDE REGISTRAR. No es
-- una limitación cosmética — es la puerta cerrada entre «tengo una carpeta de
-- Drive con mi material» y todo lo que el sistema sabe hacer con un vídeo.
--
-- `remote_uri` es esa tercera forma: el activo sabe dónde está su contenido
-- aunque los bytes no estén aquí. Quien los necesite, los trae.
--
-- Formato: '<esquema>:<id>@<version>'. Hoy solo hay un esquema, Drive:
--
--     drive:1a2B3c4D5e@17
--
-- La versión va dentro, y no es un adorno. Drive cambia la versión al editar un
-- archivo sin cambiarle el id, así que sin ella dos activos distintos —el vídeo
-- de ayer y el mismo vídeo recortado— compartirían identificador remoto, y
-- cualquier caché por nombre serviría los bytes equivocados.
--
-- Lo que NO cambia: `checksum` sigue siendo el SHA-256 del contenido de verdad,
-- calculado al traérselo. Guardar aquí el MD5 que da Drive habría ahorrado la
-- descarga y roto el deduplicado con todo lo demás, que es la línea más
-- rentable del esquema.
alter table assets add column if not exists remote_uri text;

-- El invariante sigue siendo el mismo —un activo siempre sabe dónde está su
-- contenido— con un camino más.
alter table assets drop constraint if exists assets_tiene_contenido;
alter table assets add constraint assets_tiene_contenido
  check (path is not null or storage_key is not null or remote_uri is not null);

-- Para responder «¿ya me traje este archivo de Drive?» sin recorrer la tabla.
create index if not exists assets_remoto_idx on assets (project_id, remote_uri);
