# ContentOS

Plataforma personal, privada y modular para crear, investigar, editar, publicar, medir y aprender — **por proyecto**, en aislamiento estricto, y **sin necesidad de estar conectado**.

> **Estado al 02/10/2026: implementado y desplegado, con integraciones externas pendientes de activación/verificación.** La web, el motor durable y el corredor multimedia existen. El estado operativo y la línea de tiempo están en [RETOMAR.md](RETOMAR.md); no confundir capacidades implementadas con cuentas conectadas.

---

## Idea

Múltiples proyectos independientes (Ropa infantil, Real Madrid, Gracia Accesorios, Vacas…), cada uno con su identidad, sus cuentas, su conocimiento, su estrategia, sus agentes y su presupuesto. Activas la investigación autónoma, cierras el ordenador, y al volver hay trabajo hecho.

## Por dónde empezar a leer

1. **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — empieza aquí. Los cinco problemas reales y cómo se resuelven.
2. [docs/ROADMAP.md](docs/ROADMAP.md) — las nueve fases y sus criterios de aceptación.
3. [docs/ADR/](docs/ADR/) — las decisiones, cada una con su porqué.

| Documento                                     | Contenido                                              |
| --------------------------------------------- | ------------------------------------------------------ |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md)       | Visión global, componentes, capas                      |
| [DATA_MODEL.md](docs/DATA_MODEL.md)           | Esquema, DDL, RLS                                      |
| [AGENTS.md](docs/AGENTS.md)                   | Contrato de agente, catálogo, router de modelos        |
| [WORKFLOW_ENGINE.md](docs/WORKFLOW_ENGINE.md) | Ejecución durable, reintentos, reanudación             |
| [SECURITY.md](docs/SECURITY.md)               | Aislamiento, secretos, políticas, inyección de prompts |
| [CLOUD.md](docs/CLOUD.md)                     | Infraestructura, entornos, despliegue                  |
| [INTEGRATIONS.md](docs/INTEGRATIONS.md)       | Integraciones externas y qué verificar                 |
| [ROADMAP.md](docs/ROADMAP.md)                 | Fases y criterios de aceptación                        |
| [COSTS.md](docs/COSTS.md)                     | Estimaciones y palancas de ahorro                      |
| [RISKS.md](docs/RISKS.md)                     | Riesgos por daño esperado                              |

## Relación con DinerControl

**Proyectos separados que comparten cuenta, no recursos.**

| Se comparte                         | No se comparte                          |
| ----------------------------------- | --------------------------------------- |
| Cuenta de Vercel, Supabase, GitHub  | Base de datos, pool de conexiones       |
| DNS del dominio (subdominio propio) | Credenciales, KEK, `.env`               |
| Stack y hábitos de desarrollo       | Repositorio, despliegue, `node_modules` |

Si ContentOS se cae, DinerControl no se entera. Y al revés. El porqué de cada frontera está en [ADR-0001](docs/ADR/0001-aislamiento-dinercontrol.md).

## Cinco cosas que conviene saber antes de opinar sobre el diseño

1. **El orquestador no es un LLM.** Es un ejecutor de DAG. El LLM se usa donde hay juicio, no para decidir el siguiente paso. [ADR-0003](docs/ADR/0003-orquestacion-determinista.md)
2. **El aislamiento entre proyectos falla en "no veo nada", nunca en "lo veo todo".** [ADR-0005](docs/ADR/0005-aislamiento-multiproyecto.md)
3. **El agente de vídeo no llama a ffmpeg.** Produce un timeline editable que un compilador traduce. [ADR-0006](docs/ADR/0006-edl-intermedia.md)
4. **El contenido de internet es dato, nunca orden.** [ADR-0009](docs/ADR/0009-defensa-inyeccion-prompts.md)
5. **La autonomía se gana, no se configura.** [ADR-0013](docs/ADR/0013-publicacion-hitl.md)

## Siguiente paso

Ver [operación autónoma](docs/OPERACION_AUTONOMA.md) y [plan de las once mejoras](docs/PLAN_AUTONOMIA.md).
Desarrollo local: `npm ci`, `npm run dev`. Verificación completa: `npm run verify`.
R2, backup diario, Pexels y permisos de plataformas necesitan configuración externa;
ninguna publicación real ni API de pago se activa por instalar dependencias.

Para trabajar en este proyecto hay que abrir una sesión en `Desktop/ContentOS` — esta carpeta es un repositorio independiente.
