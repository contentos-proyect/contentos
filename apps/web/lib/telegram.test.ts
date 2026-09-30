import { describe, expect, it } from 'vitest'
import { clienteTelegram, html, secretoValido, secretoWebhook, tokenTelegram } from './telegram'
import { leerBoton, mensajeDeAprobacion, tecladoDeAprobacion } from './avisos-telegram'
import type { AprobacionPendiente } from './queries'

/** Un fetch que apunta qué se le pidió y contesta lo que toque. */
function fetchFalso(respuesta: unknown = { ok: true, result: { message_id: 7 } }, status = 200) {
  const llamadas: { url: string; init: RequestInit }[] = []
  const f = (async (url: string, init: RequestInit) => {
    llamadas.push({ url, init })
    return new Response(JSON.stringify(respuesta), { status })
  }) as unknown as typeof fetch
  return { f, llamadas }
}

describe('cliente de Telegram', () => {
  it('sin token no hay Telegram', () => {
    expect(tokenTelegram({})).toBeNull()
    expect(tokenTelegram({ TELEGRAM_BOT_TOKEN: '  ' })).toBeNull()
    expect(tokenTelegram({ TELEGRAM_BOT_TOKEN: '123:abc' })).toBe('123:abc')
  })

  it('manda el mensaje en HTML, con botones y citando si se le pide', async () => {
    const { f, llamadas } = fetchFalso()
    const r = await clienteTelegram('123:abc', f).enviarMensaje(
      42,
      '<b>hola</b>',
      [[{ texto: 'Sí', datos: 'a:x' }], [{ texto: 'Web', url: 'https://x.es' }]],
      9,
    )
    expect(r.messageId).toBe(7)
    expect(llamadas[0]!.url).toBe('https://api.telegram.org/bot123:abc/sendMessage')
    const cuerpo = JSON.parse(String(llamadas[0]!.init.body))
    expect(cuerpo).toMatchObject({ chat_id: 42, text: '<b>hola</b>', parse_mode: 'HTML' })
    expect(cuerpo.reply_markup.inline_keyboard).toEqual([
      [{ text: 'Sí', callback_data: 'a:x' }],
      [{ text: 'Web', url: 'https://x.es' }],
    ])
    expect(cuerpo.reply_parameters.message_id).toBe(9)
  })

  it('el vídeo va como archivo, con su pie y sus botones', async () => {
    const { f, llamadas } = fetchFalso()
    await clienteTelegram('t', f).enviarVideo(
      42,
      { bytes: new Uint8Array([1, 2, 3]), nombre: 'v.mp4' },
      'pie',
      [[{ texto: 'Sí', datos: 'a:x' }]],
    )
    const form = llamadas[0]!.init.body as FormData
    expect(llamadas[0]!.url).toContain('/sendVideo')
    expect(form.get('caption')).toBe('pie')
    expect(form.get('supports_streaming')).toBe('true')
    expect((form.get('video') as File).name).toBe('v.mp4')
    expect(JSON.parse(String(form.get('reply_markup'))).inline_keyboard[0][0].callback_data).toBe(
      'a:x',
    )
  })

  it('un rechazo de Telegram se nota, con su código, y sin enseñar el token', async () => {
    const { f } = fetchFalso({ ok: false, error_code: 401, description: 'Unauthorized' }, 401)
    const err = await clienteTelegram('123:secreto', f)
      .quienSoy()
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ codigo: 401 })
    expect(String((err as Error).message)).not.toContain('secreto')
  })

  it('el secreto del webhook sale del token, y solo vale el suyo', () => {
    const s = secretoWebhook('123:abc')
    expect(s).toMatch(/^[0-9a-f]{48}$/)
    expect(secretoValido(s, '123:abc')).toBe(true)
    expect(secretoValido(s, '123:otro')).toBe(false)
    expect(secretoValido(null, '123:abc')).toBe(false)
    expect(secretoValido('corto', '123:abc')).toBe(false)
  })

  it('escapa lo que Telegram interpretaría como HTML', () => {
    expect(html('a < b & c > d')).toBe('a &lt; b &amp; c &gt; d')
  })
})

const APROBACION: AprobacionPendiente = {
  id: '01a0f050-0bf7-7201-886e-8c8b2bf9c38f',
  projectId: '01a0f050-0bf7-7201-886e-8c8b2bf9c38e',
  proyecto: 'Ropa infantil',
  slug: 'ropa-infantil',
  action: 'publish.send',
  capability: 'PUBLISH',
  reason: null,
  requestedAt: '2026-09-30T10:00:00Z',
  expiresAt: null,
  payload: {},
  zona: 'America/Caracas',
  comentario: null,
  envios: [
    {
      platform: 'youtube',
      cuenta: '@tienda',
      titulo: 'Frescura para tus peques',
      conVideo: true,
      conImagenes: false,
      videoKey: 'video/abc.mp4',
      descripcion: 'Ropa ligera <para> el verano & más',
      hashtags: ['#modainfantil', 'verano'],
      programada: '2026-10-02T22:00:00Z',
    },
  ],
}

