# Calendario, GINO semanal y asistentes por negocio

Trabajo autorizado por Alberto el 18/10/2026. Código publicado y despliegue
comprobado; no certifica conexiones ni envíos reales. Las cuentas y la prueba pública se
dejan para el final, por petición expresa. No se habilitan gastos ni envíos.

## Orden de entrega

1. Calendario mes/semana, archivo propio, texto, cuentas y hora del proyecto.
   Permisos por ejecución, idempotencia, reprogramación y comprobación visual.
2. Historial propio comprobable y preparación semanal de GINO. No fingir que
   vemos las publicaciones hechas con Metricool si no se han importado.
3. Atención por WhatsApp oficial: números independientes, conocimiento,
   historial, panel humano, encendido/pausa y propuestas. Automatización inicial
   limitada a respuestas aprobadas; conversación con IA sujeta a revisión y
   consentimiento para procesar mensajes con proveedores externos.
4. Conectores opcionales y autenticados. No depender de n8n ni prometer acceso
   API en el plan gratuito de Metricool.
5. Pruebas, seguridad, compilación, navegador y producción. Después, activación
   externa guiada y una prueba real acordada con Alberto.

## Diseño

Se conserva la identidad aprobada: fondo papel frío #f3f6fb, superficie blanca
#ffffff, tinta azul #172c50, acento cobalto #3059d9 y verde de confirmación
#16846a. Tipografía del producto: Aptos/Segoe UI para lectura y Bahnschrift
para títulos. Alineación izquierda, sin banners decorativos ni tarjetas de
estadísticas ficticias.

Calendario: navegación temporal, parrilla, editor y vista previa. Atención:
conversaciones como área principal y controles por negocio en un lateral que
pasa debajo en móvil. Revisión del diseño: se descarta un tablero de tarjetas
iguales porque oculta la tarea central; se conserva una sola jerarquía de
acciones y estados explícitos de ensayo, propuesta y envío confirmado.

## Cambios implementados, pendientes de cierre

- Calendario y publicación manual sin generar guion. Carga HTTP de fotos hasta
  4 MB totales; vídeos ya comprobados de Biblioteca. Facebook: una imagen por
  envío, sin prometer un carrusel que su adaptador actual no implementa.
- Conversión de fecha/hora en la zona IANA del proyecto, incluidos minutos;
  rechazo de horas inexistentes o ambiguas por cambios de horario.
- Aprobación de A no envía borradores B. Reconciliar intentos antiguos nunca
  autoriza un reenvío ajeno. Comprobación de cancelación antes de tocar la red.
- Reprogramar adelanta también el trabajo diferido, no sólo la etiqueta visible.
- Migración 0032: números, preguntas aprobadas, conversaciones y mensajes con
  aislamiento y referencias compuestas. Números nuevos apagados por defecto.
- Webhook firmado, límite de carga, reentrega idempotente y ventana de 24 h
  basada en el mensaje original. Estados de envío incierto sin repetición ciega.
- Panel Atención: conocimiento, simulador sin envío, borrador editable, intervención
  humana y modo apagado/propuesta/respuesta aprobada automática. Pestillo global
  independiente `WHATSAPP_LIVE`, desactivado sin la cadena exacta `true`.
- Migración 0033: citas aprobadas pueden despertar al minuto, conservando el
  máximo de 48 llamadas/día. Cron ajustado a un minuto al cerrar el despliegue;
  no promete puntualidad si se agota el cupo o cae una plataforma.
- Migraciones 0034–0036: consentimiento de IA, historial real de canales y
  acuses de entrega/lectura separados de la aceptación del envío.
- Migración 0037: análisis local de exportaciones y respuestas humanas, hasta
  500 conversaciones, muestras filtradas, propuestas de estilo y memoria por
  revisiones. Requiere aprobación; los hechos históricos se confirman aparte.
- Migración 0038: el reloj no despierta sólo por FAQ pendientes si el proceso
  confirma que el envío global está apagado. No conserva claves en ese indicador.
- Conector autenticado por proyecto para n8n: consulta acotada y encargos con
  idempotencia, origen no confiable y aprobación obligatoria. No exporta chats.
- Nuevos planes consultan historial textual oficial de las cuentas; no se
  atribuye visión de imágenes a esa lectura ni se sustituyen planes vigentes.

La guía externa está en [ACTIVAR_ASISTENTES.md](ACTIVAR_ASISTENTES.md).

## Preparación de producción

Migraciones 0032–0038 aplicadas el 18/10 antes de subir el código, en una sola
transacción con sus sumas de comprobación. Verificado el esquema 0038 y las
siete tablas nuevas con RLS activado y forzado; `anon` y `authenticated` no
pueden leerlas. No se crearon cuentas ficticias ni se copiaron chats locales a
producción. Compilación final aprobada: 36 funciones, máximo 3,4 MB.

## Despliegue verificado

