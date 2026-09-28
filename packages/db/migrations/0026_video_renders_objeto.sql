-- 0026 · El vídeo renderizado se guarda de verdad, no solo su ruta.
--
-- `video_renders.output_path` apuntaba a un fichero en `deps.outDir`, y eso
-- funcionaba mientras el paso corría en una máquina que seguía viva después.
-- Desde que `video.render` corre en GitHub Actions (scripts/heavy-worker.mjs)
-- ese disco se borra en cuanto el job termina: el 27/09/2026 se renderizó un
-- vídeo de 3 MB y, en cuanto acabó el workflow, dejó de existir en ningún
-- sitio. Las imágenes ya tenían este problema resuelto (migración 0016,
-- `objects`); a los vídeos les tocaba lo mismo.
--
-- Nullable a propósito: un render con más de 8 MB (el techo de la tabla
-- `objects`, migración 0016) no cabe ahí y el paso lo marca `failed` en vez de
-- fingir que se guardó. `output_path` no se retira: sigue sirviendo de
-- diagnóstico —qué se generó y dónde, aunque ya no exista— pero deja de ser lo
-- que dice si un render está disponible. Esa pregunta la contesta ahora
-- `status = 'done' and object_key is not null`.
alter table video_renders
  add column if not exists object_key text;
