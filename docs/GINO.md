# GINO, la puerta de entrada — diseño

> **Implementación vigente al 02/10/2026:** además del catálogo de órdenes,
> conversación general en web y Telegram con historial y estado real. Conversar
> no ejecuta herramientas; Telegram mantiene aprobaciones y consultas, y remite
> las órdenes a la web. No hay navegación web ni modelo local instalado.
> Ver [REVISION_INTEGRAL_2026-10-02.md](REVISION_INTEGRAL_2026-10-02.md).

Lo pidió Alberto (dueño) el 26/09/2026, con sus palabras: «un panel inicial tipo
Claude o cualquier IA que me diga HOLA, ¿QUÉ HACEMOS?, vinculado con todo el
proyecto y todas las funciones; GINO en mascota —un perrito, como la mascota de
Codex— y GINO en chat, donde le diga "vamos a hacer un nuevo proyecto, vamos a
preparar contenido para esta cuenta, te voy a dar el acceso, programa la
investigación, las cuentas similares o competencias son estas", "prográmalo para
las 3pm durante 3 días, 7 días, 10 días, 1 mes" y lo haga en automático,
entienda todo el proceso, pueda autogestionarse y seguir instrucciones».

## Principios que NO se negocian

1. **Entiende cualquier frase, ejecuta solo un catálogo cerrado** (ADR-0003,
   ADR-0009, `packages/agents/src/gino/traductor.ts`). El modelo, si interviene,
   solo elige tipos de paso del catálogo; cada argumento de texto (nombres,
   @cuentas, URLs) debe aparecer en la frase original normalizada, y cada número
   (horas, días, piezas) debe salir de la frase (dígitos o palabras). Lo demás se
   tira.
2. **Proponer → confirmar.** Leer contesta al momento. Si la orden cambia algo,
   GINO devuelve una tarjeta con la lista de pasos en español llano y tres
   botones: «Hazlo», «Cambiar» (rellena la caja con la frase para editarla) y
   «Descartar». Una frase mal entendida nunca ejecuta nada sin ese toque.
3. **Nunca contraseñas en el chat.** Dar acceso a una cuenta = botón al flujo
   OAuth oficial que ya existe (Conexiones). Si alguien pega una contraseña o un
   token, GINO no lo guarda en el turno (se enmascara) y avisa.
4. **Publicar sigue igual**: el nivel de PUBLISH y `PUBLISH_LIVE` mandan. GINO
   puede explicar cómo subir el nivel, no saltárselo.
5. Toda acción de servidor nueva empieza con `await exigirSesion()`.

## A · Paquete `packages/agents/src/gino/orden.ts` (lógica pura + pruebas)

```ts
export type PasoOrden =
  | { tipo: 'crear_proyecto'; nombre: string; descripcion: string | null }
  | { tipo: 'competidores'; cuentas: string[] }      // @handles y URLs de perfiles ajenos
  | { tipo: 'referencias'; enlaces: string[] }       // URLs propias o de inspiración
  | { tipo: 'investigar' }                           // encender la investigación
  | { tipo: 'campana'; dias: number; horas: number[]; piezasPorSemana: number | null; plataformas: string[] }
  | { tipo: 'conectar'; plataforma: 'instagram' | 'facebook' | 'youtube' | 'google' }
  | { tipo: 'accion'; habilidad: Accion; argumento: string | null } // las de intencion.ts
export interface Orden {
  proyecto: { existente: string } | { nuevo: string } | null // slug existente o nombre nuevo
  pasos: PasoOrden[]
  soloLectura: boolean          // true si no hay pasos que cambien algo
  porque: string
}
export function entenderOrden(texto: string, proyectos: { slug: string; name: string }[]): Orden
export async function traducirOrden(...) // respaldo con modelo, misma correa que traductor.ts
```

Reglas (sin modelo) que deben cubrir, con pruebas por cada una:

- Proyecto nuevo: «nuevo proyecto (llamado|para|de) X», «vamos a hacer un proyecto X».
- Proyecto existente: su nombre o slug mencionado («para Ropa infantil…»).
- @cuentas (`@[a-z0-9._]{2,30}`) y URLs de instagram/tiktok/youtube/facebook/x:
  si la frase habla de competencia/competidores/similares/cuentas parecidas →
  `competidores`; si son «mis redes», «mi cuenta», «esta cuenta», referencias o
  inspiración → `referencias`.
- Hora: «a las 3pm», «a las 3 de la tarde», «a las 15:00», «15h», «9 y 18»,
  «por la mañana» (10), «al mediodía» (12), «por la tarde» (17), «por la noche» (20).
