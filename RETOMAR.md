# Retomar

> Última sesión: **24 de agosto de 2026**. 425 pruebas en verde, todo commiteado.

## Arrancar otra vez

```bash
cd "C:\Users\Alberto Local\Desktop\ContentOS"
npm install
npm run db:migrate
npm run dev
```

Y abrir http://localhost:3100. No hace falta Docker, ni cuentas, ni claves.
La base local persiste en `.data/contentos` con lo que ya se investigó.

**Trampa que cuesta media hora, y es peor de lo que parece:** PGlite es una
base EN PROCESO. Si el servidor de desarrollo la tiene abierta mientras la CLI
migra, cada uno trabaja sobre su copia en memoria y el último en volcar pisa al
otro. El síntoma desconcierta: la migración dice «aplicada», el registro queda
escrito, y la tabla **no existe**.

Así que: **parar el servidor SIEMPRE antes de migrar**. Si ya ha pasado, la
salida es reaplicar —las migraciones son idempotentes:

```bash
node scripts/reaplicar-migracion.mjs 0010_drive && npm run db:migrate
```

Y si el puerto queda ocupado, liberarlo por puerto, no por nombre de proceso:

```bash
powershell -c "Get-NetTCPConnection -LocalPort 3100 -State Listen | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force }"
```

## Dónde se quedó

| Fase                   | Estado                                                          |
| ---------------------- | --------------------------------------------------------------- |
| 0 · Cimientos          | completa                                                        |
| 1 · Fundación          | completa                                                        |
| 2 · Drive + Research   | investigación y contradicciones completas · **Drive pendiente** |
| 3 · Ingesta multimedia | **completa** · Drive aparte                                     |
| 4 · Motor de vídeo     | **completa**: Remotion + FFmpeg                                 |
| 5 · Contenido          | **completa**: ideas, guion y textos, con guardarraíles          |
| 6 · Publicación        | motor **completo** y probado · faltan las cuentas reales        |
| 7–8                    | sin empezar                                                     |

**425 pruebas en verde** (`npm test`). Lint, formato y build limpios.

En la base local ya existen dos proyectos: _Vacas_, con investigación
autónoma activa y 60 hallazgos reales de un RSS público, y _Ropa infantil_,
vacío, que sirve de testigo del aislamiento.

## El cambio de rumbo de esta sesión

Había empezado a montar la capa multimedia **en el ordenador de Alberto**
—Whisper local, modelos en disco— y eso estaba mal por una razón que no es de
coste: ContentOS existe para trabajar con esa máquina apagada. Un pipeline que
necesita el portátil encendido no es autónomo.

Todo el cómputo pesado vive ahora en la nube y contra niveles gratuitos:

- **Transcripción** · Groq Whisper, con Cloudflare de respaldo.
- **Comprensión** · Gemini 2.5 Flash.
- **Sonda y edición** · FFmpeg, sin clave y sin cuota.
- **Trabajo largo** · GitHub Actions, despertado **bajo demanda** por el latido.

Lo que hace que esto salga gratis no es el proveedor, es qué se le manda: al
modelo le llega la transcripción y ocho fotogramas, nunca el archivo. **El
vídeo no sale de la máquina; sale su destilado.**

Registrado en [ADR-0019](docs/ADR/0019-multimedia-en-la-nube.md) y
[ADR-0020](docs/ADR/0020-carriles-de-computo.md). El carril `local` sigue ahí,
pero solo por privacidad y siempre opt-in.

## Lo siguiente, en orden

1. **Fase 7 · Aprendizaje por métricas** — cerrar el bucle desde lo publicado.
   Ojo: su valor depende de que haya publicaciones reales de las que aprender.
   La lógica sí puede escribirse y probarse con métricas sintéticas.
2. **Adaptadores de plataforma reales** — YouTube primero. El motor ya está
   hecho y probado; lo que falta de cada uno es su OAuth y una implementación
   honesta de `findByIdempotency` ([ADR-0021](docs/ADR/0021-publicar-sin-duplicar.md)).
3. **Adapter de Google Drive** — cierra la fase 2, y era lo que Alberto pidió
   dejar para el final. Lo importante: los canales de notificación caducan en
   días y hay que renovarlos con un job programado, más un barrido diario de
   reconciliación por si se pierde un aviso. Confiar solo en push es cómo se
   pierden archivos sin enterarse. Necesita credenciales OAuth suyas.

## Lo que se puede probar hoy sin conectar nada

El destino de publicación por defecto es un **ensayo**: recorre el circuito
entero —aprobar, verificar la cuenta, enviar, reconciliar— y no manda nada a
ninguna parte. Sirve para ver el flujo completo funcionando antes de arriesgar
una cuenta de verdad.

## Deuda apuntada, con fecha

- **Antes de desplegar:** probar la cola contra Postgres real con varias
  conexiones. PGlite serializa las transacciones, así que `SKIP LOCKED` se
  ejercita pero la carrera de verdad no se reproduce. Anotado en
  [ADR-0016](docs/ADR/0016-pglite.md).
- **Antes de tocar cualquier integración externa:** rellenar el registro de
  verificación de [INTEGRATIONS.md](docs/INTEGRATIONS.md) §9. Sigue vacío a
  propósito.
- **Cuando haya vídeo real:** el corredor pesado nunca ha corrido en GitHub
  Actions de verdad, solo sus piezas por separado. La primera ejecución con
  `DATABASE_URL` apuntando a Supabase es la que lo demuestra.
- **Al escribir cada adaptador de plataforma:** decidir honestamente si puede
  implementar `findByIdempotency`. La tentación será devolver `null` para que el
  sistema reintente solo; devolver `null` sin poder demostrarlo es exactamente
  el bug que [ADR-0021](docs/ADR/0021-publicar-sin-duplicar.md) existe para
  impedir.

## Lo que hace falta de Alberto cuando toque desplegar

Nada de esto es urgente — el sistema funciona entero en local sin ello.

1. Repositorio en GitHub (privado).
2. Proyecto Supabase nuevo, región europea. **Pooler en modo transacción.**
3. Proyecto Vercel nuevo.
4. Proyecto Sentry nuevo.
5. Generar el KEK y guardarlo en el gestor de contraseñas. Si se pierde, hay
   que reconectar todas las cuentas.

Y para que el carril pesado se drene solo, dos cosas más — todas gratuitas y
ninguna con tarjeta:

6. `GITHUB_DISPATCH_TOKEN`, un token con permiso de escritura en Contents del
   repositorio, y `GITHUB_REPOSITORY`. Sin ellos el trabajo pesado espera a que
   lo drene alguien (`npm run worker:heavy` sirve).
7. Claves de `GROQ_API_KEY` y `GOOGLE_AI_API_KEY` como secretos del repositorio,
   para que el corredor las tenga. Ambas son gratuitas y sin tarjeta.

## Recordatorio de criterio

- Nada de pago sin autorización explícita. `ALLOW_PAID_MODELS` solo se abre
  con la cadena exacta `"true"`.
- El ordenador de Alberto **no** es el sustrato de cómputo. Si una solución lo
  necesita encendido, es la solución equivocada: hay que buscarla en la nube.
- **Vecindad sin dependencia** ([ADR-0022](docs/ADR/0022-vecindad-sin-dependencia.md)):
  ContentOS no toca nada de DinerControl —carpeta, base de datos, `.env`,
  `launch.json`, dependencias— y tampoco depende de él para nada. Si una
  herramienta de desarrollo apunta por error a la configuración del vecino, se
  mueve la herramienta, no se modifica al vecino.
