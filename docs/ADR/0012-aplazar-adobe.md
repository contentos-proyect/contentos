# ADR-0012 · Aplazar Adobe; puerto declarado sin implementar

**Estado:** Aceptada · 2026-08-19

## Contexto

El documento maestro pide un adapter de Adobe/Photoshop, usando únicamente capacidades oficialmente disponibles, y añade con buen criterio: _"no asumir que cualquier función de Photoshop de escritorio puede automatizarse remotamente"_.

Esa intuición era acertada, y creo que se queda corta.

## Decisión

**Aplazar la implementación de Adobe indefinidamente.** Se declara el puerto `ImageEditor`, se implementa con herramientas libres, y el adapter de Adobe queda registrado como limitación conocida.

## Por qué

**1. Es oferta empresarial.** Según mi conocimiento (**a verificar**), las capacidades de Photoshop por API —Firefly Services / Photoshop API— requieren contratación empresarial, no una tarjeta y un formulario como el resto de integraciones de la lista. Para un sistema personal eso probablemente significa "no accesible".

**2. No hace falta.** Lo que el sistema necesita de verdad de un editor de imagen es esto:

| Operación                                | ¿Hace falta Adobe?                 |
| ---------------------------------------- | ---------------------------------- |
| Recortar, redimensionar, cambiar formato | No — `sharp`                       |
| Componer capas, texto sobre imagen       | No — `sharp`                       |
| Miniaturas con plantilla de marca        | No — `sharp` + plantillas propias  |
| Corrección de color                      | No — ffmpeg / `sharp`              |
| Quitar fondo                             | Modelo especializado, no Photoshop |
| Relleno generativo                       | Modelo generativo vía Gateway      |

Ninguna fila justifica una licencia empresarial.

**3. Bloquear el roadmap con una dependencia inaccesible es un error caro.** Si la fase 4 depende de Adobe y Adobe no está disponible, la fase 4 no sale.

## Qué se hace en su lugar

```ts
interface ImageEditor {
  resize(input, opts): Promise<Image>
  crop(input, region): Promise<Image>
  compose(layers): Promise<Image>
  removeBackground(input): Promise<Image>
  adjustColor(input, opts): Promise<Image>
  renderTemplate(template, data): Promise<Image>
}
```

- `SharpImageEditor` — implementación por defecto, gratis, corre en nuestros workers.
- `CanvaImageEditor` — si el autorrelleno de plantillas resulta viable ([INTEGRATIONS.md](../INTEGRATIONS.md) §6).
- `AdobeImageEditor` — **declarado, sin implementar**, con nota de por qué.

Así se cumple el requisito de arquitectura al pie de la letra: el puerto existe, la limitación queda registrada, hay alternativa y **el workflow no se rompe** — que es literalmente lo que pedía la §13 del documento maestro cuando una capacidad no fuera posible.

## Cuándo reconsiderarlo

- Si Adobe abre acceso individual a Firefly Services a precio razonable.
- Si aparece una necesidad concreta que `sharp` y los modelos generativos no cubran.

En ambos casos: implementar el puerto. Nada más cambia.

## Consecuencias

**A favor**

- Sin dependencia de una contratación empresarial ni de un coste que probablemente no compensa.
- `sharp` es rápido, gratis y corre donde ya tenemos workers.
- El requisito de arquitectura se cumple sin pagar por él.

**En contra**

- Sin efectos avanzados propios de Photoshop. _Aceptado_: no son necesarios para miniaturas y overlays.
- Habrá que construir el sistema de plantillas de miniaturas. Es trabajo, pero acotado y bajo nuestro control.
