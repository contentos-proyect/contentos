# ADR-0029 · Dos capas de visión, a propósito

**Estado:** Aceptada · 2026-09-14 · Precisa [ADR-0010](0010-router-de-modelos.md)

## Contexto

Hay dos sitios en el repositorio que mandan una imagen a un modelo:

- **`packages/media`** declara la capa multimedia del motor: transcripción,
  multimodal, OCR y generación de imagen, cada capacidad como una lista de
  proveedores ordenada por calidad
  ([`factory.ts`](../../packages/media/src/factory.ts)). Quién entra lo decide
  después el filtro de coste y disponibilidad. Un proveedor es una clase con
  `name` e `isAvailable()`, y el modelo va fijo en la configuración.
- **`apps/web/lib/vision.ts`** (613 líneas) lee **capturas de pantalla** que
  Alberto sube a mano, que es la única forma de ver las cifras de Instagram: ese
  muro, visto desde un centro de datos, es una pantalla de inicio de sesión.

Leídos de lejos parecen lo mismo —imagen entra, texto sale— y el segundo parece
código duplicado que alguien no unificó. No lo es, y conviene dejarlo escrito
antes de que una sesión futura lo "arregle".

## Decisión

**Se quedan las dos capas, con la frontera explícita.** `packages/media` es la
capa de capacidades del motor; `vision.ts` es el lector de capturas de la web y
**no pasa por el router**.

La razón es que el lector necesita cuatro cosas que los puertos de `media` no
tienen, y ninguna es un capricho: las cuatro salieron de producción.

| Lo que necesita el lector                                                  | Por qué                                                                                                                                                       |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Descubrir el modelo en cada proveedor**, con reserva y caché de una hora | Los modelos gratuitos se retiran sin avisar. Un nombre fijo —que es lo que guarda un proveedor de `media`— acaba en un 404 un día cualquiera.                 |
| **Distinguir «ahora no» de «nunca»**                                       | Un 503 o un 429 por minuto no descalifican a nadie: el proveedor se aparta unos segundos y se reintenta **antes** de bajar al respaldo.                       |
| **Cupos por modelo y por día, y un enfriamiento propio**                   | Groq cuenta contra su cupo el máximo de tokens **pedido**, no el gastado. El tope de salida es parte de la elección del modelo, no de la petición.            |
| **Releer cuando la respuesta no se sostiene**                              | Los modelos pequeños se inventan cifras. La lectura se marca con confianza `alta` o `baja`, y hay comprobación cruzada por cuenta mayoritaria entre capturas. |

El coste de no tenerlas está medido: tratar los fallos pasajeros como
definitivos mandó en producción **cuatro de cada cinco capturas** al respaldo de
Cloudflare, que se inventó cuentas y presentó un número de teléfono como el
alcance de la publicación. Esa es la regresión que protege esta separación.

Hay además una diferencia de contrato que no se ve en el tipo: el lector **solo
transcribe**. Cada captura se convierte en texto plano y el análisis lo hace
después el router de texto. Pedirle a un modelo de visión gratuito el análisis y
el JSON en la misma llamada fallaba de dos maneras: los que razonan se gastaban
la respuesta pensando y devolvían vacío, y los pequeños no cerraban el JSON.

## Lo que esto NO significa

**No significa que haya dos inventarios de proveedores.** Los dos sitios
aparecen en la misma pantalla de sistema y se cuentan **por credencial**, no por
nombre: el catálogo de `@contentos/core` mapea cada alias a su proveedor real,
`apps/web/lib/agrupar.ts` funde las bolsas de cuota que comparten cuenta, y
`catalogo.test.ts` comprueba las dos direcciones —que todo nombre registrado
tenga ficha, y que toda ficha implementada se registre—. Sin eso, una sola clave
de Gemini se contaba hasta cuatro veces.

**No significa que el lector sea libre de gastar.** Sigue detrás del mismo
pestillo: sin `ALLOW_PAID_MODELS=true` los proveedores de pago no entran
([ADR-0014](0014-prioridad-coste-cero.md)).

## Alternativa descartada

**Unificar en el router y añadirle lo que le falta.** Es la opción limpia sobre
el papel, y puede llegar a ser la correcta. Hoy no, por dos razones: significa
meter descubrimiento de modelos, enfriamientos y cupos por modelo en un router
que hoy no los tiene —o sea, tocar el camino por el que pasa **todo** el texto
del sistema para arreglar un caso que no es de texto—, y significa hacerlo
mientras la fase declarada es de estabilización. Una refactorización de verdad,
no una edición rápida.

**Cuándo reconsiderarlo:** cuando una segunda capacidad de `packages/media`
necesite descubrimiento de modelos o reintento con enfriamiento. Con dos casos
ya no es un lector especial, es una carencia del router, y entonces el sitio
correcto para arreglarlo es el router.

## Consecuencias

**Buenas.** El lector puede endurecerse con casos de producción sin arrastrar a
todo el sistema en cada cambio. El motor conserva puertos pequeños y fáciles de
doblar en pruebas.

**Malas.** Un cambio en el enrutado de visión hay que hacerlo **en los dos
sitios**, y nada lo obliga. Se asume a cambio de no tocar el router en fase de
estabilización; queda anotado en los errores conocidos de
[RETOMAR.md](../../RETOMAR.md) para que ninguna sesión lo descubra por su cuenta
a mitad de un cambio.
