# Lo pendiente: guía para Alberto — 02/10/2026

No pegues claves ni contraseñas en el chat ni envíes capturas donde se vean.
Los pasos con credenciales, consentimiento, gasto o publicación los decides tú.
Yo compruebo los resultados después. No hace falta instalar otro sistema.

## 1. Probar GINO en Telegram

1. Abre [tu bot de ContentOS](https://t.me/contentos_alberto_bot), desde la cuenta
   que ya vinculaste. No lo añadas a grupos.
2. Escribe `/estado`. Debe explicar lo pendiente, no decir que todo está bien
   si faltan conexiones o backup.
3. Escribe `Explícame qué es una copia de seguridad en palabras sencillas`.
   La respuesta debe ser informativa; si los modelos están sin cuota, lo dirá.
4. Haz una pregunta de continuación. El historial de tu usuario es compartido
   con [GINO en la web](https://contentos-web.vercel.app/).

Las órdenes generales se ejecutan en la web. Aprobar/rechazar y editar una
respuesta a un comentario siguen funcionando con sus mensajes y botones.
Esta prueba humana aún es necesaria: no he simulado mensajes firmados del bot
ni usado tus contraseñas para entrar en tu cuenta.

## 2. Activar clips y fotos: Pexels o Pixabay

**Novedad verificada:** [Pexels anuncia una pausa de emisión de claves nuevas](https://help.pexels.com/hc/en-us/articles/900004904026-How-do-I-get-an-API-key).
Si ya tienes una, úsala; si no puedes conseguirla, el proyecto ya admite Pixabay.

1. Para Pexels, entra en [su panel API](https://www.pexels.com/api/) y localiza
   tu clave existente. No confundas una contraseña de cuenta con una clave API.
2. Alternativa: inicia sesión en [Pixabay API](https://pixabay.com/api/docs/).
   La documentación muestra tu clave al identificarte. Revisa sus condiciones.
3. Abre [Vercel](https://vercel.com/dashboard), equipo ContentOS, proyecto que
   sirve `contentos-web.vercel.app` → **Settings → Environment Variables**.
4. Añade **una** variable: `PEXELS_API_KEY` o `PIXABAY_API_KEY`, con su valor
   correspondiente. Selecciona **Production** y guarda. No uses `NEXT_PUBLIC_`.
5. Ve a **Deployments**, el último despliegue de producción → **… → Redeploy**.
   Si aparece **Use project's Ignore Build Step**, desmárcalo: queremos que
   aplique la variable aunque no haya cambiado código.
6. Cuando diga **Ready**, avísame: comprobaré descarga real, `assets`,
   `stock_seen`, selección para el guion y render. Añadir la variable no prueba
   que la clave sea válida ni que ya se haya producido un vídeo.

[Guía oficial de variables y redespliegue](https://vercel.com/docs/project-configuration/project-settings).

## 3. Reconectar YouTube y evitar el vencimiento de prueba

1. Abre [Conexiones de Ropa infantil](https://contentos-web.vercel.app/projects/ropa-infantil/conexiones).
2. Elige la conexión de YouTube/Google y repite la autorización con la cuenta
   del canal correcto. Acepta los permisos solicitados, incluidos los de
   comentarios. No me envíes tu contraseña ni un código de acceso.
3. Comprueba que aparece el canal correcto; después revisaré lectura de
   comentarios y actualización del token. Un botón «conectado» no prueba ambos.
4. Para autonomía duradera, abre [Google Auth Platform — Audience](https://console.cloud.google.com/auth/audience?project=contentos-508803),
   comprueba el proyecto `contentos-508803` y revisa **Publishing status**.
5. Si sigue en **Testing**, revisamos juntos el paso a **In production** y los
   requisitos que Google muestre. No garantiza aprobación automática de permisos
   sensibles. Después, vuelve a autorizar YouTube para obtener consentimiento nuevo.

Los consentimientos de prueba con estos permisos caducan a los siete días.
[Explicación oficial de Google](https://support.google.com/cloud/answer/15549945?hl=en).
Esto no enciende la publicación real de ContentOS.

## 4. Subir entre tres y cinco pistas musicales

1. Abre [Biblioteca de audio de YouTube](https://www.youtube.com/audiolibrary).
2. Selecciona pistas adecuadas para la marca; para simplificar, filtra las que
   no requieran atribución. Revisa la licencia de cada pista y su uso previsto.
   Si usarás otras redes, verifica que permita ese uso; no doy por válidas todas.
3. Descarga tres a cinco MP3 desde el botón oficial. Conserva licencia/origen.
4. Renombra los archivos incluyendo «música», por ejemplo `música-suave.mp3`.
5. Súbelos a [Biblioteca de Ropa infantil](https://contentos-web.vercel.app/projects/ropa-infantil/biblioteca).
6. Avísame: probaré elección de pista, nivel de mezcla, voz, subtítulos y vídeo.
   «Limpiar voz» no es un botón para procesar estas canciones.

[Ayuda oficial de la biblioteca](https://support.google.com/youtube/answer/3376882?hl=es).

## 5. Sustituir secretos expuestos — hacerlo acompañado

No basta con borrar el mensaje donde aparecieron. Cambiamos **uno cada vez**,
actualizamos todos sus consumidores y comprobamos antes de pasar al siguiente.

1. **Base de datos:** [Supabase ContentOS](https://supabase.com/dashboard/project/nmmwkxlgfotnrkvvkiqa)
   → configuración de la base → cambio de contraseña. Actualizar las conexiones
   que la usan en Vercel/GitHub, incluidas `DATABASE_URL` y, al configurarlo,
   `CONTENTOS_BACKUP_DATABASE_URL`. No tocar DinerControl. Coordinar este cambio
   conmigo: puede cortar el servicio hasta actualizar las conexiones.
2. **GitHub:** [gestión de tokens](https://github.com/settings/personal-access-tokens).
   Generar sustituto en la cuenta que administra `contentos-proyect/contentos`,
   restringido a ese repositorio y a los permisos necesarios. Actualizar
   `GITHUB_DISPATCH_TOKEN` y la autenticación local de Git; verificar push y
   disparo pesado antes de revocar el token antiguo. No ponerlo en archivos.
3. **Telegram:** [BotFather oficial](https://t.me/BotFather) → `/revoke` para
   el bot correcto. Sustituir `TELEGRAM_BOT_TOKEN` en Vercel y redesplegar.
   En [Ajustes de ContentOS](https://contentos-web.vercel.app/ajustes), usar
   la conexión de Telegram otra vez para registrar el webhook con el nuevo
   secreto; abrir su enlace y probar `/estado`. El token revocado ya no sirve.
4. Si hubo exposición de otra clave, sustituirla desde su proveedor y actualizar
   sus variables equivalentes. **No regenerar `CONTENTOS_KEK` a ciegas**: los
   accesos cifrados existentes dependen de esa clave.

## 6. R2: almacenamiento de vídeos grandes

1. Lee [precios y límites de Cloudflare R2](https://developers.cloudflare.com/r2/pricing/)
   antes de activar facturación. Hay cuotas gratuitas, pero no prometo gasto cero.
2. En [Cloudflare](https://dash.cloudflare.com/) → **Storage & databases → R2**,
   crea un bucket para ContentOS. Mantén desactivado el acceso público y no añadas
   reglas de borrado automático. Para la configuración actual, usa bucket sin
   jurisdicción especial EU/US/FedRAMP; requieren otro endpoint.
3. **Manage API Tokens → Create API Token**: permiso **Object Read & Write**,
   solo ese bucket, no permisos de administrador para toda la cuenta.
4. Guarda de forma privada Account ID, Access Key ID, Secret Access Key y nombre
   del bucket. [Instrucciones oficiales](https://developers.cloudflare.com/r2/get-started/s3/).
5. Añade estos cuatro nombres en Vercel (Production) y en
   [GitHub → Secrets de Actions](https://github.com/contentos-proyect/contentos/settings/secrets/actions):

   - `CONTENTOS_R2_ACCOUNT_ID`
   - `CONTENTOS_R2_ACCESS_KEY_ID`
   - `CONTENTOS_R2_SECRET_ACCESS_KEY`
   - `CONTENTOS_R2_BUCKET`

6. Redespliega Vercel. Avísame antes de trasladar archivos antiguos: comprobaré
   subida, lectura, lectura parcial y aislamiento; después migración por lotes
   con verificación de huellas. No borrar los objetos originales antes.

## 7. Backup diario de producción

1. En [Supabase ContentOS](https://supabase.com/dashboard/project/nmmwkxlgfotnrkvvkiqa)
   abre **Connect → Session pooler**, puerto **5432**. Copia la conexión completa
   y sustituye el marcador de contraseña por la vigente, de forma privada.
   No usar el pooler de transacciones 6543. [Guía oficial](https://supabase.com/docs/guides/database/connecting-to-postgres).
2. En [Secrets de Actions](https://github.com/contentos-proyect/contentos/settings/secrets/actions)
   guarda esa conexión como `CONTENTOS_BACKUP_DATABASE_URL`.
3. Necesitamos una clave independiente de 32 bytes aleatorios, representados
   como 64 caracteres hexadecimales, para `CONTENTOS_BACKUP_KEY`. La generamos
   contigo sin mostrarla en el chat. Guarda copia en tu gestor de contraseñas,
   **fuera de GitHub**, junto a una copia segura de la KEK vigente. No sustituirla.
4. Si los objetos ya están en R2, comprobar que sus cuatro secretos del paso 6
   están en GitHub. Sin ellos no se puede respaldar su contenido externo.
5. Abre [workflow de copia](https://github.com/contentos-proyect/contentos/actions/workflows/backup.yml)
   → **Run workflow**, rama **main**. Está programado a las 07:43 UTC
   (02:43 de Lima), con posible demora de GitHub.
6. Yo leeré los registros: exportación, cifrado, descifrado/restauración, artefacto
   almacenado y `backup_verified`. Descarga el artefacto cifrado y conserva una
   copia independiente; retención de Actions: 14 días, revisar cuota.

**Un workflow verde que omitió todo por falta de secretos NO es un backup.**
El simulacro ya aprobado usó datos de prueba, no tu base real.

## 8. Meta y prueba final

1. Abre [Meta for Developers](https://developers.facebook.com/apps/), app
   `1708301246914243`, y revisa el motivo de **API access blocked**. Usa el
   proceso de revisión/soporte que muestre Meta. Reconectar por sí solo no elimina
   una restricción de la plataforma.
2. Tras resolverla, reconecta las cuentas en ContentOS; comprobaré permisos,
   estadísticas y acceso. No activar TikTok mediante una integración ficticia.
3. Finalmente probaré una vuelta completa con recursos reales y recuperación:
   plan → guion → textos → vídeo con clips/música → aprobación → ensayo.
4. **Publicación real permanece apagada.** Solo tú decides encenderla, elegir
   el nivel de autonomía o contratar servicios de pago. Entonces hacemos una
   publicación controlada y comprobamos que los reintentos no la dupliquen.

Estado técnico y comparación: [REVISION_INTEGRAL_2026-10-02.md](REVISION_INTEGRAL_2026-10-02.md).
