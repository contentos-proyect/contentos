import React from 'react'
import { Composition } from 'remotion'
import { ASPECTS, ASPECT_SIZES, type Edl, parseEdl } from '../edl'
import { compositionId } from './ids'
import { Timeline } from './Timeline'

/**
 * Raíz de Remotion: una composición por formato, todas sobre la MISMA
 * composición genérica.
 *
 * El EDL llega por `inputProps` en cada render, así que no hay nada compilado
 * por vídeo: el bundle se construye una vez y sirve para todos.
 */

const EDL_VACIO: Edl = parseEdl({
  slug: 'vacio',
  durationMs: 3000,
  layers: [
    {
      id: 'fondo',
      kind: 'solid',
      durationMs: 3000,
      color: '#0b0d10',
    },
    {
      id: 'aviso',
      kind: 'text',
      durationMs: 3000,
      text: 'Sin EDL: pasa uno por inputProps',
      typography: { size: 0.04, color: '#8b93a1' },
    },
  ],
})

export const RemotionRoot: React.FC = () => (
  <>
    {ASPECTS.map((aspect) => {
      const { width, height } = ASPECT_SIZES[aspect]
      return (
        <Composition
          key={aspect}
          id={compositionId(aspect)}
          component={Timeline as React.FC<Record<string, unknown>>}
          width={width}
          height={height}
          fps={30}
          durationInFrames={90}
          defaultProps={{ edl: EDL_VACIO } as unknown as Record<string, unknown>}
          // La duración y los fps reales salen del EDL que llega en cada
          // render. Sin esto habría que declarar una composición por vídeo.
          calculateMetadata={({ props }) => {
            const edl = (props as { edl?: Edl }).edl ?? EDL_VACIO
            return {
              durationInFrames: Math.max(1, Math.round((edl.durationMs / 1000) * edl.fps)),
              fps: edl.fps,
            }
          }}
        />
      )
    })}
  </>
)

export default RemotionRoot
