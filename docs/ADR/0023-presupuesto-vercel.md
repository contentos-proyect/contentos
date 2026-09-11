# ADR-0023 · Presupuesto de Vercel: CPU activa y almacén de funciones

**Estado:** Aceptada · 2026-09-11 · Sustituye el latido cada minuto de [ADR-0020](0020-carriles-de-computo.md)

## Contexto

ContentOS vive en el plan Hobby de Vercel. Es gratuito y tiene dos techos que no
avisan hasta que se tocan:

- **CPU activa (Fluid): 4 horas al mes**, unos 8 minutos al día. Cuenta el tiempo
  de CPU, no la espera a la red, y cada arranque en frío suma. En otro proyecto
  del mismo usuario, una alerta consultada cada 60 segundos se comió las 4 horas
  en pocos días.
- **Almacén de funciones, en GB-mes.** Vercel guarda cada función de cada
  despliegue con su tamaño en bruto y retiene como mínimo los 20 últimos de
  producción. Es una integral: borrar despliegues deja de sumar, pero no resta lo
  ya acumulado.

Lo que había aquí antes de este ADR, medido:

- Cada función de la web pesaba **174 MB**. Unos 158 eran FFmpeg (83), PGlite
  (21), TypeScript (20), Remotion (16), esbuild (12), webpack (5) y mediabunny
  (2): nada que se ejecute en Vercel. Entraban por `import()` dinámicos, que la
  traza sigue aunque en producción ese camino no se recorra.
- Cada commit desplegaba, tocara lo que tocara.
- ADR-0020 preveía un latido de pg_cron **cada minuto**: 1.440 invocaciones al
  día, casi todas para descubrir que no había nada que hacer.
- Se podía investigar cada 5 minutos, y el mantenimiento iba cada 15.
- Los botones de la web drenaban también el carril pesado: minutos de CPU pura
  dentro de una función.

## Decisión

### CPU activa

1. **Nada de sondeos.** ESLint prohíbe `setInterval` en `apps/`. Si hace falta
   frescura, la pide el usuario.
2. **Suelo de una hora** para toda programación, en el motor
   (`INTERVALO_MINIMO_S`, `scheduler.ts`). Lo aplica `upsertSchedule` y también
   las filas viejas al reprogramarse, así que ninguna pantalla ni script se lo
   salta. El mantenimiento pasa a cada 6 horas.
3. **El carril pesado nunca se drena en Vercel.** `latido()` (`lib/engine.ts`)
   deja solo `inline` cuando existe `VERCEL` y despierta a GitHub Actions para lo
   demás.
4. **Reloj bajo demanda** (migración 0014). pg_cron llama cada 5 minutos a
   `app.reloj_latir()`, que pregunta a Postgres si hay trabajo y solo entonces
   llama a `/api/worker/tick`. Los frenos viven en la base: 15 minutos entre
   llamadas (60 si solo hay trabajo pesado) y 48 al día como máximo.
5. `robots.txt` lo cierra todo, y `/api/worker` queda fuera del proxy de sesión:
   tiene su propio secreto.

### Almacén

1. `outputFileTracingExcludes` saca de las funciones los paquetes que no se
   ejecutan en Vercel, y `scripts/presupuesto-funciones.mjs`, detrás de
   `next build`, **tumba el build** si una función pasa de 12 MB.
2. `git.deploymentEnabled`: solo `main` despliega. Nada de previews por rama.
3. `ignoreCommand` (`scripts/vercel-ignorar.mjs`): si el commit no toca nada de lo
   que entra en la web, no se construye. Ante la duda, se construye.
4. En el panel, porque no se puede desde el código: _Settings → Security →
   Deployment Retention Policy_, con los plazos más cortos.

## Consecuencias

- La función más pesada pasa de 174 MB a 2,9 MB (build del 11-09-2026). Los
  patrones de exclusión se resuelven desde `apps/web`: los paquetes de la raíz
  del monorepo necesitan `../../node_modules/…`, o no se excluye nada.
- Investigar más de una vez por hora deja de ser posible. Es a propósito.
- El reloj está creado pero **no activo**. Mientras no se active, el trabajo
  programado avanza con los botones de la web y con el cron de 6 horas de
  `heavy.yml`, que corre en GitHub y no gasta CPU de Vercel.
- Si algún día FFmpeg o Remotion tienen que ejecutarse dentro de Vercel, habrá
  que quitarlos de la lista y subir el tope a conciencia: el build lo exigirá.

### Activar el reloj

En el editor SQL de Supabase (todo gratuito), con la migración 0014 aplicada:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
select vault.create_secret('https://contentos-web.vercel.app/api/worker/tick', 'contentos_tick_url');
select vault.create_secret('<el mismo WORKER_SECRET de Vercel>', 'contentos_worker_secret');
select cron.schedule('contentos-reloj', '*/5 * * * *', 'select app.reloj_latir()');
-- pg_cron apunta cada vuelta; que el registro no crezca sin fin.
select cron.schedule('contentos-reloj-limpieza', '17 4 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);
```

- Qué decidió la última vez y cuántas llamadas lleva hoy:
  `select at, detail from system_heartbeat where key = 'reloj';`
- Para pararlo: `select cron.unschedule('contentos-reloj');`