- Duración: «durante/por N días|semanas|meses», «una semana», «un mes», «10
  días», «hoy», «mañana» → `dias` 1..120.
- Frecuencia: «N (piezas|posts|publicaciones) al día» → 7N/semana, «N por
  semana», «todos los días» → 7, «a diario» → 7.
- «programa la investigación», «investiga», «vigila» → `investigar`.
- «te voy a dar el acceso», «conecta (mi) instagram…» → `conectar`.
- Hora/duración/frecuencia juntos o con «prepara contenido», «encárgate»,
  «hazlo en automático» → un paso `campana` (defecto: dias 7, horas [] = las que
  decida el plan, piezasPorSemana null = la cadencia del proyecto).
- Lo que no sea nada de lo anterior: delega en `entender()` de intencion.ts y
  lo envuelve como paso `accion` (o `soloLectura` si es de leer).
- La frase de ejemplo de Alberto debe salir entera: «vamos a hacer un nuevo
  proyecto para la tienda Luna, las competencias son @mimos.kids y @bebeshop,
  programa la investigación y publica a las 3pm durante 10 días» → nuevo "Luna"
  (o "la tienda Luna"), competidores [@mimos.kids, @bebeshop], investigar,
  campana {dias 10, horas [15]}.

## B · Web: ejecutar y recordar

- Migración `packages/db/migrations/0024_gino_global.sql`: tabla
  `gino_turnos (id uuid pk default app.uuid_generate_v7(), user_id uuid not null
references users(id) on delete cascade, project_id uuid references projects(id)
on delete set null, at timestamptz not null default now(), pregunta text not
null, respuesta jsonb not null, orden jsonb, estado text not null default
'respondido' check (estado in ('respondido','propuesta','hecha','descartada',
'fallida')), resultado jsonb)`, índice (user_id, at desc), `enable row level
security` sin políticas (como `users`/`sessions`: se accede con `withSystem`).
  Mira 0021 para el patrón.
- `apps/web/lib/gino-orden.ts` (server-only):
  - `hablar(usuario, texto)`: entiende; si es solo lectura contesta con
    `responderLectura` del proyecto (o, sin proyecto, un resumen global de todos:
    qué hay, qué espera, qué falla — reutiliza `avisos()` y `estadoGeneral()` de
    `lib/queries.ts`); si cambia algo, guarda el turno como `propuesta` con la
    orden y devuelve la tarjeta. Si falta el proyecto y hay varios, pregunta cuál
    (chips con los proyectos).
  - `ejecutar(usuario, turnoId)`: ejecuta los pasos en orden, cada uno con las
    funciones que ya existen: crear proyecto (extrae la lógica de
    `crearProyectoCompleto` a una función de lib reutilizable), competidores →
    `config.references` con `guardarConfig`, referencias → `analizarEnlace`,
    investigar → la misma lógica que el interruptor de investigación,
    campana → config `piloto.horizonteDias = dias`, cadencia (horas,
    piezasPorSemana, plataformas) donde la lea `cadenciaDelProyecto`
    (packages/agents/src/plan/handlers.ts), `piloto.finCampana` = hoy local +
    dias, y `encenderPiloto(projectId, 'gino', dias)`; conectar → no ejecuta,
    devuelve el enlace a Conexiones/OAuth; accion → el mismo camino que usa
    `ginoAction` hoy (extrae `ejecutarIntencion`). Guarda resultado paso a paso;
    si uno falla, para y lo dice.
- Horizonte: amplía `piloto.horizonteDias` a cualquier entero 1..120 (Ajustes
  ofrece 1, 3, 7, 10, 30 y «otro»).
- Fin de campaña (packages/agents, en `system.alerts` o mantenimiento): si hoy
  (fecha local del proyecto, `fechaLocalDeHoy`) > `piloto.finCampana`, desactiva
  la programación `plan`, evento `project.campana_terminada` y aviso al móvil
  «Campaña terminada en X: ¿la renuevo?» (una vez).
- Acciones: `ginoHablarAction(prev, formData)` (para `useActionState`),
  `ginoConfirmarAction`, `ginoDescartarAction`.

## C · Web: la pantalla

