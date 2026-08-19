declare const brand: unique symbol

export type Brand<T, B extends string> = T & { readonly [brand]: B }

export type ProjectId = Brand<string, 'ProjectId'>
export type RunId = Brand<string, 'RunId'>
export type StepId = Brand<string, 'StepId'>
export type JobId = Brand<string, 'JobId'>
export type SourceId = Brand<string, 'SourceId'>
export type CredentialId = Brand<string, 'CredentialId'>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Convierte un string en un id tipado, validando que sea un UUID de verdad. */
export function asId<T extends string>(value: string): Brand<string, T> {
  if (!UUID_RE.test(value)) throw new TypeError(`No es un UUID válido: ${value}`)
  return value as Brand<string, T>
}

export const asProjectId = (v: string): ProjectId => asId<'ProjectId'>(v)
export const asRunId = (v: string): RunId => asId<'RunId'>(v)
export const asStepId = (v: string): StepId => asId<'StepId'>(v)
export const asJobId = (v: string): JobId => asId<'JobId'>(v)