describe('el aviso de una aprobación', () => {
  const ahora = new Date('2026-09-30T12:00:00Z')

  it('dice qué sale, dónde, con qué texto y a qué hora del proyecto', () => {
    const m = mensajeDeAprobacion(APROBACION, { enVivo: true, ahora })
    expect(m.videoKey).toBe('video/abc.mp4')
    expect(m.html).toContain('<b>Ropa infantil</b> quiere publicar')
    expect(m.html).toContain('<b>YouTube</b> · @tienda')
    // Lo de fuera va escapado: un «<» rompería el mensaje entero.
    expect(m.html).toContain('Ropa ligera &lt;para&gt; el verano &amp; más')
    // Sin «#» duplicados aunque el guion los traiga.
    expect(m.html).toContain('#modainfantil #verano')
    // 22:00 UTC son las 18:00 en Caracas.
    expect(m.html).toMatch(/18:00/)
    expect(m.html).toContain('hora de Caracas')
    expect(m.html).not.toContain('Modo ensayo')
  })

  it('en modo ensayo lo avisa, para que nadie crea que ya salió', () => {
    expect(mensajeDeAprobacion(APROBACION, { enVivo: false, ahora }).html).toContain('Modo ensayo')
  })

  it('sin hora, o con la hora ya pasada, sale en cuanto se apruebe', () => {
    const sinHora = {
      ...APROBACION,
      envios: [{ ...APROBACION.envios[0]!, programada: null }],
    }
    expect(mensajeDeAprobacion(sinHora, { enVivo: true, ahora }).html).toContain(
      'en cuanto apruebes',
    )
    const pasada = {
      ...APROBACION,
      envios: [{ ...APROBACION.envios[0]!, programada: '2026-09-01T10:00:00Z' }],
    }
    expect(mensajeDeAprobacion(pasada, { enVivo: true, ahora }).html).toContain(
      'en cuanto apruebes',
    )
  })

  it('una descripción larguísima se recorta para caber en el pie del vídeo', () => {
    const larga = {
      ...APROBACION,
      envios: [{ ...APROBACION.envios[0]!, descripcion: 'palabra '.repeat(400) }],
    }
    const m = mensajeDeAprobacion(larga, { enVivo: false, ahora })
    expect(m.html.length).toBeLessThanOrEqual(1024)
    expect(m.html).toContain('…')
    expect(m.html).toContain('Modo ensayo')
  })

  it('lo que no es una publicación también se puede aprobar', () => {
    const otra = { ...APROBACION, envios: [], action: 'budget.raise', reason: 'Subir el tope' }
    const m = mensajeDeAprobacion(otra, { enVivo: true, ahora })
    expect(m.videoKey).toBeNull()
    expect(m.html).toContain('necesita tu permiso')
    expect(m.html).toContain('Subir el tope')
  })

  it('la respuesta a un comentario enseña el comentario, quién lo escribió y qué se contesta', () => {
    const resp = {
      ...APROBACION,
      action: 'comments.reply',
      envios: [],
      comentario: {
        id: '01a0f050-0bf7-7201-886e-8c8b2bf9c390',
        platform: 'youtube',
        autor: 'María <3',
        texto: '¿Tienen talla 4?',
        tipo: 'pregunta',
        respuesta: 'Sí, de la 2 a la 8 & más.',
      },
    }
    const m = mensajeDeAprobacion(resp, { enVivo: false, ahora })
    expect(m.videoKey).toBeNull()
    expect(m.html).toContain('<b>Ropa infantil</b> quiere contestar un comentario')
    expect(m.html).toContain('<b>YouTube</b> · María &lt;3 <i>(pregunta)</i>')
    expect(m.html).toContain('«¿Tienen talla 4?»')
    expect(m.html).toContain('<b>«Sí, de la 2 a la 8 &amp; más.»</b>')
    expect(m.html).toContain('responde a este mensaje')
    expect(m.html).toContain('Modo ensayo')
  })

  it('los botones llevan la aprobación y se leen de vuelta', () => {
    const t = tecladoDeAprobacion(APROBACION.id, 'https://contentos-web.vercel.app')
    const datos = t[0]!.map((b) => ('datos' in b ? b.datos : ''))
    expect(datos).toEqual([`a:${APROBACION.id}`, `r:${APROBACION.id}`])
    // Telegram limita los datos de un botón a 64 bytes.
    for (const d of datos) expect(Buffer.byteLength(d)).toBeLessThanOrEqual(64)
    expect(leerBoton(datos[0])).toEqual({ accion: 'a', approvalId: APROBACION.id })
    expect(leerBoton('a:no-es-un-uuid')).toBeNull()
    expect(leerBoton('x:' + APROBACION.id)).toBeNull()
    expect(leerBoton(undefined)).toBeNull()
  })
})
