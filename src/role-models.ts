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
import type { KiroDiscoveryIssue, KiroModelInfo } from './kiro-discovery.js'
import type { AntigravityDiscoveryIssue, AntigravityModelInfo } from './antigravity-discovery.js'
import type { ClaudeCodeDiscoveryIssue, ClaudeCodeModelInfo } from './claude-code-discovery.js'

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

export type ProviderId = ClaudeProviderProfile['id'] | 'claude-code'

export const ROLE_IDS = [
  'brain',
  'participant',
  'brain-fallback',
  'implementer',
  'reviewer',
] as const

export type RoleId = (typeof ROLE_IDS)[number]
export type RoleRuntime = 'claude' | 'codex' | 'kiro' | 'antigravity'

/**
 * The only role policy used by model selection. Execution branches deliberately
 * stay outside this module: changing a role here changes what can be selected,
 * never how a selected runtime executes.
 */
export const ROLE_MATRIX: Record<RoleRuntime, Record<RoleId, boolean>> = {
  claude: {
    brain: true,
    participant: true,
    'brain-fallback': true,
    implementer: true,
    reviewer: true,
  },
  codex: {
    brain: true,
    participant: true,
    'brain-fallback': true,
    implementer: true,
    reviewer: true,
  },
  kiro: {
    brain: true,
    participant: true,
    'brain-fallback': false,
    implementer: true,
    reviewer: true,
  },
  antigravity: {
    brain: true,
    participant: true,
    'brain-fallback': false,
    implementer: true,
    reviewer: true,
  },
}

const ROLE_LABELS: Record<RoleId, string> = {
  brain: 'cérebro',
  participant: 'participante de consulta',
  'brain-fallback': 'fallback do cérebro',
  implementer: 'implementador',
  reviewer: 'revisor',
}

const RUNTIME_LABELS: Record<RoleRuntime, string> = {
  claude: 'Claude',
  codex: 'Codex',
  kiro: 'Kiro',
  antigravity: 'Antigravity',
}

export type RoleSelectionErrorCode =
  | 'role-disabled'
  | 'provider-unknown'
  | 'runtime-mismatch'
  | 'model-unknown'
  | 'model-ambiguous'

/** Named, safe-to-present selection failure produced by the role matrix. */
export class RoleSelectionError extends Error {
  readonly code: RoleSelectionErrorCode
  readonly roleId: RoleId
  readonly runtime: RoleRuntime

  constructor(code: RoleSelectionErrorCode, roleId: RoleId, runtime: RoleRuntime, message: string) {
    super(message)
    this.name = 'RoleSelectionError'
    this.code = code
    this.roleId = roleId
    this.runtime = runtime
  }
}

export type RoleCodexModel = {
  id: string
  displayName?: string
  isDefault?: boolean
  supportedEfforts?: string[]
}

export type RoleSelectionInput = {
  runtime: RoleRuntime
  modelId: string
  /** Required when two providers in one runtime may expose the same id. */
  providerId?: string
}

export type RoleModelOption = ProviderModelOption & {
  runtime: RoleRuntime
  providerLabel: string
}

export type LocalModelEntry = {
  id: string
  label: string
}

export type ModelOriginSource = 'sdk' | 'gateway' | 'local' | 'kiro' | 'codex' | 'antigravity' | 'claude-code'

export type ProviderModelOption = {
  /** Kiro is a runtime, not one of the isolated Claude profiles. */
  providerId: string
  modelId: string
  label: string
  resolvedModel?: string
  source: ModelOriginSource
  /** Preserved for the runtime that announces a preferred/default model. */
  isDefault?: boolean
  /**
   * The levels this model declares. Empty when it declares none — a locally
   * registered OmniRoute model has no catalog to declare anything, so its
   * selector offers nothing rather than levels the route may ignore.
   */
  supportedEfforts?: string[]
}

export type ProviderModelGroupIssue =
  | ProviderProfileIssue
  | 'invalid-models-file'
  | 'codex-checking'
  | 'codex-unavailable'
  | 'codex-models-empty'
  | KiroDiscoveryIssue
  | AntigravityDiscoveryIssue
  | ClaudeCodeDiscoveryIssue

