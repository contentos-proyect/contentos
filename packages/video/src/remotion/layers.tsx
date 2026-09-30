import React from 'react'
import {
  AbsoluteFill,
  Audio,
  Img,
  OffthreadVideo,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion'
import type { Layer, Rect } from '../edl'

/**
 * Un componente por tipo de capa. Todos comparten dos reglas:
 *
 *  1. Las posiciones llegan en 0..1 y se convierten a píxeles AQUÍ, con las
 *     dimensiones reales del lienzo. Por eso el mismo EDL vale para 9:16 y 16:9.
 *  2. Nadie lee el reloj global: cada capa vive dentro de su `<Sequence>`, así
 *     que `useCurrentFrame()` ya es relativo a su propio inicio.
 */

/** Convierte un rectángulo relativo en estilos CSS absolutos. */
export function rectToStyle(rect: Rect, width: number, height: number): React.CSSProperties {
  const w = rect.width * width
  const h = rect.height * height
  const left = rect.anchor === 'center' ? rect.x * width - w / 2 : rect.x * width
  const top = rect.anchor === 'center' ? rect.y * height - h / 2 : rect.y * height
  return {
    position: 'absolute',
    left,
    top,
    width: w,
    height: h,
    transform: rect.rotation ? `rotate(${rect.rotation}deg)` : undefined,
  }
}

/**
 * Opacidad y desplazamiento de entrada/salida.
 *
 * Se calcula por capa y no con una transición global a propósito: una capa que
 * aparece a mitad de vídeo necesita su propia entrada, no la del vídeo entero.
 */
function useAnimation(layer: Layer): { opacity: number; translate: string; scale: number } {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const durationFrames = Math.max(1, Math.round((layer.durationMs / 1000) * fps))
  const inFrames = Math.round((layer.animation.inMs / 1000) * fps)
  const outFrames = Math.round((layer.animation.outMs / 1000) * fps)

  const entrada =
    inFrames > 0 ? interpolate(frame, [0, inFrames], [0, 1], { extrapolateRight: 'clamp' }) : 1
  const salida =
    outFrames > 0
      ? interpolate(frame, [durationFrames - outFrames, durationFrames], [1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })
      : 1
  const p = Math.min(entrada, salida)

  const desplazamiento = (tipo: string, progreso: number): string => {
    const d = (1 - progreso) * 60
    switch (tipo) {
      case 'slideUp':
        return `translateY(${d}px)`
      case 'slideDown':
        return `translateY(${-d}px)`
      case 'slideLeft':
        return `translateX(${d}px)`
      case 'slideRight':
        return `translateX(${-d}px)`
      default:
        return ''
    }
  }

  const tipoActivo = entrada < 1 ? layer.animation.in : salida < 1 ? layer.animation.out : 'none'
  const escala = tipoActivo === 'scale' ? 0.9 + 0.1 * p : 1
  const opacidad = layer.animation.in === 'none' && entrada < 1 ? 1 : p

  return {
    opacity: opacidad * layer.opacity,
    translate: desplazamiento(tipoActivo, p),
    scale: escala,
  }
}

/** Resuelve el origen de un asset: URL remota tal cual, ruta local vía carpeta pública. */
export function resolveSrc(src: string): string {
  if (/^https?:\/\//i.test(src) || src.startsWith('data:')) return src
  // La carpeta pública NO se sirve en la raíz: Remotion 4 la pone bajo un
  // prefijo propio (`/static-<hash>`) que solo conoce `staticFile()`. Con
  // `/${src}` a mano, ninguna foto ni audio local llegaba al render.
  return staticFile(src.replace(/^\/+/, ''))
}

function textStyle(
  layer: Extract<Layer, { kind: 'text' | 'captions' }>,
  height: number,
  fontFamily: string,
): React.CSSProperties {
  const t = layer.typography
  const size = t.size * height
  return {
    fontFamily,
    fontSize: size,
    fontWeight: t.weight,
    color: t.color,
    textAlign: t.align,
    lineHeight: t.lineHeight,
    textTransform: t.uppercase ? 'uppercase' : 'none',
    // El contorno no es decorativo: sin él, el texto blanco desaparece sobre
    // un fondo claro y el subtítulo se vuelve ilegible justo donde importa.
    WebkitTextStroke: t.stroke > 0 ? `${t.stroke}px ${t.strokeColor}` : undefined,
    paintOrder: 'stroke fill',
    textShadow: t.shadow ? '0 2px 12px rgba(0,0,0,0.55)' : undefined,
    display: 'flex',
    alignItems: 'center',
    justifyContent: t.align === 'left' ? 'flex-start' : t.align === 'right' ? 'flex-end' : 'center',
    flexWrap: 'wrap',
    // Holgado a propósito: la palabra resaltada crece un 8 % (ver `captions`)
    // y con 0,22 se comía el hueco —«tupedido» en el primer vídeo narrado—.
    gap: size * 0.3,
    // Red de seguridad: una palabra más ancha que la caja se parte antes que
    // salirse del lienzo. Solo actúa si de verdad no cabe.
    overflowWrap: 'anywhere',
    padding: t.background ? size * 0.3 : 0,
    background: t.background ?? undefined,
    borderRadius: t.background ? size * 0.2 : undefined,
    boxSizing: 'border-box',
  }
}

export const LayerRenderer: React.FC<{ layer: Layer; fontFamily: string }> = ({
  layer,
  fontFamily,
}) => {
  const { width, height, fps } = useVideoConfig()
  const frame = useCurrentFrame()
  const anim = useAnimation(layer)

  const envolver = (children: React.ReactNode, style: React.CSSProperties = {}) => (
    <div
      style={{
        ...style,
        opacity: anim.opacity,
        transform: [style.transform, anim.translate, anim.scale !== 1 ? `scale(${anim.scale})` : '']
          .filter(Boolean)
          .join(' '),
      }}
    >
      {children}
    </div>
  )

  switch (layer.kind) {
    case 'solid':
      return (
        <AbsoluteFill
          style={{ background: layer.gradient ?? layer.color, opacity: anim.opacity }}
        />
      )

    case 'video':
      return envolver(
        <OffthreadVideo
          src={resolveSrc(layer.src)}
          startFrom={Math.round((layer.trimStartMs / 1000) * fps)}
          volume={layer.muted ? 0 : layer.volume}
          playbackRate={layer.playbackRate}
          style={{ width: '100%', height: '100%', objectFit: layer.fit }}
        />,
        rectToStyle(layer.rect, width, height),
      )

    case 'image': {
      // Ken Burns: un zoom lento y constante. Da vida al B-roll estático por
      // un coste computacional prácticamente nulo.
      const total = Math.max(1, Math.round((layer.durationMs / 1000) * fps))
      const zoom = 1 + layer.kenBurns * (frame / total)
      return envolver(
        <div style={{ width: '100%', height: '100%', overflow: 'hidden' }}>
          <Img
            src={resolveSrc(layer.src)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: layer.fit,
              transform: layer.kenBurns > 0 ? `scale(${zoom})` : undefined,
            }}
          />
        </div>,
        rectToStyle(layer.rect, width, height),
      )
    }

    case 'text':
      return envolver(
        <div style={textStyle(layer, height, fontFamily)}>{layer.text}</div>,
        rectToStyle(layer.rect, width, height),
      )

    case 'captions': {
      const ms = (frame / fps) * 1000 + layer.startMs
      const cue = layer.cues.find((c) => ms >= c.fromMs && ms < c.toMs)
      if (!cue) return null

      const base = textStyle(layer, height, fontFamily)
      if (!layer.highlight) {
        return (
          <div style={{ ...rectToStyle(layer.rect, width, height), opacity: anim.opacity }}>
            <div style={base}>{cue.text}</div>
          </div>
        )
      }

      // Resaltado por palabra: se reparte la duración del tramo entre sus
      // palabras. No es tan exacto como los tiempos por palabra del
      // transcriptor, pero funciona sin ellos y se nota en retención.
      const palabras = cue.text.split(/\s+/).filter(Boolean)
      const porPalabra = (cue.toMs - cue.fromMs) / Math.max(1, palabras.length)
      const activa = Math.floor((ms - cue.fromMs) / porPalabra)

      return (
        <div style={{ ...rectToStyle(layer.rect, width, height), opacity: anim.opacity }}>
          <div style={base}>
            {palabras.map((p, i) => (
              <span
                key={`${i}-${p}`}
                style={{
                  color: i === activa ? layer.highlightColor : layer.typography.color,
                  transform: i === activa ? 'scale(1.08)' : undefined,
                  display: 'inline-block',
                }}
              >
                {p}
              </span>
            ))}
          </div>
        </div>
      )
    }

    case 'audio': {
      // Rampas de entrada y salida: el EDL las pedía (`fadeInMs`/`fadeOutMs`)
      // y aquí se ignoraban, así que la música entraba y cortaba en seco.
      const totalF = Math.max(1, Math.round((layer.durationMs / 1000) * fps))
      const entradaF = (layer.fadeInMs / 1000) * fps
      const salidaF = (layer.fadeOutMs / 1000) * fps
      return (
        <Audio
          src={resolveSrc(layer.src)}
          volume={(f: number) => {
            let v = layer.volume
            if (entradaF > 0 && f < entradaF) v *= f / entradaF
            if (salidaF > 0 && f > totalF - salidaF) v *= Math.max(0, (totalF - f) / salidaF)
            return v
          }}
          startFrom={Math.round((layer.trimStartMs / 1000) * fps)}
        />
      )
    }

    case 'shape': {
      const estilo: React.CSSProperties = {
        ...rectToStyle(layer.rect, width, height),
        background: layer.color,
        borderRadius: layer.shape === 'circle' ? '50%' : layer.radius * Math.min(width, height),
        opacity: anim.opacity,
      }
      if (layer.shape === 'progressBar') {
        const total = Math.max(1, Math.round((layer.durationMs / 1000) * fps))
        return (
          <div style={{ ...estilo, background: 'rgba(255,255,255,0.18)', overflow: 'hidden' }}>
            <div
              style={{
                width: `${Math.min(100, (frame / total) * 100)}%`,
                height: '100%',
                background: layer.color,
              }}
            />
          </div>
        )
      }
      return <div style={estilo} />
    }

    default: {
      // Exhaustividad: si se añade un tipo de capa y se olvida pintarlo,
      // TypeScript lo detecta aquí en tiempo de compilación.
      const _nunca: never = layer
      return _nunca
    }
  }
}