- Código `038041a5fe8fc84b98939068096fbe1b05fffc61`; Vercel
  `dpl_6XMEpUXyopQprrKvgFae64RAQhoE`, READY. El alias
  `contentos-web.vercel.app` apunta a ese despliegue.
- `/login`: 200; Atención con cookie de sesión inventada: 307 a `/login`;
  webhook WhatsApp sin configurar: GET/POST 404; conector sin autorización:
  GET/POST 401. No se ha cambiado `PUBLISH_LIVE` ni un nivel de autonomía.
- Cron existente `contentos-reloj`, job 1: consulta SQL cada minuto. Misma
  barrera de 48 invocaciones/día; no se crea un segundo reloj.
- [CI del código](https://github.com/contentos-proyect/contentos/actions/runs/39167780660).
  Verificación completa terminada en verde.
  [Simulacro PostgreSQL del código](https://github.com/contentos-proyect/contentos/actions/runs/39167780610):
  restauración real de fixture aprobada. No certifica una copia de los datos de
  producción, que sigue pendiente de accesos/configuración externos.
- Verificados sólo nombres de variables en Vercel: sin WhatsApp, R2 ni conector.
  Cero números registrados en producción. La memoria ficticia de tres
  conversaciones sólo existe en local.

## Evidencia del trabajo y cierre

- Publicación existente: 40 pruebas pasaron tras el primer ajuste.
- Publicación manual: 8 pruebas nuevas pasaron, incluida aprobación aislada.
- Horarios: 10 pruebas pasaron (Lima, Caracas, Tokio, Nepal y cambios DST).
- Atención: 11 pruebas iniciales pasaron con API sustituida por dobles. No son
  una conversación real de WhatsApp. Tras cada ampliación se repiten.
- Despliegue verificado tras estas pruebas. Sigue pendiente el envío real con
  la cuenta que elija Alberto; no se presentó un simulador como esa prueba.
- Primera repetición web tras integrar aprendizaje: 27 suites, 330 pruebas en
  verde. `verify:rapido` repetido después de los últimos ajustes, también en verde.
- Batería completa de agentes: 38 suites, 633 pruebas en verde; incluye el MP4
  real verificado con FFmpeg. Ejecución secuencial para no saturar el equipo.
  La configuración compartida limita a dos trabajadores en comprobaciones
  normales: evita falsos fallos de arranque de PGlite sin ampliar los plazos.
- Repetición web con el límite de concurrencia definitivo: 331 pruebas en verde,
  incluida separación de memoria entre dos números del mismo proyecto. Se añade
  después una regresión para conservar las correcciones humanas como ejemplos.
- Base de datos: 32 pruebas; motor: 70 pruebas; todas en verde. Compilación
  inicial aprobada: 36 funciones, máximo 3,4 MB frente al tope de 12 MB.
- Cierre definitivo web: 333 pruebas, incluidos tildes en el trato y correcciones
  humanas. Total comprobado en los cuatro paquetes: 1.068 pruebas. Último
  `verify:rapido`: 18 tareas satisfactorias. Ningún proveedor real intervino en
  los dobles de envío ni se habilitó WhatsApp real.
- Navegador local: JSON con tres conversaciones ficticias → propuesta → memoria
  de estilo versión 1, sin aprobar hechos ni cambiar los modos/envíos. Atención
  y Calendario sin desbordamiento horizontal a 390 px. Vista semanal y texto de
  previsualización comprobados. Capturas sólo locales en
  `.local/funciones-2026-10-18/`, excluidas de Git.
- Producción antes de migrar: esquema 0031; después: 0038. Reloj sano, pero salud
  de producción/integraciones/backup negativa, tres trabajos muertos. No es una
  certificación general ni está corregido por completar esta interfaz.

## Fuentes revisadas

- [Política oficial de WhatsApp](https://whatsappbusiness.com/policy/): ventana
  de atención, automatización y acceso a personas.
- [Mensajes de WhatsApp, colección oficial de Meta](https://www.postman.com/meta/whatsapp-business-platform/folder/13382743-ba8d099d-007e-4b52-b9f2-3cf3c60e4fbc).
- [Validación del webhook, SDK oficial](https://whatsapp.github.io/WhatsApp-Nodejs-SDK/api-reference/webhooks/start/).
- [Acceso API de Metricool](https://help.metricool.com/basic-guide-for-api-integration-r97af):
  depende del plan; no equivale a la programación desde su interfaz gratuita.
- [Límites de funciones Vercel](https://vercel.com/docs/functions/limitations):
  la carga HTTP tiene su propio límite, separado del tamaño permitido en R2.

## Bloqueos externos que no deben maquillarse

Cuenta real, permisos Meta, número de prueba, claves del número y del webhook,
R2/backups, YouTube y decisiones de publicación. Pasos y enlaces en
[ACTIVAR_ASISTENTES.md](ACTIVAR_ASISTENTES.md) y
[OPERACION_AUTONOMA.md](OPERACION_AUTONOMA.md). No imprimir secretos ni copiar
los que aparecieron en capturas anteriores.
