import { describe, expect, it } from 'vitest'
import {
  TARGET_LUFS,
  cleanAudioArgs,
  extractAudioArgs,
  keyframeArgs,
  parseLoudnorm,
  parseMediaInfo,
  parseSceneChanges,
  parseSilences,
  pickKeyframeTimes,
  sceneArgs,
  speechSegments,
} from './parse'

const STDERR_VIDEO = `
ffmpeg version 6.1.1-essentials_build-www.gyan.dev Copyright (c) 2000-2023
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'toma.mp4':
  Metadata:
    major_brand     : isom
  Duration: 00:12:34.56, start: 0.000000, bitrate: 2480 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709), 1920x1080 [SAR 1:1 DAR 16:9], 2300 kb/s, 29.97 fps, 29.97 tbr, 30k tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s (default)
At least one output file must be specified
`

const STDERR_SOLO_AUDIO = `
Input #0, mp3, from 'voz.mp3':
  Duration: 00:03:20.10, start: 0.025057, bitrate: 64 kb/s
  Stream #0:0: Audio: mp3 (mp3float), 16000 Hz, mono, fltp, 64 kb/s
`

describe('información del medio', () => {
  it('lee duración, resolución, fps y códecs', () => {
    const info = parseMediaInfo(STDERR_VIDEO)
    expect(info.durationMs).toBe(754560) // 12·60 + 34,56 s
    expect(info.hasVideo).toBe(true)
    expect(info.hasAudio).toBe(true)
    expect(info.width).toBe(1920)
    expect(info.height).toBe(1080)
    expect(info.fps).toBeCloseTo(29.97, 2)
    expect(info.videoCodec).toBe('h264')
    expect(info.audioCodec).toBe('aac')
    expect(info.audioSampleRate).toBe(48000)
    expect(info.bitrateKbps).toBe(2480)
  })

  /**
   * No confundir la relación de aspecto con la resolución: la línea de vídeo
   * trae `[SAR 1:1 DAR 16:9]` justo después de `1920x1080`, y una regex
   * descuidada se lleva el 16x9.
   */
  it('no confunde DAR/SAR con la resolución', () => {
    const info = parseMediaInfo(STDERR_VIDEO)
    expect(info.width).not.toBe(16)
    expect(info.height).not.toBe(9)
  })

  it('un archivo solo de audio no declara vídeo', () => {
    const info = parseMediaInfo(STDERR_SOLO_AUDIO)
    expect(info.hasVideo).toBe(false)
    expect(info.hasAudio).toBe(true)
    expect(info.width).toBeNull()
    expect(info.audioSampleRate).toBe(16000)
    expect(info.durationMs).toBe(200100)
  })

  it('una salida sin duración no inventa una', () => {
    expect(parseMediaInfo('basura sin formato').durationMs).toBe(0)
  })
})

describe('cambios de plano', () => {
  const SHOWINFO = `
[Parsed_showinfo_1 @ 000001] n:   0 pts:      0 pts_time:0        pos:      48
[Parsed_showinfo_1 @ 000001] n:   1 pts:  91091 pts_time:3.0364   pos:  120000
[Parsed_showinfo_1 @ 000001] n:   2 pts: 271271 pts_time:9.0424   pos:  340000
[Parsed_showinfo_1 @ 000001] n:   3 pts: 271271 pts_time:9.0424   pos:  340000
`

  it('extrae los instantes en milisegundos', () => {
    expect(parseSceneChanges(SHOWINFO)).toEqual([0, 3036, 9042])
  })

  it('deduplica y ordena', () => {
    const t = parseSceneChanges(SHOWINFO)
    expect(new Set(t).size).toBe(t.length)
    expect([...t].sort((a, b) => a - b)).toEqual(t)
  })

  it('sin cambios de plano devuelve lista vacía', () => {
    expect(parseSceneChanges('nada que ver aquí')).toEqual([])
  })

  it('el umbral configurado llega al filtro', () => {
    expect(sceneArgs('a.mp4', 0.5).join(' ')).toContain("select='gt(scene,0.5)'")
  })
})

describe('silencios', () => {
  const SILENCIOS = `
[silencedetect @ 0001] silence_start: 5.2
[silencedetect @ 0001] silence_end: 7.85 | silence_duration: 2.65
[silencedetect @ 0001] silence_start: 20.1
[silencedetect @ 0001] silence_end: 21.3 | silence_duration: 1.2
`

  it('empareja inicio y fin', () => {
    const r = parseSilences(SILENCIOS)
    expect(r).toHaveLength(2)
    expect(r[0]).toEqual({ fromMs: 5200, toMs: 7850, durationMs: 2650 })
    expect(r[1]?.durationMs).toBe(1200)
  })

  /** Un silencio que llega al final del archivo no trae `silence_end`. */
  it('cierra con la duración total un silencio abierto al final', () => {
    const abierto = SILENCIOS + '[silencedetect @ 0001] silence_start: 30.0\n'
    const r = parseSilences(abierto, 35000)
    expect(r).toHaveLength(3)
    expect(r[2]).toEqual({ fromMs: 30000, toMs: 35000, durationMs: 5000 })
  })

  it('sin duración total, el silencio abierto se descarta en vez de inventarse', () => {
    const abierto = '[silencedetect @ 0001] silence_start: 30.0\n'
    expect(parseSilences(abierto)).toEqual([])
  })

  it('un silence_start negativo se recorta a cero', () => {
    const r = parseSilences(
      '[silencedetect] silence_start: -0.02\n[silencedetect] silence_end: 1.0\n',
    )
    expect(r[0]?.fromMs).toBe(0)
  })
})

