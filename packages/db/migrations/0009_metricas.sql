-- 0009 · Métricas y aprendizaje.
--
-- Cierra el bucle: lo publicado produce números, los números producen
-- conclusiones, y las conclusiones cambian cómo trabaja el proyecto.
--
-- Las métricas se guardan como INSTANTÁNEAS, no como una fila que se
-- sobrescribe. Un vídeo hace la mitad de sus visitas en las primeras 48 horas
-- y sigue sumando durante meses: con una sola fila actualizada no se puede
-- distinguir "arrancó fuerte" de "arrancó flojo y remontó", y esa diferencia
-- es justo la que interesa aprender.

create table if not exists publication_metrics (
  id              uuid primary key default app.uuid_generate_v7(),
  project_id      uuid not null references projects(id) on delete cascade,
  publication_id  uuid not null references publications(id) on delete cascade,
  at              timestamptz not null default now(),
  provider        text not null,
  views           bigint,
  reach           bigint,
  likes           bigint,
  comments        bigint,
  shares          bigint,
  saves           bigint,
  -- Segundos vistos de media. Es la métrica que más se correlaciona con que
  -- la plataforma vuelva a enseñar la pieza.
  avg_watch_s     numeric(10, 2),
  -- Porcentaje del vídeo visto de media, 0..1.
  retention       numeric(5, 4),
  ctr             numeric(5, 4),
  followers_delta int,
  -- Lo que devolvió la plataforma, tal cual. Cuando una métrica nueva importe,
  -- estará aquí sin haber tenido que migrar antes de saberlo.
  raw             jsonb,
  unique (publication_id, at)
);
select app.enable_project_isolation('publication_metrics');
create index if not exists metricas_pub_idx on publication_metrics (project_id, publication_id, at desc);

-- Lo aprendido.
--
-- Cada fila lleva la EVIDENCIA que la sostiene y el tamaño de la muestra. Un
-- aprendizaje sin muestra no es un aprendizaje, es una corazonada — y una
-- corazonada que el sistema aplique solo a partir de tres publicaciones es
-- peor que no aprender nada.
create table if not exists learnings (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  kind         text not null
                 check (kind in ('hook', 'tema', 'formato', 'horario', 'duracion',
                                 'plataforma', 'etiquetas', 'otro')),
  -- La conclusión, en castellano y entendible sin contexto.
  statement    text not null,
  -- {muestra, grupos:[{etiqueta, n, media}], metrica, mejora}
  evidence     jsonb not null default '{}'::jsonb,
  sample_size  int not null,
  confidence   numeric(3, 2) not null default 0.5,
  -- ¿Se ha llevado ya a la configuración del proyecto?
  applied      boolean not null default false,
  applied_at   timestamptz,
  run_id       uuid,
  created_at   timestamptz not null default now(),
  -- La misma conclusión no se repite cada vez que corre el análisis: se
  -- actualiza. Sin esto, el panel de aprendizajes sería una lista de la misma
  -- frase cien veces.
  unique (project_id, kind, statement)
);
select app.enable_project_isolation('learnings');
create index if not exists learnings_recientes_idx on learnings (project_id, created_at desc);
