# Revisión integral — 02/10/2026

## Resultado y alcance

Valoración operativa provisional: **82/100**, juicio de ingeniería, no porcentaje
de pruebas ni garantía de seguridad. La autonomía completa depende de conexiones,
recuperación de producción y pruebas reales. No afirmar «100 %», «sin
vulnerabilidades» o «inteligencia igual a ChatGPT».

Los once puntos tienen implementación y pruebas; R2 y el backup **de producción**
no están activados sin sus secretos. Publicación real y gasto siguen deshabilitados.
GINO añade conversación, no acceso ilimitado a código o cuentas.

## Cuatro pasadas de comprobación

1. **Auditoría inicial:** código, suite completa, base de producción, cola,
   permisos y proveedores. Detectados fallos de JSON/social, diagnóstico falso
   de salud, límites de objetos y ausencia de recuperación/backup comprobado.
2. **Regresión local:** suite completa tras los cambios, FFmpeg real, render
   local y casos de fallo. R2 probado con servicio simulado: 9 MB, lectura
   parcial, identidad e aislamiento. No equivale a conectar Cloudflare.
3. **Infraestructura real:** el simulacro PostgreSQL de GitHub exportó, cifró,
   descifró y restauró **53 tablas** en dos bases aisladas. Corregidos cliente
   PostgreSQL y retorno del proceso. [Simulacro satisfactorio 85f62c7](https://github.com/contentos-proyect/contentos/actions/runs/36973322558),
   [CI satisfactoria](https://github.com/contentos-proyect/contentos/actions/runs/36973322442).
   No era una copia de la base del usuario. Los correos fallidos corresponden
   a ejecuciones anteriores, no al resultado corregido.
4. **GINO/interfaz/seguridad y operación:** pregunta abierta y `/estado` en
   navegador con base local aislada. Sin proveedores, reconoce indisponibilidad;
   no simula respuesta. PGlite prueba usuario autorizado, secretos, concurrencia
   y cuota; el webhook prueba chat vinculado, deduplicación y texto escapado.
   La sonda real distingue reloj sano de fábrica/integraciones incompletas.

Se reutilizan caché y pruebas específicas; no se repiten cuatro tareas idénticas
para aparentar cobertura. La verificación final y el despliegue se registran en RETOMAR.

Verificación final local: **1.450 pruebas y 28 tareas satisfactorias**, incluidos
formato, lint, tipos y compilación. A las 07:05 UTC el tick real recuperó el
último `plan.cycle`: terminó correctamente sin guion nuevo, sin reciclar otro
antiguo. `social` produjo cero copias, no una pieza nueva. La salud sigue degradada
por trabajos muertos recientes, integraciones y falta de backup de producción.

## GINO: capacidades y límites

- Preguntas generales en español con proveedores configurados, estado real y
  seis turnos anteriores del usuario; historial persistente compartido.
- Órdenes de la web: catálogo validado, propuesta y confirmación. La respuesta
  conversacional no dispara herramientas, publicaciones ni cambios de permisos.
- Telegram: chat privado vinculado, conversación, `/estado`, `/ayuda` e historial.
  Aprobaciones/edición de respuestas separadas. **Órdenes generales en la web**,
  no mediante texto libre del bot.
- Diez consultas por cinco minutos, una simultánea por usuario, plazo limitado
  y cancelación propagada. Secretos detectados no se envían al modelo.
- Sin navegación web conversacional; no garantiza noticias actuales ni acierto
  universal. La calidad depende del modelo disponible y sus cuotas.

## IA local comprobada

No se encontró Ollama instalado ni servidor local activo. Hardware consultado:
aproximadamente 12 GB de RAM e Intel HD Graphics 4000. El adaptador opcional ahora
envía esquema JSON y respeta cancelaciones. [Documentación oficial](https://docs.ollama.com/capabilities/structured-outputs).

No se instaló un modelo grande sin GPU moderna. Un modelo pequeño requiere
evaluación de español, latencia y consumo; no equivale a un modelo potente.
Vercel tampoco alcanza el `localhost` de Alberto: harían falta worker propio
y conectividad privada para usarlo desde la web pública.

## Comparación investigada

| Referencia                                                                           | Aporte                                                        | Aplicación a ContentOS                                                                                        |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [Postiz oficial](https://github.com/gitroomhq/postiz-app)                            | Calendario, conectores, estadísticas, API y ejecución durable | Checklist de permisos y conexiones verificadas; no sustituir motor ni copiar código AGPL sin revisar licencia |
| [Postiz MCP](https://postiz.com/mcp)                                                 | Control mediante conversación/herramientas                    | Posible interfaz propia con identidad, presupuesto y aprobación, no acceso irrestricto                        |
| [Mixpost AI Assist](https://docs.mixpost.app/ai-assist/)                             | Generar y refinar textos dentro del flujo editorial           | Edición con vista previa; no confundir asistencia con publicación autónoma                                    |
| [LangChain social-media-agent](https://github.com/langchain-ai/social-media-agent)   | Escritura desde fuentes y revisión humana                     | Mejorar trazabilidad; sus servicios externos no eliminan costes ni permisos                                   |
| [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence) | Guardar y reanudar ejecuciones                                | Ya hay runs/steps/cola SQL: ampliar recuperación sin reescritura innecesaria                                  |

Se buscaron resultados públicos en GitHub, foros, X y Facebook. Evidencia técnica
verificable principalmente en repositorios/documentación; sin acceso a grupos
privados ni opiniones sociales presentadas como prueba.
Un [hilo público de autoalojamiento](https://www.reddit.com/r/selfhosted/comments/1m8043i/has_anyone_here_successfully_installed_postiz_and/)
refleja dificultades de conexión a redes: contexto anecdótico, no prueba técnica.

## Cambios relevantes de las plataformas

- Pexels anuncia pausa de nuevas claves API al 02/10. Alternativa ya implementada:
  Pixabay, pendiente de aportar credencial y verificar descargas reales.
  [Aviso oficial](https://help.pexels.com/hc/en-us/articles/900004904026-How-do-I-get-an-API-key).

- Next.js 16.3.1 → 16.3.8 tras avisos de seguridad, incluido
  [recorrido de rutas en Windows](https://github.com/advisories/GHSA-p293-qw3h-jr36).
  Producción sin avisos conocidos en `npm audit --omit=dev`; quedan dos moderados
  de desarrollo en Vitest. No demuestra ausencia de vulnerabilidades desconocidas.
- YouTube cambió `mostPopular` el 21/07/2025 a música/cine/videojuegos, no
  tendencias generales del nicho. Descripción del agente corregida y visitas
  nulas ya no tratadas como cero. Shorts tiene otra definición de visitas:
  no comparar sin matices con vídeos largos.
  [Historial oficial](https://developers.google.com/youtube/v3/revision_history?hl=en).

## Siguiente inversión útil

1. Conexiones externas, pieza completa con clips/música y backup de producción
   almacenado/restaurado: bloqueo principal, no instalar más frameworks.
2. Asistente de configuración con checklist, prueba de permisos y avisos
   accionables; nunca verde solo por tener una clave.
3. Consulta de fuentes actuales con citas, herramientas limitadas y defensa
   frente a instrucciones hostiles: aún no implementada en conversación.
4. Tendencias del nicho con búsquedas acotadas y dos muestras; no llamar «viral»
   a un título por una cifra aislada.
5. Evaluación fija de preguntas/órdenes por proveedor, calidad audiovisual,
   latencia/coste. Órdenes desde Telegram solo con catálogo y confirmación
   inequívoca equivalentes a la web.

Activación: [OPERACION_AUTONOMA.md](OPERACION_AUTONOMA.md).

Cierre de código `11c52b8`: [CI final satisfactoria](https://github.com/contentos-proyect/contentos/actions/runs/37024410379),
28 tareas; 1.429 pruebas aprobadas y 22 multimedia omitidas en CI (sí pasaron
localmente). Última regresión: 23 pruebas GINO aprobadas. Producción y respaldo
listos en Vercel, sin activar publicación ni gasto. Pasos externos completos:
[guía de Alberto](PASO_A_PASO_ALBERTO_2026-10-02.md).
