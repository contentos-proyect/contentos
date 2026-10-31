# Crear vídeos — estudio de ContentOS

Implementado el 05/10/2026. Se inspira en la experiencia sencilla de los ejemplos
aportados por Alberto, sin copiar sus promesas de publicación ni instalar otros
servicios. Utiliza el motor, la biblioteca y los proveedores existentes.

## Uso paso a paso

1. Entrar en [ContentOS](https://contentos-web.vercel.app), abrir el proyecto y
   seleccionar **Crear vídeos**.
2. Elegir **Un tema por vídeo** (uno por línea) o **Mis guiones** (primera línea:
   gancho; siguientes: cuerpo; separar vídeos con una línea `---`). Máximo cinco
   piezas por lote y 4000 caracteres por pieza.
3. Elegir duración objetivo, formato, estilo del guion de IA y narración.
   Los temas necesitan investigación vigente del propio proyecto y un redactor
   configurado; no se reutiliza un guion antiguo para fingir que se atendió el tema.
4. Elegir material propio, biblioteca más bancos libres o solo texto. La narración
   usa las diez voces españolas de Cloudflare Aura-2. **Escuchar muestra** prepara
   una frase breve con la cuota existente y reutiliza la ejecución durante el día.
   Requiere Cloudflare configurado; no instala ni simula voces locales.
5. Activar música solo si existe una pista en Biblioteca con «música» en el nombre.
   Los subtítulos se aplican a la narración. Los destinos seleccionados preparan
   textos para esas redes: **no publican ni conectan cuentas**.
6. Pulsar **Crear vídeo(s)**. El encargo persiste aunque se cierre la pantalla.
   **Actualizar seguimiento** consulta sus estados sin volver a ejecutarlo.
7. Si falla, corregir la causa indicada y usar **Reintentar los pasos fallidos**.
   Se conservan los pasos correctos; máximo tres recuperaciones manuales por
   trabajo. Si se necesitan otras opciones, preparar un encargo nuevo.
8. Descargar el MP4 cuando indique **Listo para tu revisión** y revisar imagen,
   sonido y texto. El enlace **Revisar guion y textos de redes** lleva a Contenido.
   Publicar conserva el circuito separado de permisos.

La duración se muestra como objetivo, no como garantía: el montaje conserva el
ritmo de lectura y la voz real; no corta ni acelera una narración. La revisión
avisa si el resultado se aleja más de cinco segundos del objetivo.

## Pedirlo a GINO

Dentro del proyecto, escribir por ejemplo:

> crea vídeos: ropa infantil para lluvia; cuidado de prendas delicadas

GINO solicita confirmación y explica los valores predeterminados: 30 segundos
objetivo, vertical, estilo claro, biblioteca propia, sin narración, música ni
publicación. Para cambiar opciones, abrir Crear vídeos. Se reconoce una lista
literal de hasta cinco temas; no se inventa un lote a partir de una petición vaga.
Esta incorporación no habilita órdenes nuevas por conversación libre en Telegram.

## Qué comprueba el motor

`video.studio`: guion → recursos y textos → montaje → render → comprobación.
Render y comprobación son del carril pesado; Vercel los deriva al corredor
existente de GitHub Actions. En local el latido puede ejecutar ambos carriles.

- Entradas validadas tanto en la web como en el worker, sin URLs arbitrarias como
  voces ni secretos pegados en los guiones.
- Guion y recursos del encargo correcto, limitados por el aislamiento del proyecto.
- Lote atómico, token estable, detección de opciones cambiadas y límite de veinte
  encargos activos por proyecto/flujo. Reenviar el mismo formulario no lo duplica.
- Fallo explícito si faltan imágenes, música o voz solicitadas; no sustituye una
  voz seleccionada por otra. No hay un paso de publicación en este flujo.
- Lectura del objeto guardado, sonda del MP4 y decodificación completa con FFmpeg:
  imagen, audio requerido, proporción, duración respecto al montaje y capacidades
  no representadas. No se marca listo solo porque el renderizador diga que acabó.

No garantiza precisión de todas las afirmaciones, calidad editorial, audibilidad,
licencias de originales ni ausencia de cualquier vulnerabilidad. Sigue siendo
obligatoria la revisión humana antes de publicar.

## Verificación y límites externos

Comprobados localmente: 26 pruebas del estudio (incluido MP4 real con
Remotion, persistencia y decodificación), 622 pruebas de agentes, 70 del motor y
259 de la web. Son pruebas locales; no certifican las cuentas externas ni la
operación en producción. Los guiones propios sin voz ni material externo permiten
probar el recorrido sin claves ni gasto. Las migraciones existentes 0030 y 0031
se aplicaron a la base PGlite local desactualizada; no se creó migración nueva.

Pendientes de comprobación con las cuentas reales: voces/muestras de Cloudflare,
clips de bancos libres y render pesado en GitHub. Siguen vigentes la configuración
de R2, backups, Google/Meta y claves descritas en
[OPERACION_AUTONOMA.md](OPERACION_AUTONOMA.md) y
[ACCIONES_DE_ALBERTO.md](ACCIONES_DE_ALBERTO.md). Sin R2, el límite de 8 MB sigue
aplicando a los objetos guardados en Postgres.

Revalidación del 12/10/2026 antes de publicar el rediseño: 623 pruebas de agentes
(27 del estudio, incluido el MP4 real), 70 del motor y 280 de la web aprobadas.
Las columnas de las migraciones 0030/0031 necesarias ya existen en Supabase;
no se requiere una migración nueva para esta entrega.

No se añadieron fal.ai, Piper/Ollama, clonación de voz ni un publicador de TikTok.
No se modificaron los niveles de autonomía, gasto ni `PUBLISH_LIVE`.

ElevenLabs llegó después (31/10/2026) como voz de pago opcional, con Aura de
respaldo. Necesita `ELEVENLABS_API_KEY` y `ALLOW_PAID_VOICE=true` en Vercel; la
clave sola no gasta. Con esos dos puestos va por delante de Aura en los vídeos
del piloto, salvo que se elija otra cosa. En «Crear vídeos» la voz elegida no se
sustituye: si falla, el encargo falla. En el piloto cae a Aura, emite
`video.voz_respaldo` y avisa. La voz del proyecto se elige en Conexiones y se
guarda en `config.video.voz` con el prefijo `eleven:`.

Referencia de las voces disponibles:
[documentación oficial de Aura-2 en español](https://developers.cloudflare.com/workers-ai/models/aura-2-es/).
