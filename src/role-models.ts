import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk'
import type {
  ClaudeProviderProfile,
  ClaudeProviderProfiles,
  ProviderProfileIssue,
  ProviderProfileStatuses,
} from './provider-profiles.js'

export const MODELS_FILE_NAME = 'models.json'
export const MAX_LOCAL_MODELS = 32
export const MAX_MODELS_FILE_BYTES = 64 * 1024
const MAX_LABEL_LENGTH = 80
/**
 * A route on the gateway is named by provider and model, separated by slashes:
 * `deepseek/deepseek-v4-flash`, `nvidia/nvidia/nemotron-3-super-120b-a12b`.
 * Without the separator the registry could only hold aliases created elsewhere,
 * which is how the paid route measured at 85% cache ended up with no way in
 * through the interface at all.
 *
 * The separator is not a path. Every segment has to start with a letter or a
 * digit, so `..`, an empty segment, a leading and a trailing slash are all
 * refused by construction — and the id never reaches the filesystem anyway.
 */
const MODEL_ID_SEGMENT = '[A-Za-z0-9][A-Za-z0-9._:-]*'
const MODEL_ID_PATTERN = new RegExp(`^${MODEL_ID_SEGMENT}(?:/${MODEL_ID_SEGMENT})*$`)
const MAX_MODEL_ID_LENGTH = 96
const ALLOWED_ENTRY_KEYS = new Set(['id', 'label'])
const SECRET_KEY_PATTERN = /token|secret|key|password|auth|credential/i

export type ProviderId = ClaudeProviderProfile['id']

export type LocalModelEntry = {
  id: string
  label: string
}

export type ModelOriginSource = 'sdk' | 'gateway' | 'local'

export type ProviderModelOption = {
  providerId: ProviderId
  modelId: string
  label: string
  resolvedModel?: string
  source: ModelOriginSource
  /**
   * The levels this model declares. Empty when it declares none — a locally
   * registered OmniRoute model has no catalog to declare anything, so its
   * selector offers nothing rather than levels the route may ignore.
   */
  supportedEfforts?: string[]
}

export type ProviderModelGroupIssue = ProviderProfileIssue | 'invalid-models-file'

export type ProviderModelGroup = {
  providerId: ProviderId
  providerLabel: string
  role: ClaudeProviderProfile['role']
  ready: boolean
  issue?: ProviderModelGroupIssue
  options: ProviderModelOption[]
}

export type ProviderModelCatalog = {
  groups: ProviderModelGroup[]
}

export type ProviderModelSelection = {
  providerId: string
  modelId: string
}

export type LocalModelsFile = {
  entries: LocalModelEntry[]
  issue?: 'invalid-models-file'
}

/** The registry lives inside the profile directory; the browser never sends a path. */
export function localModelsPath(profile: ClaudeProviderProfile): string {
  return join(profile.configDir, MODELS_FILE_NAME)
}

function isModelId(value: string): boolean {
  return value.length <= MAX_MODEL_ID_LENGTH && MODEL_ID_PATTERN.test(value)
}

function invalidModelsFile(): LocalModelsFile {
  return { entries: [], issue: 'invalid-models-file' }
}

function readableEntry(value: unknown): LocalModelEntry | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    // A registry that silently drops a stray secret would still have written it
    // to disk once. Refusing the entry keeps the file honest.
    if (!ALLOWED_ENTRY_KEYS.has(key)) return undefined
  }
  const { id, label } = record
  if (typeof id !== 'string' || !isModelId(id)) return undefined
  if (id.toLowerCase() === 'default') return undefined
  if (typeof label !== 'string') return undefined
  const trimmed = label.trim()
  if (!trimmed || trimmed.length > MAX_LABEL_LENGTH) return undefined
  return { id, label: trimmed }
}

/** Never throws: an unreadable registry must not take the profile down. */
export function parseLocalModels(text: string): LocalModelsFile {
  if (Buffer.byteLength(text, 'utf8') > MAX_MODELS_FILE_BYTES) return invalidModelsFile()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return invalidModelsFile()
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_LOCAL_MODELS) return invalidModelsFile()
  const entries: LocalModelEntry[] = []
  const seen = new Set<string>()
  for (const value of parsed) {
    const entry = readableEntry(value)
    if (!entry || seen.has(entry.id)) return invalidModelsFile()
    seen.add(entry.id)
    entries.push(entry)
  }
  return { entries }
}

function configuredModelFromSettings(text: string): LocalModelEntry | undefined {
  try {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const record = parsed as Record<string, unknown>
    const environment = record.env && typeof record.env === 'object' && !Array.isArray(record.env)
      ? record.env as Record<string, unknown>
      : {}
    const raw = typeof record.model === 'string'
      ? record.model
      : typeof environment.ANTHROPIC_MODEL === 'string'
        ? environment.ANTHROPIC_MODEL
        : ''
    const id = raw.trim()
    if (!isModelId(id) || id.toLowerCase() === 'default') return undefined
    return { id, label: id }
  } catch {
    return undefined
  }
}