export type ProviderModelGroup = {
  providerId: string
  providerLabel: string
  role: ClaudeProviderProfile['role'] | 'codex' | 'kiro' | 'antigravity' | 'claude-code'
  /** Roles enabled for this runtime, published for role-aware UI projections. */
  roles?: RoleId[]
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

export type KiroModelCatalogInput = {
  ready: boolean
  models: KiroModelInfo[]
  issue?: KiroDiscoveryIssue
}

export type AntigravityModelCatalogInput = {
  ready: boolean
  models: AntigravityModelInfo[]
  issue?: AntigravityDiscoveryIssue
}

export type ClaudeCodeModelCatalogInput = {
  ready: boolean
  models: ClaudeCodeModelInfo[]
  issue?: ClaudeCodeDiscoveryIssue
}

export type CodexModelCatalogInput = {
  ready: boolean
  models: RoleCodexModel[]
  issue?: 'codex-checking' | 'codex-unavailable' | 'codex-models-empty'
}

export function rolesForRuntime(runtime: RoleRuntime): RoleId[] {
  return ROLE_IDS.filter(role => ROLE_MATRIX[runtime][role])
}

/** Returns the runtime owning a provider id, or undefined for untrusted input. */
export function runtimeForProviderId(providerId: string): RoleRuntime | undefined {
  if (providerId === 'codex') return 'codex'
  if (providerId === 'kiro') return 'kiro'
  if (providerId === 'antigravity') return 'antigravity'
  if (providerId === 'primary' || providerId === 'implementer') return 'claude'
  if (providerId === 'claude-code') return 'claude'
  return undefined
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

function codexOptions(models: readonly RoleCodexModel[]): ProviderModelOption[] {
  return models.flatMap(model => {
    const modelId = model.id.trim()
    if (!modelId) return []
    const supportedEfforts = model.supportedEfforts
      ?.map(level => level.trim())
      .filter(Boolean)
    return [{
      providerId: 'codex',
      modelId,
      label: model.displayName?.trim() || modelId,
      source: 'codex' as const,
      ...(model.isDefault ? { isDefault: true } : {}),
      ...(supportedEfforts?.length ? { supportedEfforts: [...new Set(supportedEfforts)] } : {}),
    }]
  })
}

export function buildProviderModelCatalog(input: {
  profiles: ClaudeProviderProfiles
  statuses: ProviderProfileStatuses
  primaryModels: ModelInfo[] | undefined
  localModels: LocalModelEntry[]
  localModelsIssue?: 'invalid-models-file'
  kiro?: KiroModelCatalogInput
  antigravity?: AntigravityModelCatalogInput
  claudeCode?: ClaudeCodeModelCatalogInput
  codex?: CodexModelCatalogInput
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
  const groups: ProviderModelGroup[] = [
      {
        providerId: 'primary',
        providerLabel: input.profiles.primary.label,
        role: input.profiles.primary.role,
        roles: rolesForRuntime('claude'),
        ready: primaryStatus.ready,
        ...(primaryStatus.issue ? { issue: primaryStatus.issue } : {}),
        options: sdkOptions('primary', input.primaryModels),
      },
      {
        providerId: 'implementer',
        providerLabel: input.profiles.implementer.label,
        role: input.profiles.implementer.role,
        roles: rolesForRuntime('claude'),
        ready: implementerStatus.ready,
        ...(implementerStatus.issue
          ? { issue: implementerStatus.issue }
          : input.localModelsIssue
            ? { issue: input.localModelsIssue }
            : {}),
        options: localOptions,
      },
  ]
  if (input.kiro) {
    const kiroOptions: ProviderModelOption[] = input.kiro.models.map(model => ({
      providerId: 'kiro',
      modelId: model.id,
      label: model.displayName || model.id,
      source: 'kiro',
      ...(model.supportedEfforts?.length ? { supportedEfforts: [...model.supportedEfforts] } : {}),
    }))
    groups.push({
      providerId: 'kiro',
      providerLabel: 'Kiro',
      role: 'kiro',
      roles: rolesForRuntime('kiro'),
      ready: input.kiro.ready && kiroOptions.length > 0,
      ...(input.kiro.issue
        ? { issue: input.kiro.issue }
        : !kiroOptions.length
          ? { issue: 'kiro-models-empty' as const }
          : {}),
      options: kiroOptions,
    })
  }
  if (input.antigravity) {
    const antigravityOptions: ProviderModelOption[] = input.antigravity.models.map(model => ({
      providerId: 'antigravity',
      modelId: model.id,
      label: model.displayName || model.id,
      source: 'antigravity',
      supportedEfforts: [],
    }))
    groups.push({
      providerId: 'antigravity',
      providerLabel: 'Antigravity',
      role: 'antigravity',
      roles: rolesForRuntime('antigravity'),
      ready: input.antigravity.ready && antigravityOptions.length > 0,
      ...(input.antigravity.issue
        ? { issue: input.antigravity.issue }
        : !antigravityOptions.length
          ? { issue: 'antigravity-models-empty' as const }
          : {}),
      options: antigravityOptions,
    })
  }
  if (input.claudeCode) {
    const claudeCodeOptions: ProviderModelOption[] = input.claudeCode.models.map(model => ({
      providerId: 'claude-code',
      modelId: model.id,
      label: model.displayName || model.id,
      source: 'claude-code',
      ...(model.supportedEfforts?.length ? { supportedEfforts: [...model.supportedEfforts] } : {}),
    }))
    groups.push({
      providerId: 'claude-code',
      providerLabel: 'Claude Code',
      role: 'claude-code',
      // The CLI transport owns the implementer/reviewer loop. The ACP adapter
      // remains available only through its explicit compatibility seam.
      roles: ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer'],
      ready: input.claudeCode.ready && claudeCodeOptions.length > 0,
      ...(input.claudeCode.issue
        ? { issue: input.claudeCode.issue }
        : !claudeCodeOptions.length
          ? { issue: 'claude-code-models-empty' as const }
          : {}),
      options: claudeCodeOptions,
    })
  }
  if (input.codex) {
    const codexOptionsForCatalog = codexOptions(input.codex.models)
    groups.push({
      providerId: 'codex',
      providerLabel: 'Codex',
      role: 'codex',
      roles: rolesForRuntime('codex'),
      ready: input.codex.ready && codexOptionsForCatalog.length > 0,
      ...(input.codex.issue
        ? { issue: input.codex.issue }
        : !codexOptionsForCatalog.length
          ? { issue: 'codex-models-empty' as const }
          : {}),
      options: codexOptionsForCatalog,
    })
  }
  return {
    groups,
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
  if (!group.options.length) {
    throw new Error(
      `Modelo desconhecido para ${group.providerLabel}: ${selection.modelId || '(vazio)'} (catálogo ainda não carregado).`,
    )
  }
  const query = selection.modelId.trim()
  let option = group.options.find(entry => entry.modelId === query)
  if (!option && query) {
    const lowerQuery = query.toLowerCase()
    option = group.options.find(entry => entry.modelId.toLowerCase() === lowerQuery)
    if (!option) {
      const aliasMatches = group.options.filter(entry => {
        const matchesResolved = entry.resolvedModel?.toLowerCase() === lowerQuery
        const matchesLabel = entry.label.toLowerCase() === lowerQuery
        return matchesResolved || matchesLabel
      })
      if (aliasMatches.length === 1) {
        option = aliasMatches[0]
      }
    }
  }
  if (!option) {
    const available = group.options.map(entry => entry.modelId).join(', ')
    throw new Error(
      `Modelo desconhecido para ${group.providerLabel}: ${selection.modelId || '(vazio)'}. Disponíveis: ${available || '(nenhum)'}.`,
    )
  }
  return option
}

export type RoleModelCatalogInput = {
  catalog: ProviderModelCatalog
  codexModels?: readonly RoleCodexModel[]
}

function disabledRoleError(roleId: RoleId, runtime: RoleRuntime): RoleSelectionError {
  const enabled = rolesForRuntime(runtime).map(role => ROLE_LABELS[role]).join(', ') || 'nenhum'
  return new RoleSelectionError(
    'role-disabled',
    roleId,
    runtime,
    `O runtime ${RUNTIME_LABELS[runtime]} não está habilitado para o papel ${ROLE_LABELS[roleId]}. ` +
      `Papéis habilitados para este runtime: ${enabled}.`,
  )
}

function roleModelError(
  code: Extract<RoleSelectionErrorCode, 'provider-unknown' | 'runtime-mismatch' | 'model-unknown' | 'model-ambiguous'>,
  roleId: RoleId,
  runtime: RoleRuntime,
  message: string,
): RoleSelectionError {
  return new RoleSelectionError(code, roleId, runtime, message)
}

function roleOptionMatches(option: RoleModelOption, query: string): boolean {
  if (option.modelId === query) return true
  const lowerQuery = query.toLowerCase()
  return option.modelId.toLowerCase() === lowerQuery ||
    option.resolvedModel?.toLowerCase() === lowerQuery ||
    option.label.toLowerCase() === lowerQuery
}

/**
 * Returns the models the requested role may select. The result is deliberately
 * flat so implementer choices and HTTP validation consume the exact same
 * projection; callers can regroup it by `providerLabel` for presentation.
 */
export function listModelsForRole(
  roleId: RoleId,
  input: RoleModelCatalogInput,
): RoleModelOption[] {
  const options: RoleModelOption[] = []
  for (const group of input.catalog.groups) {
    const runtime = runtimeForProviderId(group.providerId)
    if (!runtime || !ROLE_MATRIX[runtime][roleId] || !group.ready) continue
    if (group.roles && !group.roles.includes(roleId)) continue
    for (const option of group.options) {
      options.push({
        ...option,
        runtime,
        providerLabel: group.providerLabel,
      })
    }
  }
  const catalogHasCodex = input.catalog.groups.some(group => group.providerId === 'codex')
  // The separate snapshot is retained only for older in-memory callers. A
  // server-published Codex group is authoritative and must never be duplicated
  // by a stale discovery snapshot.
  if (ROLE_MATRIX.codex[roleId] && !catalogHasCodex) {
    for (const model of input.codexModels ?? []) {
      const modelId = model.id.trim()
      if (!modelId) continue
      const supportedEfforts = model.supportedEfforts?.filter(level => Boolean(level.trim()))
      options.push({
        providerId: 'codex',
        modelId,
        label: model.displayName?.trim() || modelId,
        providerLabel: 'Codex',
        source: 'codex',
        ...(supportedEfforts?.length ? { supportedEfforts: [...new Set(supportedEfforts)] } : {}),
        runtime: 'codex',
      })
    }
  }
  return options
}

/**
 * Resolves and authorizes one selection before an executor is started.
 * `providerId` remains optional for callers that have a globally unique model;
 * the HTTP boundary supplies it because Claude profiles may share an id.
 */
export function resolveRoleSelection(
  roleId: RoleId,
  selection: RoleSelectionInput,
  input: RoleModelCatalogInput,
): RoleModelOption {
  if (!ROLE_MATRIX[selection.runtime][roleId]) {
    throw disabledRoleError(roleId, selection.runtime)
  }

  const providerId = selection.providerId?.trim() || undefined
  const providerRuntime = providerId ? runtimeForProviderId(providerId) : undefined
  if (providerId && !providerRuntime) {
    throw roleModelError('provider-unknown', roleId, selection.runtime, `Provedor desconhecido: ${providerId}.`)
  }
  if (providerRuntime && providerRuntime !== selection.runtime) {
    if (!ROLE_MATRIX[providerRuntime][roleId]) throw disabledRoleError(roleId, providerRuntime)
    throw roleModelError(
      'runtime-mismatch',
      roleId,
      selection.runtime,
      `A seleção do papel ${ROLE_LABELS[roleId]} mistura o runtime ${RUNTIME_LABELS[selection.runtime]} ` +
        `com o provedor ${providerId} (${RUNTIME_LABELS[providerRuntime]}).`,
    )
  }

  const group = providerId
    ? input.catalog.groups.find(entry => entry.providerId === providerId)
    : undefined
  if (providerId && providerId !== 'codex' && !group) {
    throw roleModelError('provider-unknown', roleId, selection.runtime, `Provedor desconhecido: ${providerId}.`)
  }
  const candidates = listModelsForRole(roleId, input).filter(option =>
    option.runtime === selection.runtime && (!providerId || option.providerId === providerId),
  )
  const query = selection.modelId.trim()
  const matches = query ? candidates.filter(option => roleOptionMatches(option, query)) : []
  if (matches.length > 1) {
    throw roleModelError(
      'model-ambiguous',
      roleId,
      selection.runtime,
      `O modelo ${selection.modelId || '(vazio)'} é ambíguo para o papel ${ROLE_LABELS[roleId]}; informe o provedor.`,
    )
  }
  const [selected] = matches
  if (selected) return selected

  const providerLabel = group?.providerLabel ?? RUNTIME_LABELS[selection.runtime]
  const available = candidates.map(option => option.modelId).join(', ')
  if (selection.runtime === 'codex') {
    throw roleModelError(
      'model-unknown',
      roleId,
      selection.runtime,
      'Modelo do Codex inválido.',
    )
  }
  const detail = available
    ? ` Disponíveis: ${available}.`
    : ' (catálogo ainda não carregado).'
  throw roleModelError(
    'model-unknown',
    roleId,
    selection.runtime,
    `Modelo desconhecido para ${providerLabel}: ${selection.modelId || '(vazio)'}.${detail}`,
  )
}

/**
 * Who may receive an agreed plan. ACP runtimes are explicit in the implementer
 * choice and execute through their own adapters; neither is an implicit
 * fallback.
 */
const IMPLEMENTER_PROVIDERS = new Set<ProviderId>(['primary', 'implementer', 'claude-code'])

function isImplementerProvider(providerId: string): providerId is ProviderId {
  return IMPLEMENTER_PROVIDERS.has(providerId as ProviderId)
}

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
  | {
      runtime: 'kiro'
      providerId: 'kiro'
      modelId: string
      label: string
      providerLabel: string
      /** Levels the model declares; empty when it declares none. */
      supportedEfforts?: string[]
    }
  | {
      runtime: 'antigravity'
      providerId: 'antigravity'
      modelId: string
      label: string
      providerLabel: string
      /** Levels the model declares; empty when it declares none. */
      supportedEfforts?: string[]
    }

/**
 * The aggregate implementer catalog for presentation only: Claude SDK groups,
 * Codex app-server models and discovered ACP models, each qualified by runtime
 * so a same-named model id can never be conflated.
 */
export function buildImplementerChoices(input: RoleModelCatalogInput): ImplementerChoice[] {
  return listModelsForRole('implementer', input).flatMap((option): ImplementerChoice[] => {
    if (option.runtime === 'codex') {
      return [{
        runtime: 'codex' as const,
        modelId: option.modelId,
        label: option.label,
        providerLabel: option.providerLabel,
        ...(option.supportedEfforts?.length ? { supportedEfforts: option.supportedEfforts } : {}),
      }]
    }
    if (option.runtime === 'kiro') {
      return [{
        runtime: 'kiro' as const,
        providerId: 'kiro' as const,
        modelId: option.modelId,
        label: option.label,
        providerLabel: option.providerLabel,
        ...(option.supportedEfforts?.length ? { supportedEfforts: option.supportedEfforts } : {}),
      }]
    }
    if (option.runtime === 'antigravity') {
      return [{
        runtime: 'antigravity' as const,
        providerId: 'antigravity' as const,
        modelId: option.modelId,
        label: option.label,
        providerLabel: option.providerLabel,
        ...(option.supportedEfforts?.length ? { supportedEfforts: option.supportedEfforts } : {}),
      }]
    }
    if (!isImplementerProvider(option.providerId)) return []
    return [{
      runtime: 'claude' as const,
      providerId: option.providerId,
      modelId: option.modelId,
      label: option.label,
      providerLabel: option.providerLabel,
      ...(option.supportedEfforts?.length ? { supportedEfforts: option.supportedEfforts } : {}),
    }]
  })
}

/** Compatibility name kept for existing callers while the role projection is adopted. */
export function implementerChoices(input: RoleModelCatalogInput): ImplementerChoice[] {
  return buildImplementerChoices(input)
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
