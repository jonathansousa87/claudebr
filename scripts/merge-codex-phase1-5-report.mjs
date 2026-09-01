import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { buildReportMarkdown } from './codex-phase1-5-benchmark.mjs'

const [basePath, additionalPath, outputDirectory] = process.argv.slice(2)
if (!basePath || !additionalPath || !outputDirectory) {
  throw new Error('usage: node scripts/merge-codex-phase1-5-report.mjs BASE ADDITIONAL OUTPUT_DIRECTORY')
}

const base = JSON.parse(await readFile(resolve(basePath), 'utf8'))
const additional = JSON.parse(await readFile(resolve(additionalPath), 'utf8'))
const baseRunId = base.runId
const additionalRunId = additional.runId
const surfaces = [
  ...base.surfaces.map(surface => ({ ...surface, sourceRunId: baseRunId })),
  ...additional.surfaces.map(surface => ({ ...surface, sourceRunId: additionalRunId })),
]
const comparable = surfaces.filter(surface => surface.status !== 'NOT COMPARABLE')
const allPrimarySuccess = comparable.length > 0 && comparable.every(surface => surface.task.success)
const outputRoot = resolve(outputDirectory)
const report = {
  ...base,
  runId: `${baseRunId}+${additionalRunId}`,
  outcome: allPrimarySuccess ? 'completed' : 'completed-with-failures',
  decision: allPrimarySuccess ? 'GO WITH LIMITATIONS' : 'NO-GO',
  inventory: {
    ...base.inventory,
    sdk: additional.inventory.sdk,
  },
  configuration: {
    ...base.configuration,
    sameInitialTreeAcrossRuns: [...new Set(surfaces.map(surface => surface.initialTree))].length === 1,
    initialTrees: [...new Set(surfaces.map(surface => surface.initialTree))],
  },
  surfaces,
  paths: {
    ...base.paths,
    json: join(outputRoot, 'report-consolidated.json'),
    markdown: join(outputRoot, 'report-consolidated.md'),
    sourceReports: [resolve(basePath), resolve(additionalPath)],
  },
}

await mkdir(outputRoot, { recursive: true })
await writeFile(report.paths.json, `${JSON.stringify(report, null, 2)}\n`)
await writeFile(report.paths.markdown, buildReportMarkdown(report))
console.log(`Relatório consolidado: ${report.paths.markdown}`)
