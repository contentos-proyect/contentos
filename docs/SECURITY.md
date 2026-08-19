# ContentOS — Seguridad

---

## 1. Modelo de amenaza

Sistema personal, un usuario. Eso descarta amenazas de multi-inquilino hostil, pero deja cinco que son muy reales:

| #   | Amenaza                                           | Daño                                                      | Probabilidad         |
| --- | ------------------------------------------------- | --------------------------------------------------------- | -------------------- |
| 1   | **Fuga entre proyectos**                          | Contenido, estrategia o credenciales de una marca en otra | Alta si no se diseña |
| 2   | **Publicación en cuenta equivocada**              | Irreversible y público                                    | Media                |
| 3   | **Inyección de prompt desde contenido rastreado** | Acción no autorizada, exfiltración                        | **Alta** — es rutina |
| 4   | **Fuga de credenciales**                          | Toma de control de cuentas sociales                       | Baja, daño enorme    |
| 5   | **Fuga de presupuesto**                           | Factura desbocada                                         | Alta sin freno       |

La #3 no estaba en tu documento y es la que más subestima todo el mundo al construir agentes que leen internet.

## 2. Aislamiento entre proyectos

Tres capas independientes. Ninguna confía en las otras — esa es la idea.

### Capa 1 — Base de datos

RLS con `FORCE`, rol sin `BYPASSRLS`, `SET LOCAL app.project_id` por transacción. El detalle completo, incluido por qué `SET LOCAL` y no `SET` con el pooler en modo transacción, está en [DATA_MODEL.md](DATA_MODEL.md) §10.

Modo de fallo por diseño: **si el scope no se establece, se ven cero filas.** Olvidarse es notorio e inmediato, no silencioso.

### Capa 2 — Código

```ts
// Un ProjectScope solo lo fabrica el motor al arrancar un paso.
// El constructor es privado al paquete; no se exporta.
class ProjectScope {
  private constructor(
    readonly projectId: ProjectId,
    readonly caps: Capability[],
  ) {}
  static forStep(step: RunStep, tx: Transaction): ProjectScope {
    /* … */
  }
}

// Los repositorios exigen el scope. No aceptan un string suelto.
interface KnowledgeRepo {
  search(scope: ProjectScope, q: Query): Promise<KnowledgeItem[]>
}
```

Un `project_id` como `string` es fácil de pasar mal. Un `ProjectScope` que solo el motor construye, no. El sistema de tipos hace imposible el error más probable en vez de confiar en revisar cada PR.

### Capa 3 — CI

Una suite de canarios que, para **cada** función de repositorio:

1. Crea dos proyectos con datos.
2. Abre scope del proyecto A.
3. Intenta leer/escribir/borrar datos de B por todos los caminos: id directo, filtro, join, búsqueda vectorial, agregación.
4. **Falla el build si alguno devuelve algo.**

Se genera por reflexión sobre el registro de repositorios, así que **un repositorio nuevo sin canario también rompe el build**. Sin eso, la suite envejece: se escriben canarios para lo que existe hoy y nadie los añade después.

> Es la lección directa de tus commits `fix(aislamiento)` y `fix(sync)` en DinerControl. Ahí el aislamiento se fue arreglando a posteriori, cota a cota. Aquí es una condición de compilación desde el primer día.

### Capa extra — Detección en ejecución

El guardarraíl de salida (§7 de [AGENTS.md](AGENTS.md)) marca si la salida de un agente menciona entidades exclusivas de otro proyecto. Bloquea y alerta. Detecta la fuga por el canal que las otras tres capas no cubren: el _contexto del modelo_.

## 3. Credenciales

**Cifrado con sobre (envelope encryption):**

```
KEK  (Key Encryption Key)   → variable de entorno, fuera del repositorio, rotable
 └── DEK por proyecto       → cifrada con la KEK, guardada en BD
      └── credenciales      → AES-256-GCM con la DEK
```

Reglas, sin excepciones:

- Ningún secreto en el repositorio, ni en `.env` versionado, ni en logs, ni en mensajes de error, ni en el contexto de un LLM.
- Los agentes reciben **referencias** (`credential_id`), nunca valores. El adapter resuelve en el momento de la llamada.
- El `SecretResolver` exige `ProjectScope`: pedir una credencial de otro proyecto no compila y, si compilara, RLS devolvería vacío.
- Redacción automática en logs por patrón (`Bearer`, `sk-`, `ya29.`, `AIza`, JWT) — una segunda red por si algo se cuela.
- Rotación: `expires_at` vigilado por Maintenance; refresco de token OAuth antes de vencer, no después de fallar.

**Nota sobre Supabase Vault:** es una alternativa nativa atractiva a implementar el sobre a mano, pero su estado y el de `pgsodium` han cambiado en las últimas versiones. **Verificar antes de decidir**; el cifrado a nivel de aplicación descrito arriba es el plan por defecto porque es portable y no depende de la evolución de una extensión.

## 4. Capacidades y políticas

Seis capacidades, como pedías en §22:

