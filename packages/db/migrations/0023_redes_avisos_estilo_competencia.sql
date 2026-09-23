-- 0023 · Lo que necesitan Instagram, los avisos, el estilo y la competencia.
--
-- Cuatro piezas que llegan juntas porque salen de la misma auditoría (22/09):
-- la visión es «una frase y el sistema se encarga», y a esa frase le faltaban
-- un destino que no fuera solo vídeo, una forma de avisar cuando algo se rompe,
-- saber cómo son los diseños de la marca y mirar a la competencia sin que
-- alguien pegue enlaces uno a uno.

-- 1 · Envíos con imágenes.
--
-- Un post o un carrusel de Instagram no tiene `media_path`: son imágenes de la
-- biblioteca, en orden. Se guardan los ids de los activos y no las URLs porque
-- las URLs que se le dan a la plataforma se firman al enviar y caducan.
alter table publications add column if not exists asset_ids uuid[] not null default '{}';

-- 2 · El estilo de cada imagen propia.
--
-- La misma tabla que ya guarda qué dice un vídeo, con una fila por activo y
-- proveedor. El análisis de estilo va con el proveedor 'estilo', así cada
-- imagen tiene como mucho uno, y el modelo que lo hizo va dentro del JSON.
alter table asset_analysis add column if not exists estilo jsonb;

-- Y lo que tienen en común: el estilo de la marca, uno por proyecto, rehecho
-- entero cada vez que se mira una imagen nueva. Va aparte de la configuración
-- para que guardar Ajustes no lo borre nunca y para que no llene el historial
-- de revisiones con cambios que no hizo ninguna persona.
create table if not exists brand_style (
  project_id  uuid primary key references projects(id) on delete cascade,
  estilo      jsonb not null,
  muestras    int not null,
  updated_at  timestamptz not null default now()
);
select app.enable_project_isolation('brand_style');

-- 3 · Cuándo dio permiso la cuenta.
--
-- `created_at` es cuándo se conectó la primera vez y `rotated_at` cambia con
-- cada renovación del token; ninguno dice cuándo se aceptó el consentimiento
-- que está vivo ahora. Y eso es lo que caduca a los siete días mientras la app
-- de Google esté en modo prueba.
alter table credentials add column if not exists consented_at timestamptz;
update credentials set consented_at = coalesce(consented_at, created_at);
alter table credentials alter column consented_at set default now();

-- 4 · Los avisos que ya se mandaron.
--
-- La clave dice QUÉ se avisó y en qué ventana («google caduca, 23/09»). Única
-- por proyecto: el mismo aviso no sale dos veces aunque la comprobación corra
-- cada hora, que es justo lo que hace que un aviso se lea en vez de silenciarse.
create table if not exists alert_log (
  id          uuid primary key default app.uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  clave       text not null,
  gravedad    text not null default 'info' check (gravedad in ('info', 'warn', 'error')),
  titulo      text not null,
  cuerpo      text not null,
  canal       text not null,
  enviado     boolean not null default false,
  error       text,
  created_at  timestamptz not null default now(),
  unique (project_id, clave)
);
create index if not exists alert_log_recent_idx on alert_log (project_id, created_at desc);
select app.enable_project_isolation('alert_log');

-- 5 · La competencia, vista a vista.
--
-- Una fila por cuenta y por vuelta. Lo que se aprende de ellas va además a
-- `knowledge_items`, que es lo que leen el plan y los guiones; esto es la serie
-- que permite decir «ha ganado 800 seguidores en un mes», que una sola foto no
-- puede contar.
create table if not exists competitor_snapshots (
  id            uuid primary key default app.uuid_generate_v7(),
  project_id    uuid not null references projects(id) on delete cascade,
  platform      text not null default 'instagram',
  username      text not null,
  followers     int,
  media_count   int,
  -- Interacciones medias por publicación entre seguidores. `null` si no hay
  -- seguidores o publicaciones con las que calcularlo.
  engagement    numeric(8, 5),
  posts_per_week numeric(6, 2),
  top_hashtags  text[] not null default '{}',
  data          jsonb not null default '{}'::jsonb,
  captured_at   timestamptz not null default now()
);
create index if not exists competitor_snapshots_idx
  on competitor_snapshots (project_id, username, captured_at desc);
select app.enable_project_isolation('competitor_snapshots');
