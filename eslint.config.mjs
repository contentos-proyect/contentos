import js from '@eslint/js'
import tseslint from 'typescript-eslint'

/**
 * La regla que de verdad importa aquí es la de fronteras entre capas
 * (ARCHITECTURE.md §4). No es estilo: es lo que mantiene `core` como dominio
 * puro y hace que cambiar de proveedor no sea una cirugía.
 */
const INFRA = [
  '@contentos/db',
  '@contentos/db/*',
  '@contentos/engine',
  '@contentos/engine/*',
  '@contentos/adapters',
  '@contentos/adapters/*',
  '@contentos/agents',
  '@contentos/agents/*',
  'pg',
  'pg-*',
  '@electric-sql/*',
  'next',
  'next/*',
  'react',
]

const SIN_SONDEOS =
  'Nada de sondeos periódicos: cada vuelta es una invocación de Vercel facturada como CPU ' +
  'activa (ADR-0023). Que el usuario pida la actualización, o que la empuje el servidor.'

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/.next/**', '**/dist/**', '**/.turbo/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  {
    // FRONTERA 1 · core no puede tocar infraestructura.
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: INFRA,
              message:
                'core es dominio puro. Toda integración externa entra por un puerto (ARCHITECTURE.md §4).',
            },
          ],
        },
      ],
    },
  },
  {
    // FRONTERA 2 · nadie fabrica un ProjectScope salvo el motor.
    files: [
      'packages/agents/**/*.ts',
      'packages/adapters/**/*.ts',
      'apps/**/*.ts',
      'apps/**/*.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@contentos/core/internal',
              message:
                'Solo el motor construye un ProjectScope. Recíbelo como parámetro (ADR-0005).',
            },
          ],
        },
      ],
    },
  },
  {
    // FRONTERA 3 · el cliente crudo de base de datos no se usa fuera de db/engine.
    files: [
      'packages/agents/**/*.ts',
      'packages/adapters/**/*.ts',
      'apps/**/*.ts',
      'apps/**/*.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'pg',
              message: 'Usa los repositorios de @contentos/db, nunca el cliente crudo.',
            },
          ],
        },
      ],
    },
  },
  {
    // PRESUPUESTO · nada de sondeos periódicos (ADR-0023). Cada vuelta de un
    // setInterval que pide datos es una invocación de Vercel facturada como CPU
    // activa: en otro proyecto, una alerta cada 60 s se comió en días las 4
    // horas del mes. Si hace falta frescura, que la pida el usuario.
    files: ['apps/**/*.ts', 'apps/**/*.tsx'],
    rules: {
      'no-restricted-globals': ['error', { name: 'setInterval', message: SIN_SONDEOS }],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'setInterval', message: SIN_SONDEOS },
        { object: 'globalThis', property: 'setInterval', message: SIN_SONDEOS },
      ],
    },
  },
  {
    files: ['**/*.test.ts', '**/*.spec.ts', 'scripts/**/*.mjs', 'scripts/**/*.ts'],
    rules: { 'no-console': 'off', 'no-restricted-imports': 'off' },
  },
)