| Capacidad   | Ejemplos                                                   | Por defecto            |
| ----------- | ---------------------------------------------------------- | ---------------------- |
| `READ`      | Investigar, leer métricas, buscar                          | Automático             |
| `WRITE`     | Crear ideas, guiones, EDLs, borradores                     | Automático             |
| `PUBLISH`   | Publicar, programar, responder comentarios                 | **Aprobación**         |
| `DELETE`    | Borrar activos, despublicar                                | **Aprobación siempre** |
| `FINANCIAL` | Gastar por encima del umbral, contratar cuota              | **Aprobación siempre** |
| `ADMIN`     | Cambiar configuración crítica, credenciales, integraciones | **Aprobación siempre** |

```ts
type Decision =
  | { allow: true }
  | { allow: false; reason: string }
  | { requireApproval: true; capability: Capability; expiresIn: Duration }

policyEngine.authorize({ action, scope, actor, payload }): Decision
```

`DELETE`, `FINANCIAL` y `ADMIN` **nunca** se automatizan, ni en el nivel máximo de la rampa de confianza. No es una preferencia configurable: está codificado. Son las tres únicas familias de acción donde un error no tiene vuelta atrás y no hay ganancia que compense el riesgo.

Las aprobaciones **caducan** (`approvals.expires_at`). Una autorización de hace tres semanas ya no representa tu intención de hoy.

## 5. Defensa contra inyección de prompts

Cinco capas, ordenadas de la más fiable a la menos:

**1. Separación de canal.** Instrucciones y datos nunca comparten el mismo espacio. El contenido externo va en un bloque delimitado, precedido de una advertencia explícita de que es material a analizar y que cualquier instrucción dentro es parte del dato, no una orden.

**2. Lista blanca de herramientas** _(la más importante)_. El Research Agent no tiene herramienta de publicación, ni de escritura de credenciales, ni de configuración. Una inyección perfectamente exitosa no consigue nada porque **la capacidad no existe en ese contexto**. Todo lo demás es defensa en profundidad; esto es la puerta cerrada.

**3. Sin secretos en contexto.** No se puede exfiltrar lo que nunca estuvo ahí.

**4. Egress acotado.** Los adapters solo alcanzan dominios en lista blanca. Un "envía esto a evil.example" no sale de la red.

**5. Gobierno de acciones.** Toda acción irreversible pasa por el `PolicyEngine`, que responde a la _cadena de origen_, no al texto de la petición. Una acción cuya cadena de origen incluye contenido no confiable **nunca** se auto-aprueba, sea cual sea su nivel en la rampa de confianza.

El punto 5 merece énfasis: la rampa de confianza sube la autonomía de acciones nacidas de **tus** órdenes o de rutinas programadas. Una acción propuesta a raíz de una página web rastreada arranca siempre en nivel 0. La confianza se atribuye al origen, no a la acción.

## 6. Publicar en la cuenta correcta

Tres comprobaciones encadenadas antes de cada publicación:

1. `social_accounts.project_id` coincide con el scope del run.
2. El token resuelve a un `external_account_id` que coincide con el guardado. **Si no coincide, se aborta** y se marca la integración como comprometida.
3. El `handle` devuelto por la plataforma coincide con el declarado.

La #2 es la que de verdad protege: detecta que se reconectó una cuenta distinta sin actualizar el proyecto, que es el camino realista hacia "publicó en la cuenta equivocada". Se revalida cada vez, no solo al conectar; `verified_at` deja constancia.

## 7. Datos personales y contenido

- Ningún dato personal en URLs ni en query strings.
- Los comentarios y métricas se guardan agregados salvo que se necesite el detalle.
- El contenido con copyright que se ingiere se guarda **por referencia** (URL + extracto corto), no copiado entero, salvo material propio.
- Antes de publicar material generado se comprueba que no reproduce sustancialmente una fuente.

## 8. Frontera con DinerControl

|                       |                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------- |
| Repositorio           | Distinto (`ContentOS`, carpeta hermana)                                                  |
| Base de datos         | **Proyecto Supabase distinto**, no un esquema distinto                                   |
| Credenciales          | Almacén propio, KEK propia                                                               |
| Proyecto Vercel       | Distinto                                                                                 |
| Dominio               | Subdominio propio (p. ej. `studio.…`) — comparte DNS, no comparte proceso                |
| Cuentas de plataforma | Compartidas (Vercel, Supabase, Google) a nivel de **organización**, nunca de **recurso** |

Una caída, una migración fallida o un agotamiento de conexiones en uno **no puede** alcanzar al otro, porque no comparten ni proceso ni base de datos ni pool. Comparten factura y panel de control, nada más. [ADR-0001](ADR/0001-aislamiento-dinercontrol.md)

## 9. Copias de seguridad y recuperación

- Postgres: backups automáticos de Supabase + PITR (requiere plan de pago; verificar el plan del proyecto nuevo).
- Almacenamiento de objetos: versionado activado en el bucket; los renders se pueden regenerar desde el EDL, así que solo los **originales** son verdaderamente irreemplazables.
- Los originales de Drive siguen en Drive: es la copia de seguridad natural del material fuente.
- Secretos: el KEK debe existir fuera del sistema (gestor de contraseñas). **Si se pierde el KEK, todas las credenciales se vuelven ilegibles** y hay que reconectar cada cuenta. Es el único punto único de fallo aceptado, y es consciente.

## 10. Auditoría

Todo cambio de configuración, toda aprobación, toda publicación y toda acción `ADMIN` deja fila con actor, momento, motivo y `run_id`. `project_config_revisions`, `approvals` y `events` son append-only. Sin `UPDATE`, sin `DELETE`.