export function serializeLocalModels(entries: LocalModelEntry[]): string {
  return `${JSON.stringify(entries.map(entry => ({ id: entry.id, label: entry.label })), null, 2)}\n`
}

/** Browser input: rejects with a message the user can act on, in Portuguese. */
export function validateLocalModelInput(value: unknown): LocalModelEntry[] {
  if (!Array.isArray(value)) throw new Error('Envie uma lista de modelos.')
  if (value.length > MAX_LOCAL_MODELS) {
    throw new Error(`O registro aceita no máximo ${MAX_LOCAL_MODELS} modelos.`)
  }
  const entries: LocalModelEntry[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Cada modelo precisa ser um objeto com identificador e rótulo.')
    }
    const record = raw as Record<string, unknown>
    for (const key of Object.keys(record)) {
      if (!ALLOWED_ENTRY_KEYS.has(key)) {
        const detail = SECRET_KEY_PATTERN.test(key)
          ? 'O registro nunca guarda credenciais.'
          : 'Use apenas identificador e rótulo.'
        throw new Error(`Campo não permitido no modelo: ${key}. ${detail}`)
      }
    }
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    if (!isModelId(id)) {
      throw new Error(
        `Identificador de modelo inválido: ${id || '(vazio)'}. ` +
          'Use o identificador da rota, como deepseek/deepseek-v4-flash: letras, dígitos, ' +
          '. _ : - e barras entre segmentos, cada segmento começando por letra ou dígito.',
      )
    }
    if (id.toLowerCase() === 'default') {
      throw new Error('O alias Default não é permitido no registro do OmniRoute.')
    }
    if (seen.has(id)) throw new Error(`Identificador de modelo duplicado: ${id}.`)
    const label = typeof record.label === 'string' ? record.label.trim() : ''
    if (!label) throw new Error(`Informe um rótulo para o modelo ${id}.`)
    if (label.length > MAX_LABEL_LENGTH) {
      throw new Error(`O rótulo de ${id} passa de ${MAX_LABEL_LENGTH} caracteres.`)
    }
    seen.add(id)
    entries.push({ id, label })
  }
  return entries
}

async function isRegularFile(path: string): Promise<boolean> {
  const stats = await lstat(path)
  return stats.isFile()
}

