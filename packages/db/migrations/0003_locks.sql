-- 0003 · Cerrojos de sistema.
--
-- El tick necesita exclusión mutua: dos latidos solapados son la causa habitual
-- de trabajo duplicado en este tipo de sistemas.
--
-- Se usa una tabla en vez de pg_advisory_lock porque el tick abre y cierra
-- varias transacciones (una por proyecto), y un advisory lock de transacción no
-- sobrevive entre ellas. Además, una fila es OBSERVABLE: se puede consultar
-- quién tiene el tick y desde cuándo, que es justo lo que hace falta cuando el
-- sistema "no hace nada" y no se sabe por qué.
--
-- Tabla de sistema: no lleva project_id ni RLS.

create table if not exists system_locks (
  key         text primary key,
  holder      text not null,
  acquired_at timestamptz not null default now(),
  expires_at  timestamptz not null
);

-- Última señal de vida del latido. Si esto se queda atrás, el sistema dejó de
-- trabajar en silencio — y "no pasa nada" es indistinguible de "no había nada
-- que hacer" sin este dato.
create table if not exists system_heartbeat (
  key        text primary key,
  at         timestamptz not null default now(),
  detail     jsonb
);
