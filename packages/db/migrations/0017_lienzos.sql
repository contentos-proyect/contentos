-- 0017 · De dónde salió una imagen, cuando salió de otra imagen.
--
-- El sistema ya sabe generar una imagen y guardarla. Lo que no sabía es que una
-- imagen sirve en cuatro sitios con cuatro formas distintas: 1080×1920 para una
-- historia, 1080×1350 para el muro, 1080×1080 para el cuadrado, 1920×1080 para
-- una miniatura. Publicar la misma imagen en todos ellos significa que recorta
-- la plataforma, por el centro y sin preguntar.
--
-- Derivar esas versiones es FFmpeg y aritmética —coste cero, ninguna clave—,
-- así que el trabajo se hace aquí. Pero una derivada es un activo más en la
-- biblioteca, y sin estas dos columnas sería un activo sin explicación: cuatro
-- imágenes casi iguales, sin saber cuál es el original ni por qué están.
--
-- `source_asset_id` va con `on delete set null` y no con `cascade` a propósito.
-- La derivada es la que se publica: puede estar ya en el calendario cuando a
-- alguien le dé por limpiar el original. Borrar el original tiene que hacerle
-- perder la explicación, no la imagen.
alter table assets add column if not exists source_asset_id uuid references assets(id) on delete set null;

-- Qué variante es, en una clave que escribe y lee el código:
-- '<formato>:<ajuste>', por ejemplo '9:16:recortar'.
--
-- No es decorativa: es lo que permite preguntar «¿ya tengo el 9:16 de esta?»
-- antes de arrancar FFmpeg. Sin ella, la única forma de saberlo sería volver a
-- generarla y comparar el hash, o sea hacer el trabajo para descubrir que
-- sobraba.
alter table assets add column if not exists variant text;

create index if not exists assets_derivados_idx on assets (project_id, source_asset_id, variant);