describe('sonoridad', () => {
  const LOUDNORM = `
[Parsed_loudnorm_0 @ 0001]
{
	"input_i" : "-27.61",
	"input_tp" : "-9.28",
	"input_lra" : "6.50",
	"input_thresh" : "-38.10",
	"output_i" : "-14.02",
	"normalization_type" : "dynamic"
}
`

  it('lee las medidas y calcula la corrección al objetivo', () => {
    const l = parseLoudnorm(LOUDNORM)!
    expect(l.inputI).toBeCloseTo(-27.61, 2)
    expect(l.inputTp).toBeCloseTo(-9.28, 2)
    expect(l.inputLra).toBeCloseTo(6.5, 2)
    // De -27,61 LUFS al objetivo de plataforma hay que subir 13,61 dB.
    expect(l.offsetDb).toBeCloseTo(TARGET_LUFS - -27.61, 2)
  })

  it('el objetivo es el de las plataformas sociales', () => {
    expect(TARGET_LUFS).toBe(-14)
  })

  it('sin bloque JSON devuelve null en vez de romper', () => {
    expect(parseLoudnorm('ffmpeg dijo otra cosa')).toBeNull()
  })

  it('ignora llaves de mensajes anteriores y usa el último bloque', () => {
    const conRuido = '[algo @ 0001] {no es json}\n' + LOUDNORM
    expect(parseLoudnorm(conRuido)?.inputI).toBeCloseTo(-27.61, 2)
  })
})

describe('tramos de habla', () => {
  it('lo que no es silencio, es habla', () => {
    const s = speechSegments(
      [
        { fromMs: 5000, toMs: 7000, durationMs: 2000 },
        { fromMs: 12000, toMs: 13000, durationMs: 1000 },
      ],
      20000,
    )
    expect(s.map((x) => [x.fromMs, x.toMs])).toEqual([
      [0, 5000],
      [7000, 12000],
      [13000, 20000],
    ])
  })

  it('descarta los huecos demasiado cortos para ser una frase', () => {
    const s = speechSegments(
      [
        { fromMs: 0, toMs: 5000, durationMs: 5000 },
        { fromMs: 5200, toMs: 10000, durationMs: 4800 },
      ],
      12000,
      800,
    )
    // El hueco de 200 ms entre silencios no cuenta como habla.
    expect(s.map((x) => [x.fromMs, x.toMs])).toEqual([[10000, 12000]])
  })

  it('sin silencios, todo el archivo es habla', () => {
    expect(speechSegments([], 9000)).toEqual([
      { fromMs: 0, toMs: 9000, reason: 'speech', score: 1 },
    ])
  })
})

describe('elección de fotogramas', () => {
  it('nunca empieza en el fotograma cero exacto', () => {
    // El primer fotograma suele ser negro o una claqueta.
    expect(pickKeyframeTimes([], 60000, 4)[0]).toBeGreaterThan(0)
  })

  it('prioriza los cambios de plano', () => {
    const t = pickKeyframeTimes([5000, 15000, 25000], 60000, 4)
    expect(t).toContain(5000)
    expect(t).toContain(15000)
    expect(t).toContain(25000)
  })

  it('rellena con reparto uniforme cuando hay pocos planos', () => {
    expect(pickKeyframeTimes([], 60000, 5)).toHaveLength(5)
  })

  /** Lo que abarata la llamada al modelo es mandar POCAS imágenes buenas. */
  it('nunca supera el máximo pedido', () => {
    const muchos = Array.from({ length: 200 }, (_, i) => (i + 1) * 500)
    expect(pickKeyframeTimes(muchos, 120000, 8)).toHaveLength(8)
  })

  it('no coloca dos fotogramas casi pegados', () => {
    const t = pickKeyframeTimes([], 60000, 6)
    for (let i = 1; i < t.length; i++) {
      expect(t[i]! - t[i - 1]!).toBeGreaterThanOrEqual(1500)
    }
  })
})

describe('argumentos de FFmpeg', () => {
  /**
   * `-ss` ANTES de `-i` hace búsqueda por keyframe. Ponerlo después obliga a
   * decodificar desde el principio: en un vídeo de una hora son minutos por
   * fotograma en vez de milisegundos.
   */
  it('el fotograma usa búsqueda rápida', () => {
    const args = keyframeArgs('largo.mp4', 3_600_000, 'f.jpg')
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'))
    expect(args[args.indexOf('-ss') + 1]).toBe('3600.000')
  })

  it('la extracción de audio produce 16 kHz mono, que es lo que consume Whisper', () => {
    const args = extractAudioArgs('a.mp4', 'a.mp3').join(' ')
    expect(args).toContain('-ac 1')
    expect(args).toContain('-ar 16000')
    expect(args).toContain('-vn')
  })

  it('la limpieza de voz corta graves, reduce ruido y limita picos', () => {
    const args = cleanAudioArgs('a.wav', 'b.wav', 6.5).join(' ')
    expect(args).toContain('highpass=f=80')
    expect(args).toContain('afftdn')
    expect(args).toContain('volume=6.50dB')
    expect(args).toContain('alimiter')
  })

  it('sin corrección de nivel no se añade el filtro de volumen', () => {
    expect(cleanAudioArgs('a.wav', 'b.wav', 0).join(' ')).not.toContain('volume=')
  })
})
