import 'server-only'
import type { ProjectId } from '@contentos/core'
import { db } from './engine'
import { leerConfig } from './config'
import type { IconName } from './modules'

/**
 * Qué le falta a un proyecto para trabajar solo.
 *
 * Es una lista de puesta en marcha CALCULADA, no un asistente con pasos que se
 * marcan a mano. Cada punto se deduce de lo que hay en la base, así que no
 * puede desincronizarse ni quedarse marcado por error: si borras las fuentes,
 * el punto de las fuentes vuelve a estar pendiente solo.
 *
 * El orden es el de dependencia real. Sin contexto no hay buena investigación,
 * sin fuentes no hay hallazgos, sin hallazgos no hay ideas, y sin cuentas no
 * hay dónde publicar. Enseñar los pasos en otro orden haría que Alberto se
 * atascara en el sitio equivocado.
 */

export interface Paso {
  clave: string
  titulo: string
  porQue: string
  hecho: boolean
  /** A dónde va el botón. */
  href: string
  cta: string
  icono: IconName
  /** Lo que hace falta de fuera y no se puede resolver desde aquí. */
  externo?: boolean
}

export interface PuestaEnMarcha {
  pasos: Paso[]
  hechos: number
  total: number
  /** El siguiente que toca, o `null` si está todo. */
  siguiente: Paso | null
  listo: boolean
}

export async function puestaEnMarcha(projectId: ProjectId, slug: string): Promise<PuestaEnMarcha> {
  const config = await leerConfig(projectId)
  const database = await db()

  const conteos = await database.withProject(projectId, (sql) =>
    sql.one<Record<string, string>>(`
      select
        (select count(*) from sources where enabled)::text            as fuentes,
        (select count(*) from knowledge_items)::text                  as hallazgos,
        (select count(*) from content_ideas)::text                    as ideas,
        (select count(*) from scripts where status <> 'rejected')::text as guiones,
        (select count(*) from scripts)::text                          as guiones_totales,
        (select count(*) from channels where status = 'connected')::text as canales,
        (select count(*) from schedules where enabled)::text          as horarios,
        (select count(*) from publications)::text                     as publicaciones
    `),
  )
  const n = (k: string) => Number(conteos[k] ?? 0)

  // La misma señal que ya usa `revisar.ts` para el aviso al móvil: el último
  // suceso de descubrimiento de canales. Si el más reciente fue un fallo con
  // el patrón de Google y no hubo una conexión posterior, el canal sigue
  // roto aunque la fila de `channels` quedara marcada como conectada en su
  // día. Sin esto, «Elige dónde publica» se daba por hecho para siempre.
  const ultimoDescubrimiento = await database.withProject(projectId, (sql) =>
    sql.maybeOne<{ kind: string; data: { fallos?: string[] } | null }>(`
      select kind, data from events
       where kind in ('channel.discovery_failed', 'channel.connected')
       order by at desc
       limit 1
    `),
  )
  const canalGoogleRevocado =
    ultimoDescubrimiento?.kind === 'channel.discovery_failed' &&
    /renovar el acceso a Google|invalid_grant|expired or revoked/i.test(
      (ultimoDescubrimiento.data?.fallos ?? []).join('\n'),
    )

  const p = (x: Omit<Paso, 'href'> & { href?: string }): Paso => ({
    ...x,
    href: x.href ?? `/projects/${slug}`,
  })

  const pasos: Paso[] = [
    p({
      clave: 'contexto',
      titulo: 'Cuéntale de qué va el proyecto',
      porQue:
        'Sin descripción ni temas, el sistema no sabe qué buscar ni cómo escribir. Es lo que más cambia el resultado.',
      hecho: Boolean(config.identity.description) && config.content.topics.length > 0,
      href: `/projects/${slug}/ajustes`,
      cta: 'Rellenar la ficha',
      icono: 'ajustes',
    }),
    p({
      clave: 'fuentes',
      titulo: 'Dile dónde mirar',
      porQue:
        'Las fuentes son de dónde saca lo que investiga. Con una vale para empezar; un RSS de tu sector va bien.',
      hecho: n('fuentes') > 0,
      href: `/projects/${slug}/investigacion`,
      cta: 'Añadir una fuente',
      icono: 'lupa',
    }),
    p({
      clave: 'agentes',
      titulo: 'Enciende el trabajo automático',
      porQue:
        'Es lo que hace que el proyecto avance con el navegador cerrado. Sin esto solo trabaja cuando tú se lo pides.',
      hecho: n('horarios') > 1,
      href: `/projects/${slug}/agentes`,
      cta: 'Encender agentes',
      icono: 'agente',
    }),
    p({
      clave: 'hallazgos',
      titulo: 'Deja que encuentre algo',
      porQue:
        'La primera ronda tarda un momento. A partir de ahí ya tiene material del que sacar ideas.',
      hecho: n('hallazgos') > 0,
      href: `/projects/${slug}/investigacion`,
      cta: 'Investigar ahora',
      icono: 'lupa',
    }),
    p({
      clave: 'contenido',
      titulo: 'Que escriba la primera pieza',
      porQue:
        n('guiones') === 0 && n('guiones_totales') > 0
          ? 'Ya escribió, pero todos los guiones quedaron rechazados. Revísalos: puede que falte contexto en la ficha del proyecto.'
          : 'Cada cifra del guion queda atada a un hallazgo. Si algo no está respaldado, no sale.',
      hecho: n('guiones') > 0,
      href: `/projects/${slug}/contenido`,
      cta: 'Crear contenido',
      icono: 'crear',
    }),
    p({
      clave: 'canal',
      titulo: 'Elige dónde publica',
      porQue: canalGoogleRevocado
        ? 'Google retiró el permiso: aunque hay una cuenta conectada, ya no puede publicar ni leer nada hasta que la reconectes.'
        : 'Puedes empezar con el canal de ensayo, que recorre todo el circuito sin mandar nada. Las cuentas reales necesitan que las autorices tú.',
      hecho: n('canales') > 0 && !canalGoogleRevocado,
      href: `/projects/${slug}/conexiones`,
      cta: canalGoogleRevocado ? 'Reconectar la cuenta' : 'Conectar un destino',
      icono: 'enchufe',
      externo: true,
    }),
    p({
      clave: 'publicar',
      titulo: 'Publica la primera',
      porQue: 'Nada sale sin tu visto bueno mientras publicar esté en «pide permiso».',
      hecho: n('publicaciones') > 0,
      href: `/projects/${slug}/publicaciones`,
      cta: 'Ver los envíos',
      icono: 'enviar',
    }),
  ]

  // El siguiente es el primero sin hacer, en orden. No se salta al siguiente
  // "fácil": si falta la fuente, no tiene sentido animar a crear contenido.
  const siguiente = pasos.find((x) => !x.hecho) ?? null
  const hechos = pasos.filter((x) => x.hecho).length

  return { pasos, hechos, total: pasos.length, siguiente, listo: siguiente === null }
}
