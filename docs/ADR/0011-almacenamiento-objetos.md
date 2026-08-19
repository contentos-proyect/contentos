# ADR-0011 · Supabase Storage ahora, R2 con el vídeo

**Estado:** Aceptada · 2026-08-19

## Contexto

El sistema almacena vídeos originales, renders en varios formatos, imágenes, audio y documentos. En vídeo, el volumen crece rápido y —lo que suele sorprender— **el egreso suele costar más que el almacenamiento**.

Además, algunas plataformas sociales descargan el archivo desde una **URL pública** en lugar de aceptar una subida directa, así que hay que poder emitir URLs firmadas y temporales.

## Decisión

Un puerto `Storage` y dos etapas:

| Momento   | Implementación       | Motivo                                      |
| --------- | -------------------- | ------------------------------------------- |
| Fases 1–2 | **Supabase Storage** | Ya está, cero configuración, volumen mínimo |
| Fase 3+   | **Cloudflare R2**    | **Egreso sin coste**                        |

**Disparador explícito para migrar:** cuando el egreso mensual supere ~50 GB, o al empezar la fase 3 — lo que ocurra antes.

## Por qué R2 cuando llegue el vídeo

En los proveedores que cobran salida, el egreso llega a ser el 80% de la factura de almacenamiento. Y aquí el egreso es alto por naturaleza: cada render se descarga para publicarse en varias plataformas, algunas lo descargan más de una vez, y las previsualizaciones en la interfaz también salen.

R2 no cobra egreso y habla S3, así que detrás del puerto es intercambiable.

## Por qué no R2 desde el principio

Porque en las fases 1 y 2 **no hay vídeo**. El volumen es de kilobytes: documentos rastreados y algún JSON. Añadir un proveedor, sus credenciales y su configuración para eso es complejidad sin beneficio.

Migrar detrás de un puerto es cambiar una implementación y copiar objetos con `rclone`. Barato, y con la ventaja de tomar la decisión sabiendo el volumen real en lugar de estimarlo.

## Política de ciclo de vida

| Tipo                            | Retención  | Motivo                                  |
| ------------------------------- | ---------- | --------------------------------------- |
| Originales (subidos o de Drive) | Indefinida | **Irreemplazables**                     |
| Renders finales publicados      | Indefinida | Referencia y reutilización              |
| Renders intermedios             | 30 días    | Se regeneran desde el EDL               |
| Temporales de compilación       | 24 h       | Desechables                             |
| Documentos rastreados           | 90 días    | El conocimiento destilado ya está en BD |

Este cuadro lo hace posible el EDL ([ADR-0006](0006-edl-intermedia.md)): como un render se puede reconstruir desde su timeline, **solo los originales son verdaderamente irreemplazables**. Eso recorta mucho lo que hay que guardar para siempre y lo que hay que respaldar.

## Alternativas descartadas

**Vercel Blob.** Buena integración, y hoy admite almacenamiento privado. Descartado para vídeo por coste de egreso frente a R2.

**S3.** El estándar, con egreso caro y más superficie de configuración (IAM) de la que necesita un sistema personal.

**Sistema de archivos del worker.** No persiste entre ejecuciones; solo válido para temporales dentro de un mismo render.

## Consecuencias

**A favor**

- Cero complejidad extra en las fases iniciales.
- La decisión cara se toma con datos reales de volumen.
- Con el ciclo de vida, el almacenamiento permanente se mantiene pequeño.

**En contra**

- Habrá una migración de objetos. Acotada y planificada.
- Dos implementaciones del puerto que probar. La de Supabase se puede retirar tras migrar.