export async function readLocalModels(
  path: string,
  fallbackSettingsPath?: string,
): Promise<LocalModelsFile> {
  try {
    if (!(await isRegularFile(path))) return invalidModelsFile()
    return parseLocalModels(await readFile(path, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      if (!fallbackSettingsPath) return { entries: [] }
      try {
        const configured = configuredModelFromSettings(await readFile(fallbackSettingsPath, 'utf8'))
        return { entries: configured ? [configured] : [] }
      } catch {
        return { entries: [] }
      }
    }
    return invalidModelsFile()
  }
}

/** Atomic and 0600, so a partial write can never leave the registry unreadable. */
export async function writeLocalModels(path: string, entries: LocalModelEntry[]): Promise<void> {
  try {
    if (!(await isRegularFile(path))) {
      throw new Error('O registro de modelos não é um arquivo regular.')
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const directory = path.slice(0, Math.max(path.lastIndexOf('/'), 0)) || '.'
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, serializeLocalModels(entries), { encoding: 'utf8', mode: 0o600 })
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }
}

function sdkOptions(
  providerId: ProviderId,
  models: ModelInfo[] | undefined,
): ProviderModelOption[] {
  return (models ?? []).flatMap(model => {
    if (!model.value) return []
    return [
      {
        providerId,
        modelId: model.value,
        label: model.displayName || model.value,
        ...(model.resolvedModel ? { resolvedModel: model.resolvedModel } : {}),
        source: 'sdk' as const,
        supportedEfforts: model.supportsEffort ? [...(model.supportedEffortLevels ?? [])] : [],
      },
    ]
  })
}

export function buildProviderModelCatalog(input: {
  profiles: ClaudeProviderProfiles
  statuses: ProviderProfileStatuses
  primaryModels: ModelInfo[] | undefined
  localModels: LocalModelEntry[]
  localModelsIssue?: 'invalid-models-file'
}): ProviderModelCatalog {
  const primaryStatus = input.statuses.primary
  const implementerStatus = input.statuses.implementer
  const localOptions: ProviderModelOption[] = input.localModels.map(entry => ({
    providerId: 'implementer',
    modelId: entry.id,
    label: entry.label,
    source: 'local',
    // A gateway route declares nothing about effort, and guessing on its behalf
    // would offer levels it may silently drop.
    supportedEfforts: [],
  }))
  return {
    groups: [
      {
        providerId: 'primary',
        providerLabel: input.profiles.primary.label,
        role: input.profiles.primary.role,
        ready: primaryStatus.ready,
        ...(primaryStatus.issue ? { issue: primaryStatus.issue } : {}),
        options: sdkOptions('primary', input.primaryModels),
      },
      {
        providerId: 'implementer',
        providerLabel: input.profiles.implementer.label,
        role: input.profiles.implementer.role,
        ready: implementerStatus.ready,
        ...(implementerStatus.issue
          ? { issue: implementerStatus.issue }
          : input.localModelsIssue
            ? { issue: input.localModelsIssue }
            : {}),
        options: localOptions,
      },
    ],
  }
}

/** Updates the primary SDK rows without coupling page load to provider discovery. */
export function publishPrimaryModels(
  catalog: ProviderModelCatalog,
  models: ModelInfo[] | undefined,
): ProviderModelCatalog {
  return {
    groups: catalog.groups.map(group =>
      group.providerId === 'primary'
        ? { ...group, options: sdkOptions('primary', models) }
        : group,
    ),
  }
}

export function resolveProviderModelSelection(
  catalog: ProviderModelCatalog,
  selection: ProviderModelSelection,
): ProviderModelOption {
  const group = catalog.groups.find(entry => entry.providerId === selection.providerId)
  if (!group) throw new Error(`Provedor desconhecido: ${selection.providerId}.`)
  const option = group.options.find(entry => entry.modelId === selection.modelId)
  if (!option) {
    throw new Error(
      `Modelo desconhecido para ${group.providerLabel}: ${selection.modelId || '(vazio)'}.`,
    )
  }
  return option
}

/**
 * Who may receive an agreed plan.
 *
 * The subscription now also implements, but never by default: spending its
 * quota on execution is what exhausted a single consensus session once, so
 * picking it is an explicit choice the user makes in the gate. The Codex
 * app-server is a second *runtime*, not a provider id — it never enters this
 * list, because it does not run through the Claude Agent SDK.
 */
const IMPLEMENTER_PROVIDERS: ProviderId[] = ['primary', 'implementer']

export type ImplementerChoice =
  | {
      runtime: 'claude'
      providerId: ProviderId
      modelId: string
      label: string
      providerLabel: string
      /** Levels the model declares; empty when it declares none. */
      supportedEfforts?: string[]
    }
  | {
      runtime: 'codex'
      modelId: string
      label: string
      providerLabel: string
      /** Levels the model declares; empty when it declares none. */
      supportedEfforts?: string[]
    }

/**
 * The aggregate implementer catalog for presentation only: the Claude SDK
 * groups (subscription and OmniRoute) plus the Codex app-server models, each
 * qualified by runtime so a same-named model id can never be conflated.
 */
export function implementerChoices(input: {
  catalog: ProviderModelCatalog
  codexModels?: Array<{ id: string; displayName: string; supportedEfforts?: string[] }>
}): ImplementerChoice[] {
  const claude: ImplementerChoice[] = input.catalog.groups
    .filter(group => group.ready && IMPLEMENTER_PROVIDERS.includes(group.providerId))
    .flatMap(group =>
      group.options.map(option => ({
        runtime: 'claude' as const,
        providerId: group.providerId,
        modelId: option.modelId,
        label: option.label,
        providerLabel: group.providerLabel,
        ...(option.supportedEfforts?.length ? { supportedEfforts: option.supportedEfforts } : {}),
      })),
    )
  const codex: ImplementerChoice[] = (input.codexModels ?? []).map(model => ({
    runtime: 'codex' as const,
    modelId: model.id,
    label: model.displayName,
    providerLabel: 'Codex',
    ...(model.supportedEfforts?.length ? { supportedEfforts: model.supportedEfforts } : {}),
  }))
  return [...claude, ...codex]
}

/**
 * The effort picked alongside the implementer, validated against the levels
 * that model actually declared. Anything else — including a level meant for a
 * different model — is discarded, not guessed.
 */
export function chosenImplementerEffort(
  choice: ImplementerChoice,
  value: unknown,
): string | undefined {
  if (typeof value !== 'string' || !value) return undefined
  return choice.supportedEfforts?.includes(value) ? value : undefined
}

/** Anything other than a real pick means the plan stays unimplemented. */
export function chosenImplementer(
  choices: ImplementerChoice[],
  response: { choice?: string; option?: number },
): ImplementerChoice | undefined {
  if (response.choice === 'deny') return undefined
  const index = response.option
  if (typeof index !== 'number' || !Number.isInteger(index)) return undefined
  return choices[index]
}
