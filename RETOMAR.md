# Retomar

> Última sesión: **12 de septiembre de 2026**. 496 pruebas en verde, todo commiteado.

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
npx tsx scripts/reaplicar-migracion.mjs 0010_drive && npm run db:migrate
```

Y si el puerto queda ocupado, liberarlo por puerto, no por nombre de proceso:

```bash
powershell -c "Get-NetTCPConnection -LocalPort 3100 -State Listen | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force }"
```

## Dónde se quedó

| Fase                   | Estado                                                    |
| ---------------------- | --------------------------------------------------------- |
| 0 · Cimientos          | completa                                                  |
| 1 · Fundación          | completa                                                  |
| 2 · Investigación      | completa · **Drive: arquitectura lista, falta autorizar** |
| 3 · Ingesta multimedia | completa                                                  |
| 4 · Motor de vídeo     | completa: Remotion + FFmpeg                               |
| 5 · Contenido          | completa: ideas, guiones y textos, con guardarraíles      |
| 6 · Publicación        | motor completo · faltan las cuentas reales                |
| 7 · Aprendizaje        | completa: métricas y análisis · faltan datos que analizar |
| **Producto (web)**     | **13 pantallas conectadas al motor**                      |

**457 pruebas en verde** (`npm test`). Lint, formato y build limpios.

En la base local ya existen dos proyectos: _Vacas_, con investigación
autónoma activa y 60 hallazgos reales de un RSS público, y _Ropa infantil_,
vacío, que sirve de testigo del aislamiento.

## Qué se puede hacer hoy, sin conectar nada

Abre http://localhost:3100 y hay una aplicación, no un prototipo. El circuito
entero es recorrible con el **canal de ensayo**, que pasa por aprobar,
verificar cuenta, enviar y reconciliar sin mandar nada a ninguna parte.

| Pantalla       | Qué hace de verdad                                               |
| -------------- | ---------------------------------------------------------------- |
| Panel          | Estado de todos los proyectos y lo que necesita tu atención      |
| Crear proyecto | Asistente de 4 etapas con los 16 datos; escribe la ficha real    |
| Resumen        | Puesta en marcha calculada del estado real, no casillas manuales |
| Investigación  | Fuentes, búsqueda y «¿qué encontraste en las últimas N horas?»   |
| Agentes        | 11 agentes; los 6 construidos se encienden y programan de verdad |
| Contenido      | Ideas y guiones con su respaldo, cada cifra trazada a su fuente  |
| Biblioteca     | Vídeos con su estado de transcripción y comprensión              |
| Calendario     | Agenda por días; programar y cancelar envíos                     |
| Publicaciones  | Historial con estados reales, incluido «en el aire»              |
| Conexiones     | OAuth entero + pasos exactos de cada plataforma + Drive          |
| Analítica      | Lo publicado con su última medición                              |
| Aprendizaje    | Patrones con su evidencia, o por qué todavía no hay ninguno      |
| Ajustes        | La ficha completa, editable, con historial de cambios            |

**Decisiones que conviene conocer antes de tocar nada:**

- **El registro de módulos manda.** `apps/web/lib/modules.ts` es la única fuente
  sobre qué existe y en qué estado. Un módulo no puede presentarse como
  terminado si ahí pone otra cosa.
- **El aprendizaje no usa modelo.** Es estadística con tres umbrales, y se
  calla cuando la muestra no da. Un LLM siempre encontraría un patrón.
- **El ensayo no inventa métricas.** Devuelve `null`. Números falsos acabarían
  cambiando cómo escribe el sistema de verdad.
- **Las credenciales se cifran atadas al proyecto.** Copiar la fila a otro
  proyecto no sirve: no descifra.

## Lo que se hizo el 12 de septiembre

Dos cosas, y la segunda importa más que la primera.

**El lector de capturas dejó de perder minutos.** El sexto análisis real tardaba
porque tomaba el cupo del día de Gemini por un límite pasajero y esperaba tres
veces por modelo. Ahora el `quotaId` del cuerpo los distingue, Groq salió del
lector (su `qwen` inventó la cuenta en las tres lecturas que hizo) y los 429 de
Mistral se esperan 3 s en vez de 15. Las cinco situaciones están en
`apps/web/lib/vision.test.ts`, que antes era un script del scratchpad.

**El sistema dejó de mentir sobre sí mismo.** Había tres sitios que construían
proveedores y la pantalla de Configuración mostraba dos: cuatro proveedores de
visión trabajaban sin aparecer. Ahora hay un catálogo único en
`packages/core/src/providers.ts` y tres pruebas que impiden que envejezca. La
auditoría completa, las decisiones y su motivo están en
[docs/AUTONOMOUS_CONTENT_OS.md](docs/AUTONOMOUS_CONTENT_OS.md), que es por donde
hay que empezar a leer en la sesión siguiente.

La conclusión de esa auditoría, por si no se lee nada más: **casi toda la
arquitectura del sistema autónomo ya estaba construida**. Lo que falta es una
pieza concreta, y es la de abajo.

## Lo siguiente, en orden

### 0 · El plan de contenido (la pieza que falta)

Sin esto, «gestiona el contenido de los próximos treinta días» no tiene dónde
vivir. El diseño está acordado y escrito en
[docs/AUTONOMOUS_CONTENT_OS.md](docs/AUTONOMOUS_CONTENT_OS.md): migración 0015
con `content_plans` y `content_plan_slots`, agente planificador, bucle de
adaptación que versiona el plan en vez de sobrescribirlo, y pantalla de
calendario. **Parar el servidor antes de migrar** (la trampa de PGlite de arriba).

### Después, lo que ya estaba en la lista

1. **Adaptador real de YouTube.** El motor de publicación está probado; falta
   la implementación contra su API, y sobre todo decidir honestamente si puede
   implementar `findByIdempotency` ([ADR-0021](docs/ADR/0021-publicar-sin-duplicar.md)).
2. **Sincronización de Drive.** El esquema, el OAuth y la interfaz están; falta
   el agente que barra la carpeta y arranque el trabajo al ver algo nuevo.
3. **Subida de archivos desde el navegador.** Necesita almacenamiento de
   objetos; hoy la biblioteca ingiere por ruta de archivo.
4. **Agentes de tendencias, estrategia, imagen y audio.** Los cuatro dependen
   de piezas que ya existen a medias; el centro de agentes dice cuál a cada uno.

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
