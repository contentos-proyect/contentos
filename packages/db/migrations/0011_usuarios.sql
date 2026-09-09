-- 0011 · Usuarios y sesiones: la puerta de entrada.
--
-- Hasta aquí ContentOS no tenía login, y no era un descuido: en `localhost` la
-- puerta era la propia máquina. Esa suposición deja de ser cierta en el
-- momento en que la aplicación vive en un dominio público, y lo que hay detrás
-- no es un panel cualquiera —son las credenciales cifradas de las cuentas
-- reales de Alberto y el botón de publicar en ellas.
--
-- Ninguna de estas dos tablas lleva `project_id`, y es a propósito: un usuario
-- no pertenece a un proyecto, es quien entra a verlos todos. Por eso quedan
-- fuera del aislamiento por RLS (el canario estructural solo exige política a
-- las tablas con `project_id`) y NO se conceden a `app_worker`: el rol con el
-- que corren los agentes no puede ni leer un hash de contraseña.

create table if not exists users (
  id              uuid primary key default app.uuid_generate_v7(),
  email           text not null unique,
  -- Formato `scrypt$<salt hex>$<hash hex>`. El algoritmo va DENTRO del campo
  -- para que el día que se cambie se pueda migrar usuario a usuario, en su
  -- siguiente inicio de sesión, sin obligar a nadie a reponer su contraseña.
  password_hash   text not null,
  created_at      timestamptz not null default now(),
  last_login_at   timestamptz,
  -- El correo se normaliza a minúsculas en la aplicación. Comprobarlo también
  -- aquí es lo que evita que dos filas distintas representen a la misma
  -- persona: `unique` no ignora mayúsculas, así que `A@x.com` y `a@x.com`
  -- convivirían sin que nada protestara.
  constraint users_email_normalizado check (email = lower(email))
);

-- ---------------------------------------------------------------------------
-- Sesiones.
--
-- Se guarda el SHA-256 del testigo, no el testigo. Quien consiga leer esta
-- tabla no obtiene con ello ninguna sesión utilizable: tendría que invertir el
-- hash. Es la misma razón por la que no se guardan contraseñas en claro,
-- aplicada a la credencial que de hecho viaja en cada petición.
--
-- Y existe como tabla, en vez de resolverse con una cookie firmada, porque una
-- cookie firmada no se puede revocar: vale hasta que caduque, aunque sepas que
-- se ha filtrado. Con una fila, cerrar sesión es un DELETE.
-- ---------------------------------------------------------------------------
create table if not exists sessions (
  id           uuid primary key default app.uuid_generate_v7(),
  user_id      uuid not null references users(id) on delete cascade,
  token_hash   text not null unique,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  -- Para poder distinguir en pantalla «este soy yo en el móvil» de «esto no lo
  -- he abierto yo», sin guardar nada que identifique de más.
  user_agent   text
);

create index if not exists sessions_user_idx on sessions (user_id);
create index if not exists sessions_expires_idx on sessions (expires_at);
