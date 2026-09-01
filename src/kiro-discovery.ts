import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const DEFAULT_TIMEOUT_MS = 10_000
const MAX_OUTPUT_BYTES = 256 * 1024

export type KiroModelInfo = {
  id: string
  displayName: string
  supportedEfforts?: string[]
}

export type KiroDiscoveryIssue =
  | 'kiro-cli-checking'
  | 'kiro-cli-not-found'
  | 'kiro-cli-version-failed'
  | 'kiro-models-unavailable'
  | 'kiro-models-invalid'
  | 'kiro-models-empty'

export type KiroModelList = {
  models: KiroModelInfo[]
  issue?: Extract<KiroDiscoveryIssue, `kiro-models-${string}`>
}

export type KiroDiscovery = {
  status: 'checking' | 'available' | 'unavailable'
  available: boolean
  version?: string
  error?: string
  issue?: KiroDiscoveryIssue
  models: KiroModelInfo[]
}

export type KiroCliExec = (
  args: readonly string[],
  options: { cwd: string; timeoutMs: number },
) => Promise<string>

export function checkingKiroDiscovery(): KiroDiscovery {
  return {
    status: 'checking',
    available: false,
    issue: 'kiro-cli-checking',
    models: [],
  }
}

function modelArray(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== 'object') return undefined

  const record = value as Record<string, unknown>
  for (const key of ['models', 'availableModels', 'modelList', 'data']) {
    const nested = record[key]
    const found = Array.isArray(nested) ? nested : modelArray(nested)
    if (found) return found
  }
  return undefined
}

function stringField(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed) return trimmed
  }
  return undefined
}

function effortLevels(record: Record<string, unknown>): string[] | undefined {
  for (const key of ['supportedEfforts', 'supportedEffortLevels']) {
    const value = record[key]
    if (!Array.isArray(value)) continue
    const levels = value.filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))
      .map(entry => entry.trim())
    if (levels.length) return [...new Set(levels)]
  }
  return undefined
}

function modelInfo(value: unknown): KiroModelInfo | undefined {
  if (typeof value === 'string') {
    const id = value.trim()
    return id ? { id, displayName: id } : undefined
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  // The identifier is copied from the CLI payload as-is. There is no default
  // alias or hard-coded model in this parser.
  const id = stringField(record, ['id', 'modelId', 'model_id', 'value', 'name'])
  if (!id) return undefined
  const displayName = stringField(record, ['displayName', 'display_name', 'model_name', 'label', 'name']) ?? id
  const efforts = effortLevels(record)
  return {
    id,
    displayName,
    ...(efforts ? { supportedEfforts: efforts } : {}),
  }
}

/** Parses only the model list shape emitted by `kiro-cli`; unknown JSON is not guessed. */
export function parseKiroModelList(text: string): KiroModelList {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { models: [], issue: 'kiro-models-invalid' }
  }
  const entries = modelArray(parsed)
  if (!entries) return { models: [], issue: 'kiro-models-invalid' }

  const models: KiroModelInfo[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const model = modelInfo(entry)
    if (!model || seen.has(model.id)) continue
    seen.add(model.id)
    models.push(model)
  }
  return models.length ? { models } : { models: [], issue: 'kiro-models-empty' }
}

function versionFrom(text: string): string | undefined {
  return /(?:^|\s)v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)(?:\s|$)/.exec(text)?.[1]
}

function isErrno(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === 'object' && (error as NodeJS.ErrnoException).code === code)
}

function defaultExec(args: readonly string[], options: { cwd: string; timeoutMs: number }): Promise<string> {
  return execFileAsync('kiro-cli', [...args], {
    cwd: options.cwd,
    timeout: options.timeoutMs,
    maxBuffer: MAX_OUTPUT_BYTES,
    encoding: 'utf8',
    shell: false,
  }).then(result => result.stdout)
}

/**
 * Checks the executable independently from the authenticated model catalog.
 * The latter can fail because login/network state is unavailable while the
 * runtime itself is still installed and callable.
 */
export async function discoverKiroCli(input: {
  cwd: string
  timeoutMs?: number
  exec?: KiroCliExec
}): Promise<KiroDiscovery> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const run = input.exec ?? defaultExec
  let versionOutput: string
  try {
    versionOutput = await run(['--version'], { cwd: input.cwd, timeoutMs })
  } catch (error) {
    const notFound = isErrno(error, 'ENOENT')
    return {
      status: 'unavailable',
      available: false,
      error: notFound ? 'kiro-cli não encontrado no PATH.' : 'Não foi possível verificar o kiro-cli.',
      issue: notFound ? 'kiro-cli-not-found' : 'kiro-cli-version-failed',
      models: [],
    }
  }

  const version = versionFrom(versionOutput)
  if (!version) {
    return {
      status: 'unavailable',
      available: false,
      error: 'A versão do kiro-cli não pôde ser identificada.',
      issue: 'kiro-cli-version-failed',
      models: [],
    }
  }

  try {
    const models = parseKiroModelList(await run(
      ['chat', '--list-models', '--format', 'json'],
      { cwd: input.cwd, timeoutMs },
    ))
    return {
      status: 'available',
      available: true,
      version,
      ...(models.issue ? { error: modelIssueMessage(models.issue) } : {}),
      ...(models.issue ? { issue: models.issue } : {}),
      models: models.models,
    }
  } catch {
    return {
      status: 'available',
      available: true,
      version,
      error: 'Não foi possível listar os modelos do kiro-cli.',
      issue: 'kiro-models-unavailable',
      models: [],
    }
  }
}

function modelIssueMessage(issue: Extract<KiroDiscoveryIssue, `kiro-models-${string}`>): string {
  switch (issue) {
    case 'kiro-models-empty':
      return 'O kiro-cli não anunciou modelos disponíveis.'
    case 'kiro-models-invalid':
      return 'O kiro-cli retornou uma lista de modelos inválida.'
    case 'kiro-models-unavailable':
      return 'Não foi possível listar os modelos do kiro-cli.'
  }
}
