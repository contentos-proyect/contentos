/**
 * Genera el vídeo resumen de un proyecto contra la base local.
 *
 *   node scripts/render-digest.mjs vacas [9:16,1:1]
 *
 * Usa los motores reales, no dobles. Sirve para ver el resultado sin montar
 * la interfaz ni esperar a que el latido lo dispare.
 */
import { createDb } from '@contentos/db'
import { migrate } from '@contentos/db/migrate'
import { createRun, tick } from '@contentos/engine'
import { BUILTIN_WORKFLOWS, VIDEO_DIGEST_WORKFLOW, createRegistry } from '@contentos/agents'
import { registerWorkflow } from '@contentos/engine'
import {
  FfmpegRenderer,
  RemotionRenderer,
  chooseRenderer,
  defaultRemotionPaths,
} from '@contentos/video'
import { FetchAdapter, createRouter } from '@contentos/adapters'
import { join } from 'node:path'

const slug = process.argv[2] ?? 'vacas'
const formats = (process.argv[3] ?? '9:16').split(',')

const db = await createDb()
await migrate(db)

const proyecto = await db.withSystem((sql) =>
  sql.maybeOne('select id, name from projects where slug = $1', [slug]),
)
if (!proyecto) {
  console.error(`No existe el proyecto "${slug}".`)
  process.exit(1)
}

const paths = await defaultRemotionPaths()
const renderers = [new RemotionRenderer(paths), new FfmpegRenderer({ publicDir: paths.publicDir })]

console.log(`Proyecto: ${proyecto.name}`)
for (const r of renderers) {
  const d = await r.isAvailable()
  console.log(`  motor ${r.name}: ${d.ok ? `disponible ${d.version ?? ''}` : `NO (${d.reason})`}`)
}

for (const wf of BUILTIN_WORKFLOWS) await registerWorkflow(db, wf)

const deps = {
  db,
  // Catálogo COMPLETO: el tick drena la cola global, así que puede recoger
  // también la investigación programada de otros ciclos. Un worker parcial
  // haría fallar esos pasos con "handler no registrado".
  registry: createRegistry(
    { fetcher: new FetchAdapter({ timeoutMs: 20_000 }), router: createRouter() },
    {
      renderers,
      outDir: paths.outDir,
      publicDir: paths.publicDir,
      workDir: join(paths.outDir, 'tmp'),
    },
  ),
  worker: 'cli',
}

const spec = {
  ...VIDEO_DIGEST_WORKFLOW,
  steps: VIDEO_DIGEST_WORKFLOW.steps.map((s) =>
    s.key === 'plan' ? { ...s, with: { hours: 720, maxItems: 5, formats } } : s,
  ),
}

await createRun(db, {
  projectId: proyecto.id,
  spec,
  trigger: { type: 'manual', detail: { origin: 'user' } },
  idempotencyKey: `cli-digest:${Date.now()}`,
})

console.log('\nEjecutando...')
for (let i = 0; i < 30; i++) {
  const r = await tick(deps, {
    batch: 3,
    lanes: ['inline', 'heavy', 'local'],
    concurrencyPerProject: 2,
  })
  if (r.processed > 0)
    console.log(`  ${r.processed} paso(s) · ${r.succeeded} ok · ${r.failed} fallo(s)`)
  if (r.processed === 0 && r.runsCreated === 0) break
}

const renders = await db.withProject(proyecto.id, (sql) =>
  sql.query(
    `select r.aspect, r.status, r.renderer, r.bytes, r.width, r.height, r.elapsed_ms,
            r.missing, r.output_path, e.slug, e.duration_ms
       from video_renders r join video_edls e on e.id = r.edl_id
      order by r.created_at desc limit 10`,
  ),
)

console.log('\nResultado:')
for (const r of renders) {
  if (r.status === 'done') {
    console.log(
      `  ${r.aspect.padEnd(5)} ${String(Math.round(r.bytes / 1024)).padStart(5)} KB · ` +
        `${r.width}x${r.height} · ${Math.round(r.duration_ms / 1000)}s · ` +
        `${r.renderer} en ${(r.elapsed_ms / 1000).toFixed(1)}s` +
        (r.missing?.length ? ` · sin: ${r.missing.join(',')}` : ''),
    )
    console.log(`         ${r.output_path}`)
  } else {
    console.log(`  ${r.aspect} ${r.status}`)
  }
}

await db.close()
