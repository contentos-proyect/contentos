# ADR-0001 · Repositorio propio, hermano de DinerControl

**Estado:** Aceptada · 2026-08-19

## Contexto

El requisito es tajante: ContentOS no debe modificar, sobrescribir ni mezclar código, base de datos, `.env`, credenciales ni dependencias de DinerControl. Si uno falla, el otro no se entera. Pueden compartir infraestructura solo mediante integraciones deliberadas.

La sugerencia inicial era crear ContentOS como subcarpeta dentro de `Desktop/DinerControl`.

## Decisión

**Carpeta y repositorio propios en `Desktop/ContentOS`**, hermano de `DinerControl` y `TurnoNocturno`.

## Por qué no como subcarpeta

No es una cuestión de estilo. El `package.json` de DinerControl declara:

```json
"workspaces": ["apps/*", "packages/*", "packages/integrations/*", "packages/payments/*"]
```

Una carpeta dentro de ese árbol quedaría expuesta a:

- **Absorción por el grafo de workspaces** — npm resolvería e instalaría dependencias de ContentOS dentro del `node_modules` de DinerControl, con hoisting y conflictos de versión entre ambos.
- **`turbo.json` compartido** — las tareas de un proyecto disparándose al construir el otro.
- **Historia de git compartida** — un `git reset` o un `revert` alcanzaría a los dos.
- **`.gitignore` y `.env` compartidos** — un secreto de ContentOS visible desde el árbol de DinerControl.
- **Detección de proyecto en Vercel** confusa con dos aplicaciones en el mismo repositorio.

Cualquiera de esos cinco puntos convierte "juntos pero no revueltos" en "revueltos". Además, `Desktop/TurnoNocturno` ya establece el patrón de un proyecto por carpeta.

## Qué se comparte y qué no

| Se comparte                                  | No se comparte                |
| -------------------------------------------- | ----------------------------- |
| Cuenta de Vercel (proyectos distintos)       | Base de datos                 |
| Cuenta de Supabase (**proyectos distintos**) | Pool de conexiones            |
| Cuenta de GitHub (repos distintos)           | Credenciales y KEK            |
| DNS del dominio (subdominio propio)          | Proceso, despliegue y build   |
| Conocimiento y hábitos de desarrollo         | Dependencias y `node_modules` |

Nótese lo de Supabase: **proyecto distinto, no esquema distinto**. Un esquema aparte compartiría instancia, límite de conexiones y ventana de mantenimiento. El pooler ya tiró producción una vez por agotamiento de clientes; un ContentOS ocupando conexiones de la misma instancia reproduciría exactamente ese fallo.

## Consecuencias

**A favor**

- Aislamiento real de fallos, no nominal.
- Cada proyecto despliega, migra y revierte por su cuenta.
- ContentOS puede independizarse por completo el día que interese.

**En contra**

- Código común (utilidades, tipos) se duplica. _Aceptado_: se comparte poco y el acoplamiento costaría más que la duplicación.
- Dos repositorios que mantener.
- **Hay que abrir una sesión de Claude Code en `Desktop/ContentOS`** para trabajar en él. Esta sesión está anclada a DinerControl.
