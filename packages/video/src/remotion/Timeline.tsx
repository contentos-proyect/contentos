import React from 'react'
import { AbsoluteFill, Sequence, useVideoConfig } from 'remotion'
import type { Edl } from '../edl'
import { LayerRenderer } from './layers'

/**
 * La composición genérica: pinta CUALQUIER EDL.
 *
 * Esto es lo que evita tener una plantilla React por vídeo. Los agentes
 * producen datos; esta composición los interpreta. Añadir un tipo de contenido
 * nuevo es añadir un tipo de capa al esquema, no escribir otra plantilla.
 */
export const Timeline: React.FC<{ edl: Edl }> = ({ edl }) => {
  const { fps } = useVideoConfig()

  // Orden de pintado explícito: sin esto el orden dependería del array, que es
  // el orden en que al agente le dio por generarlas.
  const capas = [...edl.layers].sort((a, b) => a.z - b.z)

  return (
    <AbsoluteFill style={{ backgroundColor: edl.theme.background }}>
      {capas.map((layer) => {
        const from = Math.round((layer.startMs / 1000) * fps)
        const duration = Math.max(1, Math.round((layer.durationMs / 1000) * fps))
        return (
          <Sequence
            key={layer.id}
            from={from}
            durationInFrames={duration}
            name={`${layer.kind}:${layer.id}`}
          >
            <LayerRenderer layer={layer} fontFamily={edl.theme.fontFamily} />
          </Sequence>
        )
      })}
    </AbsoluteFill>
  )
}
