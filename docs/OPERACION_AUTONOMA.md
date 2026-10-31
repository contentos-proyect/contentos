# Operación autónoma y recuperación

## Implementado el 02/10/2026

El plan de once mejoras está en [PLAN_AUTONOMIA.md](PLAN_AUTONOMIA.md).
El reloj sigue siendo Supabase → HTTP en Vercel; GitHub drena lo pesado.
No hay Vercel Cron de respaldo. Cerrar el navegador no detiene el sistema.

- JSON vacío, ilegible o rechazado por el validador cuenta como fallo del proveedor y prueba el siguiente (máximo cuatro).
- Un ciclo sin hueco no recupera guiones antiguos ni gasta en textos sociales.
- Social reutiliza copias existentes; sin modelos copia y recorta el guion aprobado por los guardarraíles. No añade datos.
- `GET /api/worker/tick` separa `clockHealthy`, `productionHealthy`, `integrationsHealthy` y `backupHealthy`. `healthy` exige todas. Un fallo histórico no desaparece porque el reloj siga latiendo.
- La frescura del reloj usa el último tick efectivo con margen de 75 minutos: las llamadas se espacian deliberadamente 15/60 minutos para ahorrar. Los trabajos inline vencidos y horarios atrasados tienen sus propias ventanas menores; no se ocultan por ese margen. Sin actividad durante más tiempo no hay prueba reciente del reloj, aunque esté en reposo.
- Recuperación: solo `content.social`, `research.enrich`, `video.render`; errores transitorios, menos de 48 horas, espera una hora, máximo dos recuperaciones y tres trabajos por tick. No cancela permisos ni repite publicaciones/comentarios. No revive ejecuciones canceladas ni obsoletas respecto a una posterior.
- `integration_health` se actualiza desde resultados reales de conexiones, biblioteca, comentarios, métricas, competencia y tendencias. El centro de agentes muestra el resultado, la fecha y los fallos consecutivos.
- Audio: elegir una voz original en Agentes → Audio → Limpiar voz. FFmpeg conserva el original y guarda una derivada reutilizable. Los filtros son de voz, no mastering musical.
- Tendencias: YouTube `videos.list(chart=mostPopular)`, región VE por defecto (parámetro `region`), 25 resultados y una muestra diaria. Solo títulos que coinciden con `content.topics` alimentan la investigación. Diferencias de visitas requieren dos muestras. Desde el 21/07/2025 esa selección es de música, cine y videojuegos: **no es un ranking general del nicho de la marca**. Instagram/TikTok/sonidos no se simulan. Fuente: [historial oficial de YouTube](https://developers.google.com/youtube/v3/revision_history?hl=en).

## R2 privado — requiere configuración externa

Variables en Vercel **y** secretos de GitHub: `CONTENTOS_R2_ACCOUNT_ID`,
`CONTENTOS_R2_ACCESS_KEY_ID`, `CONTENTOS_R2_SECRET_ACCESS_KEY`, `CONTENTOS_R2_BUCKET`.
Usar un bucket privado y una credencial restringida a ese bucket; sin dominio público.
Su creación, límites/costes y credenciales los confirma Alberto. No pegar claves en el chat.

Con esas variables, los vídeos y los objetos mayores de 1 MB se guardan en R2;
Postgres conserva identidad, tamaño y referencia aislada por proyecto. Máximo 512 MB
por objeto. Sin R2 siguen funcionando los originales existentes y el límite de 8 MB.
Las rutas autenticadas/firma temporal conservan `Range` y no exponen la credencial R2.

Después de probar PUT/GET/Range, trasladar los objetos existentes por lotes:
`npx tsx scripts/migrar-r2.mjs`. Verifica la huella antes de soltar los bytes en Postgres;
se puede repetir. La poda no elimina objetos externos automáticamente: evita perder
originales; diseñar retención del bucket solo después de verificar backups. No crear
una regla de caducidad que borre objetos aún referenciados.

## Backup diario cifrado y simulacro

Sin estos dos secretos, `backup.yml` usa `DATABASE_URL` por el puerto de sesión y
deriva la clave de esa conexión (31/10/2026). Rotar la contraseña invalida las
copias anteriores: conviene poner una `CONTENTOS_BACKUP_KEY` propia.

Secretos de GitHub: `CONTENTOS_BACKUP_DATABASE_URL` (conexión de sesión/directa,
puerto 5432, nunca pooler de transacción 6543) y `CONTENTOS_BACKUP_KEY` (32 bytes
aleatorios en hexadecimal, 64 caracteres). Guardar la clave fuera de GitHub y de
ContentOS, junto a una copia segura de `CONTENTOS_KEK`, necesaria para recuperar
credenciales. No sustituir KEK: eso inutilizaría tokens existentes.

El workflow `backup.yml` corre diariamente a las 07:43 UTC. `pg_dump` toma un snapshot
consistente de `public`, `app`, `extensions`; copia también los objetos R2 referenciados.
Cifra con AES-256-GCM, descifra los archivos reales y restaura en PostgreSQL 17 aislado.
Comprueba número de filas, autenticidad de los objetos y aislamiento RLS sin proyecto.
Solo tras restauración **y** almacenamiento satisfactorios registra `backup_verified`.
GitHub conserva los artefactos cifrados 14 días: revisar la cuota de almacenamiento y
retención antes de activarlo. Sin secretos el workflow avisa y la salud no se declara completa.

El workflow `backup-test.yml` comprueba el formato real con dos bases de fixture,
sin secretos ni datos de producción, cuando cambian los scripts/migraciones.

Recuperación real: descargar el artefacto cifrado, usar la clave guardada externamente,
restaurar primero en una base aislada, verificar cantidades/objetos/RLS, recrear roles
y permisos y configurar KEK/secrets del despliegue. **No activar el reloj, horarios o
cola restaurada hasta revisar publicaciones ya realizadas en cada plataforma.** El
backup no exporta roles de Supabase, Auth, Vault ni la programación `pg_cron`; esos
componentes se reinstalan con su configuración documentada. El simulacro no pone
ningún worker en marcha ni publica nada.

## Orden de activación con Alberto

Guía con enlaces y pasos por pantalla: [PASO_A_PASO_ALBERTO_2026-10-02.md](PASO_A_PASO_ALBERTO_2026-10-02.md).
Pexels anuncia emisión de claves nuevas pausada al 02/10: usar una existente o
la alternativa Pixabay ya soportada; no esperar que el alta entregue una clave.
Fuente: [ayuda oficial Pexels](https://help.pexels.com/hc/en-us/articles/900004904026-How-do-I-get-an-API-key).

1. Configurar Pexels en Vercel y redesplegar; comprobar descarga y selección reales.
2. Reconectar YouTube, con los permisos actuales. Si Google sigue en modo Testing,
   su consentimiento temporal no garantiza autonomía indefinida.
3. Subir 3–5 pistas con «música» en el nombre y derechos de uso.
4. Rotar los secretos anteriormente expuestos desde sus plataformas, coordinando
   Vercel/GitHub y haciendo una comprobación por cada sustitución; no rotar KEK a ciegas.
5. Configurar R2 y backup; probar el workflow diario y verificar el artefacto almacenado.
6. Verificar un ciclo completo y un render con clips; publicar solo con permiso explícito.

Referencias oficiales: [YouTube videos.list](https://developers.google.com/youtube/v3/docs/videos/list),
[R2 con aws4fetch](https://developers.cloudflare.com/r2/examples/aws/aws4fetch/),
[backups Supabase](https://supabase.com/docs/guides/platform/backups).
