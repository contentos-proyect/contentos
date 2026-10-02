import { AwsClient } from 'aws4fetch'

export function r2Configurado(env = process.env): boolean {
  return [
    'CONTENTOS_R2_ACCOUNT_ID',
    'CONTENTOS_R2_ACCESS_KEY_ID',
    'CONTENTOS_R2_SECRET_ACCESS_KEY',
    'CONTENTOS_R2_BUCKET',
  ].every((k) => Boolean(env[k]))
}

export async function peticionR2(
  key: string,
  method: 'GET' | 'PUT' | 'DELETE',
  body?: Uint8Array,
  range?: string,
): Promise<Response> {
  if (!r2Configurado())
    throw new Error(
      'Configura CONTENTOS_R2_ACCOUNT_ID, CONTENTOS_R2_ACCESS_KEY_ID, CONTENTOS_R2_SECRET_ACCESS_KEY y CONTENTOS_R2_BUCKET',
    )
  const account = process.env['CONTENTOS_R2_ACCOUNT_ID']!
  if (!/^[a-f0-9]{32}$/i.test(account)) throw new Error('Identificador de cuenta R2 inválido')
  const bucket = process.env['CONTENTOS_R2_BUCKET']!
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket))
    throw new Error('Nombre de bucket R2 inválido')
  const client = new AwsClient({
    accessKeyId: process.env['CONTENTOS_R2_ACCESS_KEY_ID']!,
    secretAccessKey: process.env['CONTENTOS_R2_SECRET_ACCESS_KEY']!,
    service: 's3',
    region: 'auto',
    retries: 2,
  })
  const url = `https://${account}.r2.cloudflarestorage.com/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`
  const signed = await client.sign(url, {
    method,
    ...(body ? { body: Buffer.from(body) } : {}),
    ...(range ? { headers: { Range: range } } : {}),
  })
  const res = await fetch(signed, { signal: AbortSignal.timeout(120_000) })
  if (!res.ok && !(method === 'GET' && res.status === 206))
    throw new Error(`R2 respondió ${res.status}`)
  return res
}
