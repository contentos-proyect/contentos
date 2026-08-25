# ADR-0022 · Vecindad sin dependencia

**Estado:** Aceptada · 2026-08-24 · Desarrolla y hace permanente [ADR-0001](0001-aislamiento-dinercontrol.md)

## La regla, en una frase

> **ContentOS y DinerControl son sistemas independientes que pueden coexistir en
> el mismo entorno, pero ninguno depende funcional ni operativamente del otro.**

Es un requisito arquitectónico permanente, no una preferencia revisable.

## Contexto

[ADR-0001](0001-aislamiento-dinercontrol.md) decidió que ContentOS viviera en su
propia carpeta y su propio repositorio. Aquello resolvió el aislamiento del
**código**. Lo que faltaba por escribir es lo que pasa con todo lo demás cuando
los dos comparten el mismo ordenador, el mismo terminal y las mismas
herramientas de desarrollo.

La imagen que lo explica mejor: **dos viviendas en el mismo terreno**. Comparten
la parcela; no comparten la entrada, la instalación eléctrica, ni las llaves.

## Qué no se comparte

| Nunca                           | Por qué                                                      |
| ------------------------------- | ------------------------------------------------------------ |
| Código                          | Ni un import cruzado, en ninguna dirección                   |
| Base de datos, tablas, esquemas | Los datos de negocio de uno no entran en el dominio del otro |
| `.env`, claves, tokens, OAuth   | Una credencial compartida convierte dos sistemas en uno      |
| Configuración de herramientas   | `launch.json`, scripts, manifests: cada uno el suyo          |
| Dependencias                    | Cada `package.json` resuelve las suyas                       |
| Despliegue                      | Proyectos distintos, dominios distintos, ciclos distintos    |

Lo único que puede compartirse es **infraestructura a nivel de entorno** —el
mismo ordenador, el mismo proveedor de nube— siempre que la separación lógica
siga siendo total.

## La prueba que decide

Dos preguntas. Si alguna se responde «no», hay una dependencia que hay que
cortar:

1. ¿Puede ContentOS desarrollarse, ejecutarse, probarse y desplegarse con
   DinerControl **apagado, detenido o directamente ausente** del disco?
2. ¿Puede DinerControl hacer lo mismo sin ContentOS?

Hoy las dos son «sí», y la segunda de forma trivial: DinerControl no sabe que
ContentOS existe.

## Inspeccionar no es depender

Una herramienta de desarrollo puede necesitar mirar el entorno para orientarse.
Eso no autoriza a modificar nada ni convierte lo mirado en una dependencia.

Este ADR nace precisamente de un caso así. Construyendo la interfaz hizo falta
arrancar el servidor de desarrollo, y la herramienta de previsualización leía la
configuración de **DinerControl** en vez de la de ContentOS. Tenía dos salidas:

- Añadir una entrada de ContentOS al `launch.json` de DinerControl. Habría
  funcionado en treinta segundos y habría metido configuración de un sistema
  dentro del otro para siempre.
- Mover la sesión de trabajo a la carpeta de ContentOS y usar **su** fichero.

Se hizo lo segundo. La comodidad de un atajo no compensa cruzar una frontera que
después nadie recuerda por qué se cruzó — y las fronteras no se rompen de golpe,
se rompen por un atajo que parecía inofensivo.

## Qué hacer cuando haga falta algo que el vecino ya tiene

**Implementarlo aquí.** Si ContentOS necesita algo parecido a lo que
DinerControl resolvió —un patrón de autenticación, un helper de fechas, una
forma de hablar con Supabase— se escribe la versión propia o se usa una
abstracción genuinamente independiente. Copiar una idea está bien; importar el
módulo, no.

Es más código, y merece la pena: el día que uno de los dos cambie, el otro no se
entera. Eso es exactamente lo que se está comprando.

## Consecuencias

**Buenas.** Cada sistema se puede romper, migrar, desplegar o abandonar sin
tocar al otro. Un fallo de credenciales en uno no expone nada del otro. Y
razonar sobre cualquiera de los dos no obliga a tener el otro en la cabeza.

**Malas.** Hay duplicación deliberada: dos configuraciones, dos ficheros de
entorno, dos despliegues, y algún patrón escrito dos veces. Es el precio, y
está pagado a conciencia.

**Cómo se vigila.** No hace falta un mecanismo nuevo: la prueba de las dos
preguntas se puede ejecutar mentalmente en cualquier momento, y la propia
estructura de carpetas hace que un import cruzado sea imposible de escribir por
accidente — habría que subir dos niveles y nombrar al vecino a propósito.
