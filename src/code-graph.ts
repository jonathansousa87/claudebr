import { spawn } from 'node:child_process'
import { relative, sep } from 'node:path'

const INSPECTION_TIMEOUT_MS = 8_000
const UPDATE_TIMEOUT_MS = 120_000
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024

export type CodeGraphOutput = {
  stream: 'stdout' | 'stderr'
  text: string
}

export type RunCodeGraphOptions = {
  cwd: string
  maxOutputBytes?: number
  onOutput?: (event: CodeGraphOutput) => void
  signal?: AbortSignal
  timeoutMs?: number
}

export type RunCodeGraph = (
  args: string[],
  options?: RunCodeGraphOptions,
) => Promise<string>

export type CodeGraphSnapshot = {
  state: 'ready' | 'stale' | 'missing' | 'error'
  graph?: {
    nodes: number
    edges: number
    files: number
    languages: string[]
    lastUpdated: string
    builtOnBranch: string
    builtAtCommit: string
    currentBranch: string
    currentSha: string
  }
  analysis?: {
    summary: string
    impactSummary: string
    riskScore: number
    changedFiles: string[]
    impactedFiles: string[]
    changedSymbols: number
    affectedFlows: string[]
    totalImpacted: number
    impactTruncated: boolean
    reviewPriorities: Array<{ name: string; file: string; line: number; riskScore: number }>
    testGaps: Array<{ name: string; file: string; line: number }>
    relatedTests: string[]
    contextSavings?: { savedTokens: number; savedPercent: number }
  }
  error?: string
  analysisError?: string
}

export type InspectCodeGraphOptions = {
  run?: RunCodeGraph
  signal?: AbortSignal
}

export type UpdateCodeGraphOptions = InspectCodeGraphOptions & {
  onOutput?: (event: CodeGraphOutput) => void
}

type JsonRecord = Record<string, unknown>

export function codeGraphInvocation(
  args: string[],
  platform: NodeJS.Platform | string = process.platform,
): { command: string; args: string[] } {
  return {
    command: platform === 'win32' ? 'code-review-graph.exe' : 'code-review-graph',
    args,
  }
}

