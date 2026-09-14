-- 0020 · De qué guion salió este vídeo.
--
-- El sistema sabía escribir un guion y sabía renderizar un vídeo, pero no había
-- ninguna columna que dijera que ESTE vídeo es ESE guion. La consecuencia no era
-- teórica: `publications.media_path` no lo rellenaba nadie, así que el adaptador
-- de YouTube —terminado en el commit anterior— no tenía archivo que subir.
--
-- El enlace vive aquí, en el timeline, y no en el envío, por dos razones:
--
-- 1. De un guion salen VARIOS archivos —9:16, 1:1, 16:9— y varios envíos, uno
--    por plataforma. Guardarlo en el envío obligaría a repetir la misma
--    respuesta en cada fila y a mantenerlas de acuerdo.
-- 2. El timeline es el activo reutilizable (ADR-0006): el render es derivado y
--    desechable. Lo que hay que poder reconstruir es «de qué guion salió este
--    montaje», y eso sobrevive a que se borren los MP4.
--
-- `on delete set null` y no `cascade`: borrar un guion no debe llevarse por
-- delante un vídeo que puede estar ya publicado. Queda huérfano y se ve que lo
-- está, que es la verdad.
alter table video_edls
  add column if not exists script_id uuid references scripts(id) on delete set null;

-- La pregunta que se hace en cada publicación es «¿hay vídeo de este guion?».
-- Sin índice eso es un barrido de la tabla entera por cada envío planificado.
create index if not exists video_edls_por_guion_idx
  on video_edls (project_id, script_id) where script_id is not null;
