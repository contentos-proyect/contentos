# Rediseño visual de ContentOS

## Dirección — 11/10/2026

ContentOS es un estudio de contenido con un asistente, no un panel de servidores.
El rediseño conserva los datos, permisos, aprobaciones y acciones existentes.
No activa publicaciones, autonomía ni proveedores de pago.

- Paleta: papel frío `#f3f6fb`, blanco `#ffffff`, tinta `#172c50`, azul de
  edición `#3059d9`, jade de confirmación `#1b7468` y ámbar `#986010`.
- Tipografía: Aptos/Segoe UI para lectura y Bahnschrift para títulos, con
  alternativas del sistema; no descarga fuentes ni añade dependencias.
- Composición: navegación estable, contexto visible arriba y contenido alineado
  a la izquierda. El inicio une conversación y acceso al estudio, sin estadísticas
  inventadas. Los detalles operativos quedan después de la tarea principal.
- Identidad: símbolo propio de ContentOS y GINO vectorial con volumen, formas
  suaves y estados reales. Sin fotografías de relleno ni animaciones constantes.
- Jerarquía: una acción principal, acciones secundarias claramente diferenciadas,
  títulos legibles, espacio entre secciones y tablas cómodas.
- Accesibilidad: foco visible, enlace para saltar la navegación, menú móvil
  identificable, contraste y reducción de movimiento. Claro y oscuro coherentes.

Revisión del concepto: se descarta una colección de tarjetas idénticas con
gradientes decorativos. La personalidad se concentra en GINO y el espacio de
creación; tablas, formularios y avisos siguen siendo sobrios y útiles.

## Cobertura requerida

| Espacio               | Revisión                                                     |
| --------------------- | ------------------------------------------------------------ |
| Acceso                | Marca, bienvenida, formulario, errores                       |
| Inicio                | GINO, conversación, propuestas, proyectos, salud y actividad |
| Nuevo proyecto        | Pasos, campos, opciones y confirmación                       |
| Resumen de proyecto   | Contexto, puesta en marcha, métricas y actividad             |
| GINO de proyecto      | Conversación, sugerencias y estados                          |
| Investigación         | Fuentes, hallazgos, consultas y resultados                   |
| Analizar enlaces      | Formulario, capturas y resultados                            |
| Agentes               | Programaciones, integraciones y acciones                     |
| Contenido             | Ideas, guiones y detalles de ambos                           |
| Crear vídeos          | Encargo, opciones, seguimiento y reproducción                |
| Biblioteca            | Subida, creación, medios y archivos                          |
| Calendario            | Agenda, recomendaciones y programación                       |
| Publicaciones         | Estados, historial y medios                                  |
| Comentarios           | Clasificación, propuesta, edición y aprobación               |
| Conexiones            | Cuentas, permisos, Drive y avisos                            |
| Analítica             | Métricas, tablas y falta de conexión                         |
| Aprendizaje           | Hallazgos, explicaciones y cambios                           |
| Ajustes de proyecto   | Identidad, voz, autonomía y presupuesto                      |
| Actividad global      | Cronología y filtros                                         |
| Aprobaciones          | Pendientes, controles y estado vacío                         |
| Configuración global  | Salud, proveedores, Telegram y parada                        |
| Estados transversales | Carga, error, ruta inexistente y móvil                       |

## Verificación

Cada ruta debe revisarse en navegador local, sin enviar contenido a redes ni
ejecutar agentes externos. Las vistas con datos necesitan además comprobar
filas, medios, formularios y estados vacíos. Una ruta sin datos reales no prueba
el flujo de negocio. Registrar al terminar qué se vio y qué queda pendiente.

Antes de desplegar: pruebas web, `npm run verify:rapido` y compilación web.
No empujar cambios anteriores ajenos al rediseño sin revisar sus diferencias.

## Resultado de la revisión local — 12/10/2026

- Identidad y componentes compartidos aplicados a todas las secciones del mapa.
  Se conserva la separación de proyectos, permisos, formularios y aprobaciones.
