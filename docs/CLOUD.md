# ContentOS — Nube e infraestructura

---

## 1. Stack elegido

| Capa           | Elección                                                | Por qué                                                                                        |
| -------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Frontend + API | **Next.js 16 (App Router)** en Vercel                   | Mismo stack que DinerControl: cero curva de aprendizaje, mismas herramientas, mismo despliegue |
| Lenguaje       | TypeScript estricto                                     | Contratos verificables entre agentes y adapters                                                |
| Monorepo       | npm workspaces + **Turborepo**                          | Idéntico a DinerControl, pero **en su propio repositorio**                                     |
| Base de datos  | **Supabase Postgres** (proyecto nuevo)                  | pgvector, pgmq, pg_cron y RLS en un solo sitio                                                 |
| ORM            | Prisma + SQL plano para RLS/migraciones                 | Igual que DinerControl                                                                         |
| Cola           | `pgmq`                                                  | Encolado transaccional con el mismo commit que el estado                                       |
| Reloj          | `pg_cron` + `pg_net`                                    | Independiente del plan de Vercel y de un frontend caído                                        |
| Objetos        | Supabase Storage → **Cloudflare R2** al llegar el vídeo | R2 no cobra egreso; con vídeo, eso decide la factura                                           |
| LLM            | **Vercel AI Gateway** + AI SDK                          | Una clave, fallback, uso contabilizado por petición                                            |
| Errores        | **Sentry** (proyecto propio)                            | Ya lo usas; solo hace falta un proyecto separado                                               |
| Trazas         | OpenTelemetry → tabla `events` propia                   | Las preguntas de tu §23 se responden en SQL                                                    |
| CI             | GitHub Actions                                          | lint · typecheck · test · **canarios de aislamiento**                                          |

**Node 24**, igual que DinerControl.

## 2. Por qué el mismo stack y no otro

Podría proponer Python para el tratamiento multimedia, o Go para los workers. Sería defendible en abstracto y **una mala decisión aquí**: un solo desarrollador (tú, con mi ayuda) mantendrá dos sistemas a la vez. Compartir stack significa que cada cosa que aprendes depurando DinerControl sirve en ContentOS y al revés.

La única parte donde TypeScript no es la herramienta obvia es el procesado de vídeo — y ahí el trabajo real lo hace **ffmpeg**, un binario, invocado igual desde cualquier lenguaje.

## 3. Topología

```mermaid
flowchart TB
  subgraph Cuenta["Cuentas compartidas — solo facturación y panel"]
    subgraph V["Vercel"]
      V1["proyecto: dinercontrol"]
      V2["proyecto: contentos"]
    end
    subgraph S["Supabase"]
      S1[("proyecto: DinerControl")]
      S2[("proyecto: ContentOS")]
    end
  end

  V2 --> S2
  V1 --> S1
  V2 -.X.-> S1
  V1 -.X.-> S2

  S2 --> R2[("Cloudflare R2")]
  V2 --> GW["AI Gateway"]

  style V2 fill:#1e3a5f,color:#fff
  style S2 fill:#1e3a5f,color:#fff
```

Comparten **cuenta**. No comparten **recurso**. Es exactamente lo que planteabas: juntos, no revueltos.

**Dominios:** si mantienes `dinercontrol.com`, ContentOS puede vivir en `studio.dinercontrol.com`. Comparten DNS, nada más. Si algún día ContentOS se convierte en producto propio, un dominio nuevo es un cambio de una línea.

## 4. Entornos

| Entorno      | Rama         | Base de datos                        | Para qué        |
| ------------ | ------------ | ------------------------------------ | --------------- |
| `local`      | —            | Supabase local (Docker) o rama de BD | Desarrollo      |
| `preview`    | cualquier PR | Rama de BD efímera                   | Revisar cambios |
| `production` | `main`       | Proyecto Supabase ContentOS          | Real            |

**Regla, heredada de tu experiencia con DinerControl: la migración va a producción antes que el despliegue del código.** El código nuevo tolera el esquema viejo; el esquema nuevo no salva a un código que ya falló. Migraciones siempre compatibles hacia atrás (añadir columna nullable → rellenar → hacer obligatoria en un despliegue posterior).