function defaultRunCodeGraph(args: string[], options?: RunCodeGraphOptions): Promise<string> {
  const cwd = options?.cwd ?? process.cwd()
  const invocation = codeGraphInvocation(args)
  const timeoutMs = options?.timeoutMs ?? INSPECTION_TIMEOUT_MS
  const maxOutputBytes = options?.maxOutputBytes ?? MAX_OUTPUT_BYTES

  if (options?.signal?.aborted) return Promise.reject(new Error('Operação do grafo cancelada.'))

  return new Promise((resolve, reject) => {
    const child = spawn(invocation.command, invocation.args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let outputBytes = 0
    let settled = false

    const finish = (apply: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options?.signal?.removeEventListener('abort', onAbort)
      apply()
    }
    const stopWith = (error: Error) => {
      child.kill()
      finish(() => reject(error))
    }
    const onAbort = () => stopWith(new Error('Operação do grafo cancelada.'))
    const timer = setTimeout(() => {
      stopWith(new Error(`O code-review-graph excedeu o limite de ${Math.ceil(timeoutMs / 1_000)} s.`))
    }, timeoutMs)

    const collect = (stream: 'stdout' | 'stderr', chunk: unknown) => {
      const text = String(chunk)
      outputBytes += Buffer.byteLength(text)
      if (outputBytes > maxOutputBytes) {
        stopWith(new Error('A saída do code-review-graph excedeu o limite de segurança.'))
        return
      }
      if (stream === 'stdout') stdout += text
      else stderr += text
      options?.onOutput?.({ stream, text })
    }

    child.stdout.on('data', chunk => collect('stdout', chunk))
    child.stderr.on('data', chunk => collect('stderr', chunk))
    child.on('error', error => finish(() => reject(error)))
    child.on('close', code => {
      if (code === 0) finish(() => resolve(stdout))
      else {
        const detail = stderr.trim() || stdout.trim() || `código ${code ?? 'desconhecido'}`
        finish(() => reject(new Error(`code-review-graph: ${detail}`)))
      }
    })
    options?.signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function record(value: unknown, label: string): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Resposta inválida do code-review-graph (${label}).`)
  }
  return value as JsonRecord
}

function parseJson(output: string, label: string): JsonRecord {
  try {
    return record(JSON.parse(output), label)
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`O code-review-graph retornou JSON inválido (${label}).`)
    }
    throw error
  }
}

function parseChanges(output: string): JsonRecord {
  if (output.trim() === 'No changes detected.') {
    return { summary: 'No changes detected.' }
  }
  return parseJson(output, 'detect-changes')
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
}

function projectPath(cwd: string, value: unknown): string {
  const path = string(value)
  if (!path) return ''
  const normalized = path.startsWith(cwd) ? relative(cwd, path) : path
  return sep === '\\' ? normalized.replaceAll('\\', '/') : normalized
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function isTestFile(path: string): boolean {
  return /(?:^|\/)[^/]+\.(?:test|spec)\.[^/]+$/i.test(path)
}

function unavailableSnapshot(error: unknown): CodeGraphSnapshot {
  const message = error instanceof Error ? error.message : String(error)
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
  const missing = code === 'ENOENT' || /not found|no graph|run .*build|não .*encontr/i.test(message)
  return {
    state: missing ? 'missing' : 'error',
    error: missing
      ? 'O code-review-graph ou o índice deste projeto não foi encontrado.'
      : message,
  }
}

function parseGraphStatus(raw: JsonRecord): NonNullable<CodeGraphSnapshot['graph']> {
  return {
    nodes: number(raw.nodes),
    edges: number(raw.edges),
    files: number(raw.files),
    languages: stringArray(raw.languages),
    lastUpdated: string(raw.last_updated),
    builtOnBranch: string(raw.built_on_branch),
    builtAtCommit: string(raw.built_at_commit),
    currentBranch: string(raw.current_branch),
    currentSha: string(raw.current_sha),
  }
}

function parseAnalysis(
  cwd: string,
  changes: JsonRecord,
  impact: JsonRecord,
): NonNullable<CodeGraphSnapshot['analysis']> {
  const changedFunctions = Array.isArray(changes.changed_functions)
    ? changes.changed_functions.map(item => record(item, 'changed_functions'))
    : []
  const priorities = Array.isArray(changes.review_priorities)
    ? changes.review_priorities.map(item => record(item, 'review_priorities'))
    : []
  const gaps = Array.isArray(changes.test_gaps)
    ? changes.test_gaps.map(item => record(item, 'test_gaps'))
    : []
  const flows = Array.isArray(changes.affected_flows)
    ? changes.affected_flows.map(item => typeof item === 'string' ? item : string(record(item, 'affected_flows').name))
    : []
  const savings = changes.context_savings && typeof changes.context_savings === 'object'
    ? record(changes.context_savings, 'context_savings')
    : undefined
  const changedFiles = unique(stringArray(impact.changed_files).map(path => projectPath(cwd, path)))
  const impactedFiles = unique(stringArray(impact.impacted_files).map(path => projectPath(cwd, path)))

  return {
    summary: string(changes.summary),
    impactSummary: string(impact.summary),
    riskScore: number(changes.risk_score),
    changedFiles,
    impactedFiles,
    changedSymbols: changedFunctions.length,
    affectedFlows: unique(flows),
    totalImpacted: number(impact.total_impacted),
    impactTruncated: impact.truncated === true,
    reviewPriorities: priorities.slice(0, 8).map(item => ({
      name: string(item.name),
      file: projectPath(cwd, item.file_path),
      line: number(item.line_start),
      riskScore: number(item.risk_score),
    })),
    testGaps: gaps.slice(0, 12).map(item => ({
      name: string(item.name),
      file: projectPath(cwd, item.file),
      line: number(item.line_start),
    })),
    relatedTests: unique(changedFunctions
      .filter(item => item.is_test === true)
      .map(item => projectPath(cwd, item.file_path))
      .concat(changedFiles.filter(isTestFile), impactedFiles.filter(isTestFile))),
    contextSavings: savings ? {
      savedTokens: number(savings.saved_tokens),
      savedPercent: number(savings.saved_percent),
    } : undefined,
  }
}

export async function inspectCodeGraph(
  cwd: string,
  options: InspectCodeGraphOptions = {},
): Promise<CodeGraphSnapshot> {
  const run = options.run ?? defaultRunCodeGraph
  let graph: NonNullable<CodeGraphSnapshot['graph']>
  try {
    const status = await run(['status', '--repo', cwd, '--json'], {
      cwd,
      signal: options.signal,
      timeoutMs: INSPECTION_TIMEOUT_MS,
    })
    graph = parseGraphStatus(parseJson(status, 'status'))
  } catch (error) {
    return unavailableSnapshot(error)
  }

  const stale = Boolean(
    (graph.builtAtCommit && graph.currentSha && graph.builtAtCommit !== graph.currentSha) ||
    (graph.builtOnBranch && graph.currentBranch && graph.builtOnBranch !== graph.currentBranch),
  )
  const snapshot: CodeGraphSnapshot = { state: stale ? 'stale' : 'ready', graph }

  try {
    const [changesOutput, impactOutput] = await Promise.all([
      run(['detect-changes', '--repo', cwd, '--base', 'HEAD'], {
        cwd,
        signal: options.signal,
        timeoutMs: INSPECTION_TIMEOUT_MS,
      }),
      run([
        'impact', '--repo', cwd, '--base', 'HEAD', '--depth', '2', '--max-results', '40',
      ], {
        cwd,
        signal: options.signal,
        timeoutMs: INSPECTION_TIMEOUT_MS,
      }),
    ])
    snapshot.analysis = parseAnalysis(
      cwd,
      parseChanges(changesOutput),
      parseJson(impactOutput, 'impact'),
    )
  } catch (error) {
    snapshot.analysisError = error instanceof Error ? error.message : String(error)
  }
  return snapshot
}

export async function updateCodeGraph(
  cwd: string,
  options: UpdateCodeGraphOptions = {},
): Promise<void> {
  const run = options.run ?? defaultRunCodeGraph
  await run(['update', '--repo', cwd, '--brief'], {
    cwd,
    signal: options.signal,
    timeoutMs: UPDATE_TIMEOUT_MS,
    onOutput: options.onOutput,
  })
}
