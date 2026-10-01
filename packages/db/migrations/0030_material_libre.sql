-- 0030 · Material de bancos libres en la Biblioteca.
--
-- Los vídeos salían de texto sobre un color porque la Biblioteca estaba vacía
-- (30/09). Desde ahora el sistema busca clips y fotos en bancos de material
-- libre (Pexels, Pixabay), mira los candidatos con un modelo que entiende
-- imágenes, y guarda lo que sirve como un activo más (`origin = 'external'`).
--
--   · `assets.credit`: de quién es y con qué licencia. Pexels pide citar al
--     autor donde se pueda; Pixabay, decir de dónde sale. Va con la pieza para
--     que la Biblioteca lo enseñe siempre.
--   · `assets.external_ref`: la identidad en el banco (`pexels:video:123`).
--     Única por proyecto: la misma pieza no se baja dos veces.
--   · `assets.tags`: qué se buscaba cuando se eligió. Es lo que permite luego
--     dar con el clip que encaja con una escena sin volver a buscar.
--   · `stock_seen`: lo que ya se miró y se descartó (o no cabía). Sin esto, la
--     búsqueda de la semana siguiente volvería a mirar —y a gastar cuota del
--     modelo— en los mismos candidatos que ya no sirvieron.

alter table assets add column if not exists credit jsonb;
alter table assets add column if not exists external_ref text;
alter table assets add column if not exists tags text[] not null default '{}';

create unique index if not exists assets_external_ref_idx
  on assets (project_id, external_ref)
  where external_ref is not null;

create table if not exists stock_seen (
  project_id    uuid not null references projects(id) on delete cascade,
  external_ref  text not null,
  decision      text not null check (decision in ('elegido', 'descartado', 'no_cabe')),
  motivo        text,
  consulta      text,
  created_at    timestamptz not null default now(),
  primary key (project_id, external_ref)
);
select app.enable_project_isolation('stock_seen');
