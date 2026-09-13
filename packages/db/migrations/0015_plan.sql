-- 0015 · El plan de contenido: treinta días con objetivo, y su porqué.
--
-- Es la pieza que le faltaba al sistema para que «gestiona el contenido de los
-- próximos treinta días» tenga dónde vivir. Hasta ahora había ideas, guiones y
-- publicaciones —cada cosa suelta— y nada que dijera QUÉ toca el martes 14 ni
-- POR QUÉ. Sin eso, el sistema reaccionaba; no gestionaba.
--
-- Dos decisiones sostienen el diseño, y las dos están pensadas para que el plan
-- se pueda CRITICAR:
--
-- 1 · **El porqué se guarda por hueco, no solo por plan.** Un plan que no
--     explica por qué puso un reel el martes no se puede discutir: o se acepta
--     entero o se tira entero. Con el porqué escrito al lado de cada hueco, se
--     puede señalar uno y decir «este no».
--
-- 2 · **Adaptar NO es sobrescribir.** Cuando una métrica cambia lo que el
--     sistema cree, nace una VERSIÓN nueva del plan que apunta a la anterior con
--     `supersedes`, y la vieja queda en 'superseded'. Así se puede ver qué
--     cambió el sistema, cuándo y con qué señal. Un plan que se reescribe
--     encima es un plan que no se puede auditar: el día que publique algo raro,
--     no habría forma de saber si lo decidió el primer día o anoche.

create table if not exists content_plans (
  id              uuid primary key default app.uuid_generate_v7(),
  project_id      uuid not null references projects(id) on delete cascade,
  -- Rango cerrado por los dos lados. Treinta días es el caso de uso, pero el
  -- rango es libre: una campaña de una semana es el mismo objeto.
  starts_on       date not null,
  ends_on         date not null,
  -- Qué se persigue, en una frase. Es lo que el planificador usa para decidir y
  -- lo que se lee al criticar el plan.
  objective       text not null,
  -- Por qué el plan es así en conjunto: cadencia, reparto entre canales, temas.
  rationale       text,
  -- {piecesPerWeek, platforms:[], days:[], hours:[]} — la cadencia con la que se
  -- generó, guardada para poder reproducir el cálculo.
  cadence         jsonb not null default '{}'::jsonb,
  version         int not null default 1,
  -- 'draft'      propuesto, todavía no manda
  -- 'active'     es el plan vigente; solo puede haber uno por proyecto
  -- 'superseded' lo reemplazó una versión más nueva
  -- 'cancelled'  se descartó
  -- 'done'       su rango terminó
  status          text not null default 'draft'
                    check (status in ('draft', 'active', 'superseded', 'cancelled', 'done')),
  -- La versión anterior de la que sale este plan. Null si nació de cero.
  supersedes      uuid references content_plans(id) on delete set null,
  -- Qué señal disparó la adaptación: {learnings:[{id, kind, statement}], cambios:[]}.
  -- Vacío en un plan nacido de cero.
  adapted_because jsonb not null default '{}'::jsonb,
  run_id          uuid,
  created_at      timestamptz not null default now(),
  check (ends_on >= starts_on)
);
select app.enable_project_isolation('content_plans');

-- Un solo plan vigente por proyecto, y lo garantiza la base.
--
-- La alternativa —comprobarlo en código antes de insertar— tiene una carrera
-- evidente: dos adaptaciones a la vez dejarían dos planes activos y el sistema
-- publicaría dos calendarios distintos a la vez sin que nada chillara.
create unique index if not exists plan_activo_unico_idx
  on content_plans (project_id) where status = 'active';
create index if not exists plan_reciente_idx on content_plans (project_id, created_at desc);

-- Un hueco del calendario: un día, un canal, un formato, un tema y su porqué.
create table if not exists content_plan_slots (
  id             uuid primary key default app.uuid_generate_v7(),
  project_id     uuid not null references projects(id) on delete cascade,
  plan_id        uuid not null references content_plans(id) on delete cascade,
  slot_on        date not null,
  -- Hora del día en la zona del proyecto, no en UTC. La conversión real se hace
  -- al programar el envío, que es el único momento en que hace falta saberla.
  hour           smallint check (hour between 0 and 23),
  platform       text not null
                   check (platform in ('youtube', 'instagram', 'tiktok', 'facebook', 'x', 'blog')),
  format         text not null default 'short'
                   check (format in ('short', 'long', 'carousel', 'post')),
  -- De qué va. No es el guion ni el título: es el tema, que todavía admite
  -- varias ideas distintas.
  theme          text not null,
  -- Por qué ESTE hueco: este tema, este canal, este día. Obligatorio a
  -- propósito; ver la cabecera.
  porque         text not null,
  topics         text[] not null default '{}',
  -- Hallazgos de ESTE proyecto que sostienen el tema. Se validan contra
  -- `knowledge_items` antes de guardar, igual que en `content_ideas`: un id que
  -- no resuelve es indistinguible de una fuga entre proyectos y se cae igual.
  evidence       uuid[] not null default '{}',
  idea_id        uuid references content_ideas(id) on delete set null,
  script_id      uuid references scripts(id) on delete set null,
  publication_id uuid references publications(id) on delete set null,
  -- El camino de un hueco, de izquierda a derecha:
  -- planned → ideated → scripted → scheduled → published
  -- y dos salidas: 'skipped' (se decidió no hacerlo) y 'failed' (se intentó).
  status         text not null default 'planned'
                   check (status in ('planned', 'ideated', 'scripted', 'scheduled',
                                     'published', 'skipped', 'failed')),
  -- Si una adaptación lo movió de día, de dónde venía. Mover sin dejar rastro
  -- haría imposible responder «¿esto siempre estuvo aquí?».
  moved_from     date,
  note           text,
  created_at     timestamptz not null default now()
);
select app.enable_project_isolation('content_plan_slots');
create index if not exists slots_calendario_idx on content_plan_slots (project_id, plan_id, slot_on);
-- El índice que usa el director para preguntar «¿qué toca ahora?».
create index if not exists slots_pendientes_idx
  on content_plan_slots (project_id, status, slot_on);