- Navegador: 26 rutas locales y 49 comprobaciones registradas, entre escritorio
  y móvil. Las últimas mediciones de cada ruta y tamaño no tienen desbordamiento
  horizontal ni imágenes rotas. Se revisaron además claro/oscuro, navegación con
  teclado, movimiento reducido y las cuatro etapas de Nuevo proyecto sin crearlo.
- Con datos locales: guiones, texto social, actividad, fuentes de investigación,
  calendario y un MP4 existente. El reproductor cargó sus datos y no informó
  errores; esto no certifica un render nuevo ni la publicación en redes.
- El detalle de idea se revisó con el componente real y datos simulados, aislados
  de la base de datos: no había ideas locales disponibles. Sus acciones no se
  ejecutaron. Carga y página inexistente se observaron; no se provocó un fallo
  real del servidor para activar la pantalla de error.
- Pruebas web: 280 aprobadas. `verify:rapido -- --concurrency=2`: formato,
  paridad, lint y tipos aprobados (18 tareas). `git diff --check`: sin errores.
- Compilación de producción aprobada, incluido TypeScript y el presupuesto de
  funciones: 33 funciones, la mayor de 3,4 MB frente al tope de 12 MB.
- El servidor compilado se inició y remitió a Acceso. Sin `CONTENTOS_KEK` local
  no admite la firma de desarrollo, como exige la protección de sesiones. No se
  cambió esa protección ni se añadieron claves: la revisión autenticada y la
  vista entregada utilizan el servidor de desarrollo con la sesión local habitual.
- Las capturas y el registro están en `.local/redisenyo-2026-10-11/`, excluido
  de Git. `revision.json` guarda las últimas mediciones por ruta y tamaño.
- Sin instalaciones, nuevas dependencias, migraciones ni activación de gasto,
  autonomía o publicaciones en redes. El rediseño sí se publicó, como consta abajo.

### Publicación autorizada — 12/10/2026

Alberto autorizó publicar el rediseño. Se revisaron los cambios anteriores de
Crear vídeos y del motor, necesarios para el nuevo acceso del inicio. Sus 623
pruebas de agentes y 70 del motor pasaron; se incluirán en una confirmación
separada del rediseño. Se comprobó la compatibilidad de las columnas en Supabase,
sin aplicar migraciones. El icono estático queda disponible sin iniciar sesión;
una prueba confirma que esa excepción no abre las pantallas del proyecto.

Resultado: estudio confirmado en `314e517` y rediseño en `06c1b77`. La verificación
completa de GitHub terminó correctamente:
[CI 38276041542](https://github.com/contentos-proyect/contentos/actions/runs/38276041542).
Se inició el despliegue desde esa referencia exacta mediante la API existente de
Vercel, porque el envío a Git no había creado un despliegue automático.

El alias `contentos-web.vercel.app` sirve el rediseño verificado de `06c1b77`.
El primer despliegue fue `dpl_CKSXkz8SMYdvtgiTqim2i8YNCtoS`, READY; los commits
posteriores sólo de documentación pueden reemplazarlo con el mismo código.
El identificador vigente se obtiene del alias de Vercel. Se comprobó el acceso rediseñado en el navegador
de producción y se guardó `publicado-acceso.jpg` en la carpeta local de capturas.
El icono devuelve HTTP 200 y una cookie inventada recibe 307 hacia `/login`.
No había sesión de propietario en ese navegador: no se afirma una revisión
autenticada de todas las pantallas en producción.

Limpieza comprobada: sólo producción y el respaldo READY anterior
`dpl_6fdEXarjTnLYbDRGeL1X7ZTykbgp` (`11c52b8`). Se retiró el despliegue más antiguo,
sin borrar bases de datos, archivos ni contenido del propietario.

La sonda anterior al despliegue ya informaba `healthy: false`. Tras publicar,
el reloj está sano; producción, integraciones y backup siguen con pendientes.
No se atribuyen al rediseño ni se presentan como solucionados por esta entrega.

La revisión visual no sustituye las pruebas pendientes de cuentas externas,
publicación, backup de producción o autonomía. Una interfaz terminada no permite
puntuar esos circuitos como operativos.
