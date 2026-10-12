import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ContentOsError } from '@contentos/core'
import { leerObjeto } from '@contentos/db'
import { MediaProbe, resolveFfmpeg, runFfmpeg } from '@contentos/media'
import { parseEdl } from '@contentos/video'
import type { StepHandler } from '@contentos/engine'
import { leerId } from '../salidas'
import { validarEncargoVideo } from './estudio'

/** Comprueba el objeto persistido, no solo el informe del renderizador. */
export function createRevisionEstudio(): StepHandler {
  return async (ctx) => {
    const encargo = validarEncargoVideo(ctx.input)
    const edlId = leerId(null, ctx.outputs, 'edlId')
    const fila = await ctx.db.run((sql) =>
      sql.maybeOne<{ object_key: string; spec: unknown; missing: string[] }>(
        `select r.object_key,e.spec,r.missing from video_renders r join video_edls e on e.id=r.edl_id
       where e.id=$1 and r.aspect=$2 and r.status='done' and r.object_key is not null`,
        [edlId, encargo.formato],
      ),
    )
    if (!fila)
      throw new ContentOsError('No hay un vídeo terminado que revisar. Reintenta el render', {
        class: 'terminal',
      })
    const objeto = await ctx.db.run((sql) => leerObjeto(sql, fila.object_key))
    if (!objeto || !objeto.body.byteLength)
      throw new ContentOsError('El archivo del vídeo no está disponible', { class: 'terminal' })
    const edl = parseEdl(fila.spec)
    if (encargo.voz !== false && !edl.layers.some((l) => l.kind === 'audio' && l.id === 'voz'))
      throw new ContentOsError('Falta la narración solicitada', { class: 'terminal' })
    if (encargo.musica && !edl.layers.some((l) => l.kind === 'audio' && l.id === 'musica'))
      throw new ContentOsError('Falta la música solicitada', { class: 'terminal' })
    if (
      encargo.subtitulos &&
      encargo.voz !== false &&
      !edl.layers.some((l) => l.kind === 'captions')
    )
      throw new ContentOsError('Faltan los subtítulos solicitados', { class: 'terminal' })
    if (
      encargo.material !== 'texto' &&
      !edl.layers.some((l) => l.kind === 'image' || l.kind === 'video')
    )
      throw new ContentOsError(
        'No hay imágenes ni clips disponibles. Añade material a la Biblioteca o elige solo texto',
        { class: 'terminal' },
      )
    if (fila.missing.length)
      throw new ContentOsError('El motor no pudo representar todas las opciones del vídeo', {
        class: 'terminal',
      })
    const carpeta = await mkdtemp(join(tmpdir(), 'contentos-revision-'))
    try {
      const ruta = join(carpeta, 'revision.mp4')
      await writeFile(ruta, objeto.body)
      const info = await new MediaProbe().info(ruta, ctx.signal)
      if (!info.hasVideo || !info.width || !info.height || info.durationMs <= 0)
        throw new ContentOsError('El archivo no contiene un vídeo válido', { class: 'terminal' })
      if ((encargo.voz !== false || encargo.musica) && !info.hasAudio)
        throw new ContentOsError('El archivo final no tiene audio', { class: 'terminal' })
      const [w, h] = encargo.formato.split(':').map(Number)
      if (Math.abs(info.width / info.height - w! / h!) > 0.02)
        throw new ContentOsError('El formato del archivo no coincide con el solicitado', {
          class: 'terminal',
        })
      if (Math.abs(info.durationMs - edl.durationMs) > 2000)
        throw new ContentOsError('La duración del archivo no coincide con el montaje', {
          class: 'terminal',
        })
      const bin = await resolveFfmpeg()
      if (!bin)
        throw new ContentOsError('FFmpeg no está disponible para comprobar el vídeo', {
          class: 'terminal',
        })
      await runFfmpeg(bin, ['-v', 'error', '-xerror', '-i', ruta, '-f', 'null', '-'], {
        signal: ctx.signal,
        timeoutMs: 100_000,
      })
      return {
        verificado: true,
        objectKey: fila.object_key,
        durationMs: info.durationMs,
        avisos:
          Math.abs(info.durationMs - encargo.durationS * 1000) > 5000
            ? [
                encargo.voz === false
                  ? 'La duración real difiere del objetivo; se conserva el ritmo de lectura del montaje'
                  : 'La duración real difiere del objetivo; se conserva la narración completa',
              ]
            : [],
        revisionHumanaPendiente: true,
      }
    } finally {
      await rm(carpeta, { recursive: true, force: true })
    }
  }
}