- `/` (apps/web/app/page.tsx) pasa a ser GINO:
  - Mascota `app/ui/gino-mascota.tsx`: perrito en SVG pixel-art propio (nada de
    imágenes externas), 5 ánimos con keyframes CSS: `bien` (mueve la cola),
    `trabajando` (escarba/teclea), `dormido` (zzz), `alerta` (ladra, bocadillo
    «!»), `celebrando` (salta). Respeta `prefers-reduced-motion`. El ánimo sale
    de `estadoGeneral()`; al pasar el ratón o tocarlo dice el motivo.
  - Saludo «Hola, ¿qué hacemos?» y debajo una frase de estado («Todo en orden:
    3 piezas esperando tu visto bueno» / «Google se desconectó en Ropa infantil»).
  - Caja grande (Enter envía, Mayús+Enter salto de línea), estado «GINO está
    pensando…» mientras responde (la mascota pasa a `trabajando`).
  - Sugerencias en chips: «Nuevo proyecto…», «¿Qué has hecho esta semana?»,
    «Prepara contenido para…», la frase de ejemplo de campaña.
  - Hilo de los últimos turnos globales; la tarjeta de propuesta con la lista de
    pasos y «Hazlo / Cambiar / Descartar»; al ejecutar, cada paso con ✓ o ✗.
  - Debajo, compacto, lo que había en el panel (proyectos y avisos).
- Móvil primero (375 px sin scroll horizontal). Usa los tokens de
  `app/globals.css`; dark mode si el resto lo tiene.
- Barra lateral: «GINO» arriba del todo → `/`. La página de GINO por proyecto
  sigue funcionando (puede enlazar al inicio).
- `lib/modules.ts` y `lib/rutas.test.ts` coherentes.

## Afinado tras la segunda conversación con Alberto (26/09/2026)

Dos cosas distintas, las dos obligatorias: **la mascota** (un perrito bonito,
diseñado a medida, sin licencias de terceros) y **el chat de inicio**, «conectado
con todo, accesible a todo, con permiso de todo», que entienda, se autogestione,
diga qué pasó y cuándo, y organice de 1, 3, 5, 8, 10 días, un mes, dos meses…

Cambios sobre lo de arriba:

1. **El cerebro es un modelo, con correa.** Cuando hay proveedor disponible, el
   modelo interpreta PRIMERO (con los últimos turnos como contexto, para que «sí,
   y también a las 6» funcione) y devuelve un plan en JSON contra el catálogo.
   Las reglas de `orden.ts` son la vía rápida (frases obvias, sin gastar cuota) y
   el respaldo cuando no hay modelo. La validación no cambia: tipo de paso del
   catálogo, textos presentes en la frase o en la conversación, números que
   salen de la frase.
2. **Catálogo = todo el sistema.** Cada acción que hoy tiene botón (las de
   `app/acciones.ts`, `app/actions.ts`, `app/acciones-enlaces.ts`) tiene su paso:
   proyectos (crear, pausar, reanudar, parar todo), ajustes (ficha, tono, temas
   vetados, competidores, horizonte, zona horaria, nivel de publicar), fuentes
   (añadir, activar, quitar), investigación, plan, contenido (ideas, guiones,
   aprobar/rechazar), imagen (generar, adaptar, rotular), vídeo, biblioteca,
   Drive, aprobaciones (decidir), envíos (programar, cancelar), análisis,
   conexiones. Las de leer incluyen **historial**: «qué pasó (hoy | el martes |
   esta semana | entre X e Y) en (proyecto)», con hora exacta de cada cosa.
3. **Horizonte libre**: cualquier número de días de 1 a 180 («dos meses» = 60);
   el plan acepta hasta 180.
4. **Qué pide confirmación**: leer y las acciones sueltas y reversibles
   (investigar, generar una imagen, pausar) se hacen al momento, como hoy; las
   órdenes compuestas o las que borran, desconectan, aprueban envíos o cambian
   el nivel de publicar muestran la tarjeta «Hazlo / Cambiar / Descartar».
5. **Accesos y contraseñas**: GINO nunca las recibe ni las guarda; cuando hace
   falta un acceso devuelve el **enlace directo**: el botón OAuth de la
   plataforma para ese proyecto, o —para claves de proveedores que viven en el
   entorno de Vercel— el enlace a la página de variables del proyecto en Vercel
   con el nombre exacto de la variable. Si alguien pega algo que parece un
   secreto, se enmascara antes de guardar el turno y GINO lo dice.
6. **La mascota**: SVG propio estilo kawaii (cabeza grande, orejas caídas, ojos
   grandes con brillo, mejillas), con piezas animables por separado (cola,
   orejas, ojos que parpadean, boca) y los cinco ánimos. Vive también, pequeña,
   en la barra lateral, para que el estado se vea desde cualquier pantalla.
