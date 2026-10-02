import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

/** Sobre autenticado independiente de KEK: conservar esta clave fuera del repositorio. */
export function claveBackup(text: string): Buffer {
  if (!/^[a-f0-9]{64}$/i.test(text))
    throw new Error('CONTENTOS_BACKUP_KEY debe contener 64 caracteres hexadecimales')
  return Buffer.from(text, 'hex')
}
const MAGIC = Buffer.from('COSBK001')
export function cifrarBackup(body: Uint8Array, key: Buffer): Buffer {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(MAGIC)
  const ciphertext = Buffer.concat([cipher.update(body), cipher.final()])
  return Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), ciphertext])
}
export function descifrarBackup(body: Buffer, key: Buffer): Buffer {
  if (body.length < 36 || !body.subarray(0, 8).equals(MAGIC))
    throw new Error('Formato de backup desconocido')
  const decipher = createDecipheriv('aes-256-gcm', key, body.subarray(8, 20))
  decipher.setAAD(MAGIC)
  decipher.setAuthTag(body.subarray(20, 36))
  return Buffer.concat([decipher.update(body.subarray(36)), decipher.final()])
}
