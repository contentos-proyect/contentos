-- 0016 · El almacén de objetos que faltaba.
--
-- Había un puerto `Storage` declarado desde el primer día y CERO
-- implementaciones. Eso no es un hueco cosmético: es la razón por la que el
-- sistema sabe generar una imagen y no sabe QUÉ HACER CON ELLA. El generador
-- devuelve bytes en memoria, la tabla `assets` exige una `path`, y la única
-- ruta que un worker serverless puede escribir es un disco temporal que
-- desaparece al terminar la invocación (ADR-0011 lo descarta por escrito).
--
-- Así que los bytes van a Postgres, y conviene decir por qué eso NO es una
-- chapuza en este caso concreto:
--
-- 1 · El tamaño es el que es. Una imagen de 1024×1024 de flux-1-schnell pesa
--     entre 100 y 300 KB. El techo de 8 MB por fila de esta tabla está puesto
--     para que nadie meta aquí un vídeo: el vídeo NO cabe en este diseño y el
--     check está para que el día que alguien lo intente falle en la base y no
--     tres capas más arriba.
--
-- 2 · Sobrevive a la invocación, que es el requisito real. Un bucket sería
--     mejor a partir de cierto volumen, pero exige una credencial más y una
--     cuenta más, y hoy el sistema tiene que funcionar con lo que hay.
--
-- 3 · Se va detrás del puerto que ya existe, así que sustituirlo por Supabase
--     Storage o R2 es cambiar una implementación, no reescribir el pipeline.
--     Lo que se guarda en `assets` es una CLAVE, no una ruta de disco: la misma
--     clave servirá cuando los bytes estén en un bucket.
--
-- El precio a vigilar está en el plan gratuito de Supabase (500 MB de base),
-- y por eso `system.prune` retira los objetos huérfanos. Queda anotado en
-- ADR-0024.

create table if not exists objects (
  id          uuid primary key default app.uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  -- Clave direccionable por contenido: 'imagenes/<sha256>.jpg'.
  --
  -- Que la clave SEA el hash tiene una consecuencia que vale el diseño entero:
  -- guardar dos veces lo mismo es un `on conflict do nothing`, no una copia. Y
  -- no hay forma de adivinar la clave de otro proyecto, aunque de eso ya se
  -- encarga el aislamiento por filas.
  key         text not null,
  mime_type   text not null,
  body        bytea not null,
  -- Derivada, no declarada: el tamaño no puede contradecir al contenido porque
  -- no hay nadie que lo escriba. Evita leer el bytea entero solo para contar.
  bytes       int generated always as (octet_length(body)) stored,
  -- De dónde salió. No es decorativo: el día que haya que liberar espacio, lo
  -- generado se puede volver a generar y lo subido por el usuario NO.
  origin      text not null default 'generated'
                check (origin in ('generated', 'upload', 'external')),
  created_at  timestamptz not null default now(),
  unique (project_id, key),
  -- Un objeto vacío es un error silencioso esperando a aparecer como una imagen
  -- rota. 8 MB es el techo: ver la cabecera.
  constraint objects_tamano_razonable check (octet_length(body) between 1 and 8388608)
);
select app.enable_project_isolation('objects');
create index if not exists objects_recientes_idx on objects (project_id, created_at desc);

-- `assets` pasa a poder apuntar al almacén en vez de al disco.
--
-- `path` deja de ser obligatoria porque un activo generado no tiene ruta: tiene
-- clave. El check sustituye la garantía que daba el `not null` — un activo
-- siempre tiene que saber dónde está su contenido, por uno de los dos caminos.
alter table assets add column if not exists storage_key text;
alter table assets alter column path drop not null;
alter table assets
  add constraint assets_tiene_contenido check (path is not null or storage_key is not null);

-- El prompt con el que se generó, y con qué. Sin esto, una imagen generada es
-- un archivo sin explicación dentro de seis meses: no se puede repetir, ni
-- ajustar, ni saber qué modelo la hizo.
alter table assets add column if not exists prompt text;
alter table assets add column if not exists generator text;
