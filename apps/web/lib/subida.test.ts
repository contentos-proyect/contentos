import { describe, expect, it } from 'vitest'
import { ACCEPT, ACEPTADOS, extensionDe, nombreLimpio, revisar, tamano, TOPE_BYTES } from './subida'

/**
 * Lo que decide si un archivo entra.
 *
 * Se prueba entero porque esta función corre en dos sitios —el navegador, para
 * avisar antes de mandar ocho megas, y el servidor, para decidir— y una
 * discrepancia entre los dos se ve como «me dijo que sí y luego que no».
 */

const MB = 1024 * 1024

describe('el techo', () => {
  /**
   * El número tiene que ser el de la migración 0016, ni uno más ni uno menos.
   * Más alto: el error lo da Postgres después de subir el archivo entero. Más
   * bajo: nos estaríamos inventando una restricción que no existe.
   */
  it('es exactamente el de la base', () => {
    expect(TOPE_BYTES).toBe(8388608)
  })

  it('deja pasar lo que cabe y rechaza lo que no', () => {
    expect(revisar('foto.png', 'image/png', TOPE_BYTES).ok).toBe(true)
    expect(revisar('foto.png', 'image/png', TOPE_BYTES + 1).ok).toBe(false)
  })

  it('al rechazar por tamaño dice cuánto pesa y qué hacer en su lugar', () => {
    const v = revisar('entrevista.mp4', 'video/mp4', 40 * MB)
    expect(v.ok).toBe(false)
    if (v.ok) return
    expect(v.motivo).toContain('40 MB')
    expect(v.motivo).toContain('ruta')
  })

  it('un archivo vacío no es un archivo', () => {
    expect(revisar('nada.png', 'image/png', 0).ok).toBe(false)
  })
})

describe('qué tipo es', () => {
  it.each([
    ['foto.JPG', 'image', 'image/jpeg'],
    ['captura.png', 'image', 'image/png'],
    ['nota.m4a', 'audio', 'audio/mp4'],
    ['podcast.mp3', 'audio', 'audio/mpeg'],
    ['clip.mov', 'video', 'video/quicktime'],
    ['contrato.pdf', 'document', 'application/pdf'],
    ['subtitulos.srt', 'document', 'application/x-subrip'],
  ])('%s entra como %s', (nombre, kind, mime) => {
    const v = revisar(nombre, '', 1000)
    expect(v.ok).toBe(true)
    if (!v.ok) return
    expect(v.tipo.kind).toBe(kind)
    expect(v.tipo.mime).toBe(mime)
  })

  /**
   * El caso que justifica que la extensión mande: en Windows `file.type` llega
   * vacío para cosas tan normales como un `.m4a`. Si mandara el navegador, el
   * archivo se rechazaría sin motivo.
   */
  it('la extensión decide aunque el navegador no diga nada', () => {
    expect(revisar('nota de voz.m4a', '', 1000).ok).toBe(true)
  })

  it('y si no hay extensión, todavía queda lo que diga el navegador', () => {
    const v = revisar('descarga', 'image/png', 1000)
    expect(v.ok).toBe(true)
    if (!v.ok) return
    expect(v.tipo.kind).toBe('image')
  })

  it('lo que no reconoce se rechaza diciendo qué sí se admite', () => {
    const v = revisar('programa.exe', 'application/octet-stream', 1000)
    expect(v.ok).toBe(false)
    if (v.ok) return
    expect(v.motivo).toContain('mp4')
    expect(v.motivo).toContain('pdf')
  })

  /** Las generadas y las subidas comparten carpeta: misma imagen, un solo objeto. */
  it('las imágenes van a la carpeta de las imágenes generadas', () => {
    const v = revisar('foto.webp', 'image/webp', 1000)
    expect(v.ok && v.tipo.carpeta).toBe('imagenes')
  })

  it('cada tipo aceptado declara un destino que la base admite', () => {
    for (const [ext, tipo] of Object.entries(ACEPTADOS)) {
      expect(['image', 'audio', 'video', 'document'], ext).toContain(tipo.kind)
      expect(tipo.mime, ext).toMatch(/^[a-z]+\/[a-z0-9.+-]+$/)
      expect(tipo.carpeta, ext).toMatch(/^[a-z]+$/)
    }
  })

  /** El `accept` del campo sale de la lista; escribirlo a mano se desincroniza. */
  it('el accept del campo lista todas las extensiones', () => {
    for (const ext of Object.keys(ACEPTADOS)) expect(ACCEPT.split(',')).toContain(`.${ext}`)
  })
})

describe('el nombre que se guarda', () => {
  it('se queda con el último tramo de una ruta', () => {
    expect(nombreLimpio('C:\\Users\\Alberto\\vídeo final.mp4')).toBe('vídeo final.mp4')
    expect(nombreLimpio('/home/a/b/foto.png')).toBe('foto.png')
  })

  it('nunca es vacío', () => {
    expect(nombreLimpio('')).toBe('archivo')
    expect(nombreLimpio('   ')).toBe('archivo')
  })

  it('no crece sin límite', () => {
    expect(nombreLimpio(`${'a'.repeat(400)}.png`).length).toBe(120)
  })

  it('la extensión se lee del final y en minúsculas', () => {
    expect(extensionDe('foto.final.PNG')).toBe('png')
    expect(extensionDe('sinextension')).toBe('')
    expect(extensionDe('.oculto')).toBe('')
  })
})

describe('el tamaño en palabras', () => {
  it('no enseña 0 KB por un archivo que existe', () => {
    expect(tamano(300)).toBe('1 KB')
  })

  it('cambia a megas cuando toca', () => {
    expect(tamano(1_500_000)).toBe('1.4 MB')
    expect(tamano(0)).toBe('—')
  })

  /** El aviso del formulario sale de aquí: «hasta 8.4 MB» no se lee como un tope. */
  it('el techo se lee redondo', () => {
    expect(tamano(TOPE_BYTES)).toBe('8 MB')
  })
})
