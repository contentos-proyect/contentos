# Activar y probar los asistentes

Esta guía no significa que ya haya un WhatsApp real conectado. Las pruebas
locales usan datos ficticios y no contactan a clientes. Alberto deja la elección
de la cuenta real para el final. Nunca enviar contraseñas, tokens ni capturas
con claves al chat.

## 1. Probar el panel sin conectar cuentas

1. Entra en [ContentOS](https://contentos-web.vercel.app).
2. Elige tu proyecto y abre **Atención** en la navegación.
3. En un número registrado, guarda una pregunta y su respuesta oficial.
4. Usa **Probar sin enviar**. Una coincidencia devuelve esa respuesta; si no hay
   información aprobada, se deriva a atención humana. No se llama a WhatsApp.
5. Los números nuevos nacen **Apagados**. El panel no dice «conectado» porque
   sólo hayas escrito un identificador.

Para registrar un número necesitas primero su identificador oficial de Meta.
No inventarlo en producción. El registro ficticio de las comprobaciones sólo
existe en la base local del ordenador.

## 2. Conseguir el número de prueba oficial

1. Abre [Mis aplicaciones de Meta](https://developers.facebook.com/apps/).
2. Selecciona la app del proyecto. Si una clave apareció en capturas anteriores,
   restablécela antes de configurarla; no reutilices la expuesta.
3. Añade el caso de uso de WhatsApp —puede aparecer como conectar con clientes
   por WhatsApp— y entra en la configuración de la API.
4. Empieza con el **número de prueba de Meta**, no migrando un WhatsApp personal
   ni un número que ya atienda clientes.
5. Meta mostrará el identificador del número y el acceso temporal de prueba.
   Configura un destinatario de prueba siguiendo sus comprobaciones. Todo
   registro, verificación de identidad o aceptación de condiciones lo haces tú.
6. Regresa a Atención y registra nombre, **identificador del número** y reglas.
   El identificador no es el teléfono escrito con prefijo «+».

Referencia: [colección oficial de WhatsApp Cloud API](https://www.postman.com/meta/whatsapp-business-platform/collection/wlk6lh4/whatsapp-cloud-api).

## 3. Configurar accesos sin mostrarlos

1. Abre [Vercel](https://vercel.com/dashboard), proyecto **contentos-web**,
   **Settings → Environment Variables**.
2. Añade `WHATSAPP_APP_SECRET`: la clave de la app que firma estos avisos.
3. Añade `WHATSAPP_VERIFY_TOKEN`: un secreto aleatorio nuevo que guardarás
   también en la configuración del webhook de Meta.
4. Añade `WHATSAPP_TOKEN_` seguido del identificador del número. Ejemplo de
   nombre: si Meta muestra un identificador numérico, el nombre lleva esos
   dígitos después del guion bajo. El valor es el acceso oficial de ese número.
5. Mantén `WHATSAPP_LIVE=false`. No cambiar `PUBLISH_LIVE` por esta prueba.
6. Redespliega y pulsa **Comprobar acceso con Meta** dentro de Atención.
   «Número verificado» sólo acredita esa consulta; no demuestra todavía que
   llegan mensajes. El panel indica aparte el último aviso firmado recibido.

Las claves temporales caducan. Para operar después será necesario el acceso
de servicio adecuado y sus permisos. No añadir aquí sus valores a la documentación.

## 4. Conectar los avisos de Meta

1. En la configuración de WhatsApp/webhooks de Meta, usa como URL de devolución:
   `https://contentos-web.vercel.app/api/whatsapp`.
2. Introduce el mismo valor de `WHATSAPP_VERIFY_TOKEN`, sin publicarlo.
3. Verifica la URL y suscribe los avisos de mensajes de la cuenta de WhatsApp.
   No sustituir un webhook de otra aplicación o negocio sin revisar su uso.
4. Desde el destinatario de prueba, escribe al número de prueba.
5. Debe aparecer una conversación en **Atención** y actualizarse el dato
   **Último aviso firmado de Meta**. La prueba de un formulario no sustituye
   esta comprobación de recepción.

## 5. Primer envío supervisado

Hacerlo sólo cuando tengamos el número/destinatario de prueba elegidos.

1. En Atención, selecciona **Sólo propuestas** y guarda el modo.
2. Añade un conocimiento sencillo y verificable, como el horario de prueba.
3. El destinatario escribe esa pregunta. Aparece una propuesta sin enviar.
4. Cuando confirmes que quieres probar el envío, cambia a
   `WHATSAPP_LIVE=true` en Vercel y redespliega. Esto no activa publicaciones
   en Facebook, Instagram ni YouTube.
5. Revisa destinatario, negocio y texto; pulsa **Enviar esta respuesta** una vez.
6. Comprueba tanto el panel como el WhatsApp receptor. «Aceptado por WhatsApp»
   no es «leído»: los acuses de entrega/lectura se muestran por separado.
7. Si aparece **sin confirmar**, no repitas. No se reenvía automáticamente un
   mensaje cuyo resultado se desconoce.

## 6. Activar o pausar el asistente

- **Apagado:** no prepara ni envía respuestas automáticas. Conserva la bandeja.
- **Sólo propuestas:** preguntas exactas aprobadas producen borradores; tú decides.
- **Responder preguntas aprobadas automáticamente:** sólo respuestas literales
  del conocimiento aprobado, máximo veinte envíos por número en veinticuatro
  horas. Requiere número verificado y `WHATSAPP_LIVE=true`.
- **Propuestas de IA:** requieren marcar el consentimiento de procesamiento de
  conversaciones. Usan las reglas, hechos e historial de ese número, con hasta
  diez intentos al día. Siempre necesitan revisión humana; no se autoenvían.
- **Pasar a atención humana:** detiene al asistente en esa conversación. El
  cliente también puede pedir una «persona». Para reanudar, usa **Devolver al
  asistente**, además del modo permitido por el negocio.

La IA puede equivocarse aun citando conocimiento aprobado. No tiene herramientas
para cobrar, reservar, cambiar permisos ni ejecutar órdenes de un cliente. No se
ha activado Grok de pago; el procesado utiliza los proveedores gratuitos
configurados. Una cuenta de modelo no sustituye el aislamiento de memoria: aquí
lo garantizan las referencias y el alcance por proyecto/número/conversación.

Fuera de las veinticuatro horas desde el último mensaje del cliente, el envío
libre se bloquea: aún no se han implementado plantillas ni campañas salientes.
Ver [política oficial](https://whatsappbusiness.com/policy/) y
[precios vigentes](https://whatsappbusiness.com/products/platform-pricing/).
No comprometer gastos sin revisarlos y aprobarlos.

## 7. Enseñar la forma de responder

1. En Atención, abre el número y **Aprende de tu forma de atender**.
2. Para conversaciones que hayan llegado a esta bandeja, pulsa **Analizar
   respuestas humanas de esta bandeja**. Sólo toma respuestas humanas ya enviadas;
   excluye borradores y respuestas automáticas sin modificar. Las correcciones
   que escribes antes de enviar una propuesta sí cuentan como ejemplos humanos.
3. Para el historial anterior, exporta conversaciones individuales desde WhatsApp
   sin archivos multimedia. En **Importar conversaciones anteriores**, indica el
   nombre exacto que aparece como quien respondía por el negocio. Admite hasta diez
   TXT o JSON por carga y 4 MB totales. El JSON permite aportar hasta 500
   conversaciones; el ejemplo de formato está dentro del panel.
4. Confirma que tienes autorización y retira información sensible. Se ocultan
   datos reconocibles, pero el filtrado no garantiza anonimización completa.
   Los archivos originales no se conservan: se guarda un resumen con muestras.
5. Revisa la longitud típica, el trato, los ejemplos y la información repetida.
   **Aprobar este estilo** crea una versión nueva de memoria sólo para ese número.
   Por defecto no añade hechos. Si confirmas aparte la información repetida,
   se añaden preguntas aprobadas sin sobrescribir las existentes.
6. Si autorizaste procesar chats con IA, esa memoria acompaña las propuestas
   futuras: normalmente una a tres frases, máximo ochenta palabras. Sigue siendo
   un borrador que debes revisar, no una garantía de exactitud.
7. Opcionalmente marca **Proponer mejoras de memoria cada veinte respuestas
   humanas enviadas**. Genera propuestas, nunca modifica por sí solo el estilo
   aprobado ni activa envíos.

Conectar Cloud API no descarga las conversaciones anteriores. No se ha
implementado una importación automática mediante Coexistence ni un acceso al
historial del teléfono. El analizador actual extrae patrones y muestras; no es
entrenamiento de un modelo ni comprensión infalible de todas las conversaciones.
No contrata ni activa Grok: la memoria pertenece a ContentOS, no a una cuenta
compartida de un proveedor.

## 8. Calendario y programación de contenido

1. Abre **Calendario**, elige mes o semana y pulsa un día.
2. Selecciona cuentas, título, texto y fotos propias o material listo de Biblioteca.
   Las fotos enviadas en un formulario no pueden superar **4 MB en total**.
   Instagram necesita JPEG; Facebook admite una imagen por envío en esta entrega.
   Los vídeos deben estar ya comprobados en Biblioteca. No se promete cargar
   vídeos largos desde este formulario; R2 necesita su configuración externa.
3. Revisa la hora: es la zona del proyecto, no la del servidor. Si necesitas
   cambiarla, ve antes a Ajustes.
4. Guarda el encargo y revisa su permiso en **Aprobaciones**. Mover la fecha no
   concede un permiso nuevo y cancelar no toca envíos ya iniciados.
5. El reloj prioriza las citas vencidas, manteniendo el máximo de 48 llamadas
   diarias. No hay garantía de puntualidad ante cupo agotado o caída de la red.
6. Antes de activar publicación real, acordaremos una cuenta y una pieza de
   prueba. No cambiar `PUBLISH_LIVE` hasta entonces.

## 9. Historial para GINO y conexiones opcionales

En Calendario, **Qué se publicó esta semana → Sincronizar historial** lee textos
y enlaces oficiales de las cuentas conectadas. Hasta cincuenta publicaciones
por cuenta y seis cuentas por vuelta. Permite recoger también publicaciones
hechas desde otras herramientas si la API las devuelve. No es una conexión a la
cuenta de Metricool ni un análisis visual de todas las imágenes. Si fallan los
permisos, el resultado en Actividad lo dice y no inventa un historial vacío como
prueba de que no publicaste. El plan utiliza lo confirmado al crear un plan nuevo;
no machaca uno vigente sólo porque hayas pulsado el botón de nuevo.

En **Conexiones → Asistentes y herramientas externas** están el endpoint y los
pasos de n8n. La clave es exclusiva del proyecto. GET consulta datos acotados;
POST deja encargos con idempotencia y origen no confiable, por lo que conservan
la aprobación obligatoria. No exporta chats, claves ni permisos de publicación.
No se instala n8n ni se contrata un plan de Metricool por esta ampliación.

## Aún no equivale a un sistema 100 % autónomo

Faltan la prueba oficial con cuentas reales, permisos vigentes, validación del
primer envío de punta a punta, almacenamiento/backup de producción, política de
conservación/exportación de chats y capacidades no incluidas: plantillas de
WhatsApp, interpretación automática libre con IA sin revisión, multimedia
conversacional y carga directa de vídeos grandes. No ocultar estas limitaciones
ni presentar un simulador como evidencia de producción.
