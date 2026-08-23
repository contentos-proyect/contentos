# Retomar

> Última sesión: **22 de agosto de 2026**. 296 pruebas en verde, todo commiteado.

## Arrancar otra vez

```bash
cd "C:\Users\Alberto Local\Desktop\ContentOS"
npm install
npm run db:migrate
npm run dev
```

Y abrir http://localhost:3100. No hace falta Docker, ni cuentas, ni claves.
La base local persiste en `.data/contentos` con lo que ya se investigó.

**Trampa que cuesta media hora:** PGlite bloquea el directorio de datos.
Hay que **parar el servidor antes de migrar**. Y si el puerto queda ocupado,
liberarlo por puerto, no por nombre de proceso:

```bash
powershell -c "Get-NetTCPConnection -LocalPort 3100 -State Listen | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force }"
```

## Dónde se quedó

| Fase                 | Estado                                                          |
| -------------------- | --------------------------------------------------------------- |
| 0 · Cimientos        | completa                                                        |
| 1 · Fundación        | completa                                                        |
| 2 · Drive + Research | investigación y contradicciones completas · **Drive pendiente** |
| 4 · Motor de vídeo   | **completo** (adelantado): Remotion + FFmpeg                    |
| 3, 5–8               | sin empezar                                                     |

**296 pruebas en verde** (`npm test`). Lint y formato limpios.

En la base local ya existen dos proyectos: _Vacas_, con investigación
autónoma activa y 60 hallazgos reales de un RSS público, y _Ropa infantil_,
vacío, que sirve de testigo del aislamiento.

## Lo siguiente, en orden

1. **Adapter de Google Drive** — cierra la fase 2. Lo importante: los canales
   de notificación caducan en días y hay que renovarlos con un job programado,
   más un barrido diario de reconciliación por si se pierde un aviso. Confiar
   solo en push es cómo se pierden archivos sin enterarse.
2. ~~Detección de contradicciones~~ — **hecha**. Extracción numérica sin LLM y
   aviso cuando dos fuentes dan cifras incompatibles.
3. **Fase 3 · Ingesta multimedia** — transcripción con Whisper local. FFmpeg
   ya está resuelto vía `ffmpeg-static`, no hace falta instalarlo a mano.

## Deuda apuntada, con fecha

- **Antes de la fase 3:** probar la cola contra Postgres real con varias
  conexiones. PGlite serializa las transacciones, así que `SKIP LOCKED` se
  ejercita pero la carrera de verdad no se reproduce. Anotado en
  [ADR-0016](docs/ADR/0016-pglite.md).
- **Antes de tocar cualquier integración externa:** rellenar el registro de
  verificación de [INTEGRATIONS.md](docs/INTEGRATIONS.md) §9. Sigue vacío a
  propósito.

## Lo que hace falta de Alberto cuando toque desplegar

Nada de esto es urgente — el sistema funciona entero en local sin ello.

1. Repositorio en GitHub (privado).
2. Proyecto Supabase nuevo, región europea. **Pooler en modo transacción.**
3. Proyecto Vercel nuevo.
4. Proyecto Sentry nuevo.
5. Generar el KEK y guardarlo en el gestor de contraseñas. Si se pierde, hay
   que reconectar todas las cuentas.

## Recordatorio de criterio

- Nada de pago sin autorización explícita. `ALLOW_PAID_MODELS` solo se abre
  con la cadena exacta `"true"`.
- ContentOS no toca nada de DinerControl: ni carpeta, ni base de datos, ni
  `.env`, ni su `.claude/launch.json`.
