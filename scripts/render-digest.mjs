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
import { VIDEO_DIGEST_WORKFLOW, buildStack, registerBuiltins } from '@contentos/agents'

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

// Mismo cableado que usan la web y el corredor pesado: un solo sitio donde
// registrar una capa nueva.
const { deps, renderers } = await buildStack({ db, worker: 'cli' })

console.log(`Proyecto: ${proyecto.name}`)
for (const r of renderers) {
  const d = await r.isAvailable()
  console.log(`  motor ${r.name}: ${d.ok ? `disponible ${d.version ?? ''}` : `NO (${d.reason})`}`)
}

await registerBuiltins(db)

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