**El pooler va en modo transacción. Siempre.** El modo sesión ya tiró producción una vez por el techo de clientes. Y aquí, además, `SET LOCAL` depende de ello para el aislamiento por RLS: son dos motivos independientes que apuntan a lo mismo.

## 5. Cómo escala el trabajo pesado

```mermaid
flowchart LR
  T["tick"] --> L{"carril del paso"}
  L -->|inline| F["Vercel Function<br/>Fluid Compute · hasta 300 s"]
  L -->|container| C["Contenedor bajo demanda<br/>minutos u horas"]
  L -->|local| P["PC de Alberto<br/>GPU · opt-in"]
```

- **`inline`** cubre todo hasta la fase 3. Investigar, analizar, escribir y publicar son peticiones y pensamiento: caben de sobra.
- **`container`** llega con el vídeo. La elección concreta (Fly Machines, Cloud Run Jobs, Vercel Sandbox, Modal) **se decide al llegar a la fase 3**, midiendo el trabajo real. Decidirlo ahora sería adivinar. El puerto `Executor` deja la decisión abierta sin coste.
- **`local`** es opt-in: un worker que se registra, hace _pull_ de jobs marcados `local` y los devuelve. Cuando tu PC está apagado, esos jobs esperan; el resto del sistema no se entera.

## 6. Almacenamiento

| Momento   | Dónde            | Por qué                                         |
| --------- | ---------------- | ----------------------------------------------- |
| Fases 1–2 | Supabase Storage | Ya está ahí, cero configuración, volumen mínimo |
| Fase 3+   | Cloudflare R2    | **Egreso gratis**                               |

El disparador para migrar es concreto: **cuando el egreso mensual supere ~50 GB**. Con vídeo se cruza rápido, y en los proveedores que cobran salida el egreso llega a ser el 80% de la factura de almacenamiento. Detrás de un puerto `Storage`, migrar es cambiar una implementación y copiar objetos.

Ciclo de vida: originales para siempre; renders intermedios 30 días (se regeneran desde el EDL); temporales 24 h.

## 7. Observabilidad

Tres niveles, y ninguno depende de un panel externo para las preguntas importantes:

1. **`events`** — timeline legible por proyecto. Alimenta "Durante tu ausencia" y las preguntas de tu §23.
2. **Sentry** — excepciones con `project_id`, `run_id` y `step_key` como tags. Proyecto Sentry propio, separado del de DinerControl, para que las alertas no se mezclen.
3. **`cost_ledger`** — atribución de gasto por proyecto, agente, modelo y run.

Alertas mínimas desde el día uno: run fallido en carril crítico, integración en `needs_auth`, presupuesto al 80%, cola creciendo sin drenar, tick sin ejecutarse en 10 minutos.

La última es la más importante y la que más se olvida: **es el latido**. Si el tick muere, el sistema deja de trabajar en silencio, y el síntoma es que "no pasa nada" — que es indistinguible de "no había nada que hacer".

## 8. Puesta en marcha

Lo que hace falta antes de escribir la primera línea de la fase 1:

1. Repositorio GitHub `ContentOS` (privado). — _pendiente de tu visto bueno_
2. Proyecto Supabase nuevo, región europea (Frankfurt), plan a decidir.
3. Proyecto Vercel nuevo enlazado al repositorio.
4. AI Gateway habilitado.
5. Proyecto Sentry nuevo.
6. Generar el KEK y guardarlo en tu gestor de contraseñas. **Si se pierde, se pierden todas las credenciales.**

Ninguno lo puedo hacer yo: crean recursos, cuestan dinero o requieren tus credenciales. Cuando digas, te doy la secuencia exacta de comandos y los ejecutas tú.

## 9. Coste de infraestructura

Ver [COSTS.md](COSTS.md). Resumen: la infraestructura es lo barato (~20–45 €/mes). **El gasto de modelos e IA es el que decide la factura**, y por eso el freno de presupuesto es arquitectura, no adorno.
