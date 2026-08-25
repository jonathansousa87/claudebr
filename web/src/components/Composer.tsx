import { useEffect, useMemo, useRef, useState } from 'react'
import {
  effortKey,
  parseIdentity,
  preferredEffort,
  providerLabelOf,
  selectorOptions,
  supportedEffortsFor,
  EFFORT_LABELS,
  type CodexModel,
  type ProviderCatalog,
} from '@/lib/models'
import { formatFileSize } from '@/lib/format'
import { TaskCostBanner, type TaskCostEvent } from './cards'

export type TaskCostState =
  | { kind: 'hidden' }
  | { kind: 'unavailable' }
  | { kind: 'shown'; event: Record<string, any> }
import type { LibrarySelection } from './PromptLibrary'

export type Mode = 'chat' | 'planning' | 'consensus'

export const MAX_PARTICIPANTS = 4

export type ParticipantSeat = {
  model: string
  effort: string
  access: 'repo' | 'opinion'
}

type LocalAttachment = {
  id: string
  file: File
  mediaType: string
  previewUrl?: string
}

const SUPPORTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const IMAGE_TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_PDF_BYTES = 20 * 1024 * 1024
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const MAX_ATTACHMENTS = 10
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'jsonl', 'yaml', 'yml', 'xml', 'csv', 'tsv',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'kt', 'kts', 'go', 'rs',
  'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'rb', 'swift', 'scala', 'sh', 'bash', 'zsh',
  'ps1', 'bat', 'cmd', 'sql', 'html', 'htm', 'css', 'scss', 'less', 'vue', 'svelte',
  'toml', 'ini', 'cfg', 'conf', 'properties', 'gradle', 'graphql', 'gql', 'proto',
  'log', 'diff', 'patch', 'env', 'gitignore', 'dockerignore', 'editorconfig',
])

/** Validação de anexos — portada de `addFiles` em `web/app.js`. */
function mediaTypeOf(file: File): string | undefined {
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (SUPPORTED_IMAGE_TYPES.has(file.type)) return file.type
  const imageType = extension ? IMAGE_TYPE_BY_EXTENSION[extension] : undefined
  if (imageType) return imageType
  if (file.type === 'application/pdf' || extension === 'pdf') return 'application/pdf'
  if (file.type.startsWith('text/') || (extension ? TEXT_EXTENSIONS.has(extension) : false))
    return 'text/plain'
  return undefined
}

export function validateFile(file: File, attachmentCount: number): { mediaType?: string; error?: string } {
  if (attachmentCount >= MAX_ATTACHMENTS) {
    return { error: `Você pode anexar no máximo ${MAX_ATTACHMENTS} arquivos por mensagem.` }
  }
  const mediaType = mediaTypeOf(file)
  if (!mediaType) {
    return {
      error: `${file.name || 'O arquivo'} não é uma imagem, PDF ou arquivo de texto/código suportado.`,
    }
  }
  const maxBytes =
    mediaType === 'application/pdf'
      ? MAX_PDF_BYTES
      : mediaType === 'text/plain'
        ? MAX_TEXT_BYTES
        : MAX_IMAGE_BYTES
  if (!file.size || file.size > maxBytes) {
    return {
      error: `${file.name || 'O arquivo'} deve ter no máximo ${maxBytes / 1024 / 1024} MB.`,
    }
  }
  return { mediaType }
}

export function fileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      const result = String(reader.result)
      const separator = result.indexOf(',')
      if (separator < 0) reject(new Error(`Não foi possível ler ${file.name}.`))
      else resolve(result.slice(separator + 1))
    })
    reader.addEventListener('error', () => reject(new Error(`Não foi possível ler ${file.name}.`)))
    reader.readAsDataURL(file)
  })
}

const PERMISSION_MODE_LABELS: Record<string, string> = {
  default: '⏵ Manual',
  acceptEdits: '⏵⏵ Aceitar edições',
  plan: '⏸ Só planejar (SDK)',
  auto: '⏵⏵ Automático',
}

export type TurnPayload = {
  prompt: string
  instructions: Array<{ title: string; prompt: string }>
  instructionTitles: string[]
  skills: string[]
  providerId: string
  modelId: string
  permissionMode: string
  mode: Mode
  /** Regra de compatibilidade do contrato: convive até a tarefa B4. */
  consensus: boolean
  groundPlanProof: boolean
  effort: string
  implementationReviewer: string
  participants: Array<{ providerId: string; modelId: string; effort?: string; access: 'repo' | 'opinion' }>
  attachments: Array<{ name: string; mediaType: string; data: string }>
  attachmentViews: Array<{ name: string; mediaType: string; previewUrl?: string }>
}

type Props = {
  busy: boolean
  codexAvailable: boolean
  catalog: ProviderCatalog
  models: Array<{ value: string; displayName?: string }>
  codexModels: CodexModel[]
  selectedModelValue: string
  effort: string
  permissionMode: string
  mode: Mode
  groundProof: 'off' | 'on'
  libraryOpen: boolean
  librarySelection: LibrarySelection
  taskCost: TaskCostState
  onToggleLibrary: () => void
  onLibrarySelectionChange: (next: LibrarySelection) => void
  onModelChange: (value: string) => void
  onEffortChange: (level: string) => void
  onPermissionModeChange: (mode: string) => void
  onModeChange: (mode: Mode) => void
  onGroundProofChange: (value: 'off' | 'on') => void
  onSubmit: (payload: TurnPayload) => Promise<void>
  onStop: () => Promise<void>
  onError: (message: string) => void
}

/**
 * O composer inteiro — portado de `web/index.html` + handlers em `web/app.js`.
 */
export function Composer(props: Props) {
  const {
    busy,
    codexAvailable,
    catalog,
    models,
    codexModels,
    selectedModelValue,
    effort,
    permissionMode,
    mode,
    groundProof,
    libraryOpen,
  } = props

  const [prompt, setPrompt] = useState('')
  const [attachments, setAttachments] = useState<LocalAttachment[]>([])
  const [seats, setSeats] = useState<ParticipantSeat[]>([])
  const [implementationReviewer, setImplementationReviewer] = useState(
    () => localStorage.getItem('claudebr:implementation-reviewer') ?? '',
  )
  const [dragging, setDragging] = useState(false)
  const [reviewerOptions, setReviewerOptions] = useState<CodexModel[]>(codexModels)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const seatsInitialized = useRef(false)

  // Assentos guardados sobrevivem à recarga.
  useEffect(() => {
    if (seatsInitialized.current) return
    seatsInitialized.current = true
    try {
      const saved = localStorage.getItem('claudebr:participants')
      if (saved && !seats.length) {
        const list = JSON.parse(saved)
        if (Array.isArray(list)) setSeats(list.slice(0, MAX_PARTICIPANTS))
      }
    } catch {
      // registro corrompido: começa vazio
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => setReviewerOptions(codexModels), [codexModels])

  function persistSeats(next: ParticipantSeat[]) {
    localStorage.setItem('claudebr:participants', JSON.stringify(next))
  }

  function updateSeats(next: ParticipantSeat[]) {
    setSeats(next)
    persistSeats(next)
  }

  const options = useMemo(() => selectorOptions(catalog, models, codexModels), [catalog, models, codexModels])
  const identity = useMemo(() => parseIdentity(selectedModelValue), [selectedModelValue])
  const enabled = !busy && codexAvailable && mode !== 'chat'

  function addFiles(files: Iterable<File>) {
    setAttachments(current => {
      const next = [...current]
      const errors: string[] = []
      for (const file of files) {
        const { mediaType, error } = validateFile(file, next.length)
        if (error) {
          errors.push(error)
          continue
        }
        next.push({
          id: crypto.randomUUID(),
          file,
          mediaType: mediaType!,
          previewUrl: SUPPORTED_IMAGE_TYPES.has(mediaType!) ? URL.createObjectURL(file) : undefined,
        })
      }
      for (const message of errors) queueMicrotask(() => props.onError(message))
      return next
    })
  }

  async function submit(submitEvent?: React.FormEvent) {
    submitEvent?.preventDefault()
    const text = prompt.trim()
    const sentAttachments = attachments
    const instructions = props.librarySelection.templates
    const skills = props.librarySelection.skills.map(skill => skill.id)
    if (!text && !sentAttachments.length) return

    const payloadAttachments = await Promise.all(
      sentAttachments.map(async attachment => ({
        name: attachment.file.name,
        mediaType: attachment.mediaType,
        data: await fileAsBase64(attachment.file),
      })),
    )

    const payload: TurnPayload = {
      prompt: text,
      instructions: instructions.map(instruction => ({ title: instruction.title, prompt: instruction.prompt })),
      instructionTitles: instructions.map(instruction => instruction.title),
      skills,
      providerId: identity.providerId,
      modelId: identity.modelId,
      permissionMode,
      mode,
      consensus: mode !== 'chat',
      groundPlanProof: groundProof === 'on',
      effort,
      implementationReviewer,
      participants: seats
        .filter(seat => seat.model)
        .map(seat => {
          const seatIdentity = parseIdentity(seat.model)
          return {
            ...seatIdentity,
            ...(seat.effort ? { effort: seat.effort } : {}),
            access: seat.access || 'opinion',
          }
        }),
      attachments: payloadAttachments,
      attachmentViews: sentAttachments.map(attachment => ({
        name: attachment.file.name,
        mediaType: attachment.mediaType,
        previewUrl: attachment.previewUrl,
      })),
    }

    setPrompt('')
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
    setAttachments(current => {
      for (const attachment of current) {
        if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
      }
      return []
    })
    await props.onSubmit(payload)
  }

  function renderModelSelect(
    value: string,
    onChange: (value: string) => void,
    id: string,
    disabled: boolean,
  ) {
    return (
      <select id={id} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
        <option value="">Padrão do settings.json</option>
        {options.map(({ group, options: groupOptions }) =>
          groupOptions.length === 0 ? null : (
            <optgroup
              key={`${group.providerId}:${group.providerLabel}`}
              label={
                group.ready === false
                  ? `${group.providerLabel} — indisponível (${group.issue ?? 'sem configuração'})`
                  : group.providerLabel
              }
              disabled={group.ready === false}
            >
              {groupOptions.map(option => (
                <option
                  key={option.modelId}
                  value={`${option.providerId}\u001f${option.modelId}`}
                  title={`${group.providerLabel} · ${option.modelId}${option.resolvedModel ? ` → ${option.resolvedModel}` : ''}`}
                >
                  {option.label || option.modelId}
                </option>
              ))}
            </optgroup>
          ),
        )}
      </select>
    )
  }

  const showParticipants = mode !== 'chat'
  const showGroundProof = mode !== 'chat'
  const showReviewer = mode !== 'chat' && mode !== 'planning'

  return (
    <footer className="composer-wrap">
      <TaskCostBanner
        event={props.taskCost.kind === 'shown' ? (props.taskCost.event as unknown as TaskCostEvent) : undefined}
        unavailable={props.taskCost.kind === 'unavailable'}
      />
      <form
        className={`composer${dragging ? ' dragging' : ''}`}
        id="composer"
        onSubmit={event => void submit(event)}
        onDragOver={event => {
          if (![...(event.dataTransfer?.items ?? [])].some(item => item.kind === 'file')) return
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={event => {
          if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) setDragging(false)
        }}
        onDrop={event => {
          event.preventDefault()
          setDragging(false)
          addFiles([...(event.dataTransfer?.files ?? [])])
        }}
      >
        {props.librarySelection.templates.length > 0 && (
          <div className="instruction-list" id="instruction-list">
            {props.librarySelection.templates.map(template => (
              <InstructionChip
                key={template.title}
                title={template.title}
                onRemove={() =>
                  props.onLibrarySelectionChange({
                    ...props.librarySelection,
                    templates: props.librarySelection.templates.filter(item => item !== template),
                  })
                }
              />
            ))}
            {props.librarySelection.skills.map(skill => (
              <div className="instruction-chip skill-chip" key={skill.id}>
                <span>
                  <small>{skill.stageLabel}</small> <strong>{skill.title}</strong>
                </span>
                <button
                  type="button"
                  aria-label={`Remover skill ${skill.title}`}
                  onClick={() =>
                    props.onLibrarySelectionChange({
                      ...props.librarySelection,
                      skills: props.librarySelection.skills.filter(item => item.id !== skill.id),
                    })
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <div className={`attachment-list${attachments.length ? '' : ' hidden'}`} id="attachment-list">
          {attachments.map(attachment => (
            <div className="attachment-item" key={attachment.id}>
              {attachment.previewUrl ? (
                <img src={attachment.previewUrl} alt={attachment.file.name || 'Prévia da imagem'} />
              ) : (
                <span className="attachment-file-icon">
                  {attachment.mediaType === 'application/pdf' ? 'PDF' : '</>'}
                </span>
              )}
              <span>
                <strong>{attachment.file.name || 'Imagem colada'}</strong>
                <small>{formatFileSize(attachment.file.size)}</small>
              </span>
              <button
                type="button"
                aria-label={`Remover ${attachment.file.name || 'imagem'}`}
                onClick={() =>
                  setAttachments(current =>
                    current.filter(candidate => {
                      if (candidate.id === attachment.id && candidate.previewUrl)
                        URL.revokeObjectURL(candidate.previewUrl)
                      return candidate.id !== attachment.id
                    }),
                  )
                }
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <div className="composer-input-row">
          <label className="sr-only" htmlFor="prompt">
            Mensagem ou instrução técnica
          </label>
          <textarea
            id="prompt"
            ref={textareaRef}
            rows={1}
            placeholder="Instrua o Consenso ou digite / para ver comandos…"
            autoComplete="off"
            value={prompt}
            onChange={event => {
              setPrompt(event.target.value)
              event.target.style.height = 'auto'
              event.target.style.height = `${Math.min(event.target.scrollHeight, 180)}px`
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                void submit()
              }
            }}
            onPaste={event => {
              const images = [...(event.clipboardData?.files ?? [])].filter(file =>
                file.type.startsWith('image/'),
              )
              if (!images.length) return
              event.preventDefault()
              addFiles(images)
            }}
          />
        </div>

        <div className="composer-controls-bar">
          <div className="composer-controls">
            <label className="composer-field composer-model">
              <span>Modelo</span>
              {renderModelSelect(selectedModelValue, props.onModelChange, 'model-select', busy)}
            </label>

            <label className="composer-field composer-mode">
              <span>Permissão</span>
              {/* O servidor lê o value; só o rótulo de plan muda para desfazer a colisão com Planejamento. */}
              <select
                id="permission-mode-select"
                value={permissionMode}
                onChange={event => props.onPermissionModeChange(event.target.value)}
              >
                <option value="default">⏵ Manual</option>
                <option value="acceptEdits">⏵⏵ Aceitar edições</option>
                <option value="plan">⏸ Só planejar (SDK)</option>
                <option value="auto">⏵⏵ Automático</option>
              </select>
            </label>

            <label className="composer-field composer-effort">
              <span>Esforço</span>
              <select
                id="effort-select"
                value={effort}
                onChange={event => props.onEffortChange(event.target.value)}
              >
                {!identity.modelId ? (
                  <option value="">Não configurável</option>
                ) : supportedEffortsFor(catalog, codexModels, identity).length === 0 ? (
                  <option value="">Não configurável</option>
                ) : (
                  supportedEffortsFor(catalog, codexModels, identity).map(level => (
                    <option key={level} value={level}>
                      {EFFORT_LABELS[level] ?? level}
                    </option>
                  ))
                )}
              </select>
            </label>

            <label className="composer-field composer-mode-select">
              <span>Modo</span>
              <select
                id="mode-select"
                value={mode}
                disabled={busy || !codexAvailable}
                onChange={event => props.onModeChange(event.target.value as Mode)}
              >
                <option value="chat">Chat</option>
                <option value="planning">Planejamento</option>
                <option value="consensus">Consenso</option>
              </select>
            </label>

            {showGroundProof && (
              <label className="composer-field composer-consensus">
                <span>Prova do plano</span>
                <select
                  id="ground-proof-select"
                  value={groundProof}
                  disabled={busy}
                  onChange={event => props.onGroundProofChange(event.target.value as 'off' | 'on')}
                >
                  <option value="off">Não executar</option>
                  <option value="on">Executar antes de fechar</option>
                </select>
              </label>
            )}
          </div>

          <div className="composer-actions">
            <button
              className="attach-button prompt-library-button"
              id="prompt-library-button"
              type="button"
              aria-controls="prompt-library"
              aria-expanded={libraryOpen}
              title="Ações e Skills por etapa"
              onClick={props.onToggleLibrary}
            >
              <span className="btn-icon">✦</span>
              <span>Ações</span>
            </button>

            <button
              className="attach-button"
              id="attach-button"
              type="button"
              title="Anexar arquivos"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <span aria-hidden="true" className="btn-icon">
                ＋
              </span>
              <span className="attach-label">Arquivo</span>
            </button>
            <input
              className="hidden"
              id="file-input"
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,text/*,.md,.markdown,.json,.jsonl,.yaml,.yml,.xml,.csv,.tsv,.js,.mjs,.cjs,.ts,.tsx,.jsx,.py,.java,.kt,.kts,.go,.rs,.c,.h,.cpp,.hpp,.cs,.php,.rb,.swift,.scala,.sh,.bash,.zsh,.ps1,.bat,.cmd,.sql,.html,.htm,.css,.scss,.less,.vue,.svelte,.toml,.ini,.cfg,.conf,.properties,.gradle,.graphql,.gql,.proto,.log,.diff,.patch,.env"
              multiple
              onChange={() => {
                if (fileInputRef.current?.files) addFiles(fileInputRef.current.files)
                if (fileInputRef.current) fileInputRef.current.value = ''
              }}
            />

            <span className="composer-hint">
              Enter envia · Shift+Enter quebra linha ·{' '}
              <strong id="billing-hint">{`Cobrança: ${providerLabelOf(catalog, identity.providerId || 'primary')}`}</strong>
            </span>

            {busy ? (
              <button
                className="send-button stop-button"
                id="send-button"
                type="button"
                aria-label="Parar"
                onClick={event => {
                  event.preventDefault()
                  void props.onStop()
                }}
              >
                <span>Parar</span>
                <span aria-hidden="true" className="stop-icon">
                  ■
                </span>
              </button>
            ) : (
              <button className="send-button" id="send-button" type="submit" aria-label="Enviar">
                <span>Enviar</span>
                <span aria-hidden="true" className="send-icon">
                  ↑
                </span>
              </button>
            )}
          </div>
        </div>

        {showParticipants && (
          <fieldset className="composer-controls composer-review" id="participants-section">
            <legend>Quem debate o plano</legend>
            <div className="participant-list-container">
              <div className="participant-list" id="participant-list">
                {seats.map((seat, index) => (
                  <ParticipantRow
                    key={index}
                    seat={seat}
                    index={index}
                    options={options}
                    catalog={catalog}
                    codexModels={codexModels}
                    disabled={!enabled}
                    onChange={next => updateSeats(seats.map((item, itemIndex) => (itemIndex === index ? next : item)))}
                    onRemove={() => updateSeats(seats.filter((_, itemIndex) => itemIndex !== index))}
                  />
                ))}
              </div>
              <div className="participant-footer-bar">
                <button
                  className="participant-add-button"
                  id="add-participant-button"
                  type="button"
                  disabled={!enabled || seats.length >= MAX_PARTICIPANTS}
                  onClick={() =>
                    updateSeats([
                      ...seats,
                      { model: '', effort: '', access: seats.length === 0 ? 'repo' : 'opinion' },
                    ])
                  }
                >
                  <span>＋ Adicionar participante</span>
                </button>
                <p className="participant-role-hint">
                  Quem <strong>opina</strong> julga pelo texto que recebeu. Quem <strong>lê o código</strong> abre o
                  projeto — traz evidência melhor e custa mais.
                </p>
              </div>
            </div>
            {/* O revisor da implementação não debate: ele revisa depois. */}
            {showReviewer && (
              <div className="implementation-reviewer-row">
                <label className="composer-field composer-reviewer">
                  <span>Revisa o que foi implementado</span>
                  <select
                    id="implementation-reviewer-select"
                    value={implementationReviewer}
                    disabled={!enabled}
                    onChange={event => {
                      const value = event.target.value
                      setImplementationReviewer(value)
                      if (value) localStorage.setItem('claudebr:implementation-reviewer', value)
                      else localStorage.removeItem('claudebr:implementation-reviewer')
                    }}
                  >
                    <option value="">Nenhum</option>
                    {reviewerOptions.map(model => (
                      <option key={model.id} value={model.id}>
                        {model.displayName || model.id}
                        {model.isDefault ? ' · padrão' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </fieldset>
        )}
      </form>
    </footer>
  )
}

function InstructionChip({
  title,
  onRemove,
}: {
  title: string
  onRemove: () => void
}) {
  return (
    <div className="instruction-chip static">
      <span>
        <strong>{title}</strong>
      </span>
      <button type="button" aria-label={`Remover instrução ${title}`} onClick={onRemove}>
        ×
      </button>
    </div>
  )
}

function ParticipantRow({
  seat,
  index,
  options,
  catalog,
  codexModels,
  disabled,
  onChange,
  onRemove,
}: {
  seat: ParticipantSeat
  index: number
  options: ReturnType<typeof selectorOptions>
  catalog: ProviderCatalog
  codexModels: CodexModel[]
  disabled: boolean
  onChange: (next: ParticipantSeat) => void
  onRemove: () => void
}) {
  const identity = seat.model ? parseIdentity(seat.model) : null
  const supported = identity ? supportedEffortsFor(catalog, codexModels, identity) : []

  return (
    <div className="participant-row">
      <label className="composer-field composer-reviewer">
        <span>Modelo</span>
        <select
          className="participant-model-select"
          value={seat.model}
          disabled={disabled}
          onChange={event => {
            const model = event.target.value
            const seatIdentity = model ? parseIdentity(model) : null
            const levels = seatIdentity ? supportedEffortsFor(catalog, codexModels, seatIdentity) : []
            const savedLevel = seatIdentity ? localStorage.getItem(effortKey(seatIdentity.modelId)) : null
            onChange({
              ...seat,
              model,
              effort: seatIdentity && levels.length ? preferredEffort(levels, savedLevel) : '',
            })
          }}
        >
          <option value="">Nenhum</option>
          {options.map(({ group, options: groupOptions }) =>
            groupOptions.length === 0 ? null : (
              <optgroup
                key={`${group.providerId}:${group.providerLabel}`}
                label={
                  group.ready === false
                    ? `${group.providerLabel} — indisponível (${group.issue ?? 'sem configuração'})`
                    : group.providerLabel
                }
                disabled={group.ready === false}
              >
                {groupOptions.map(option => (
                  <option key={option.modelId} value={`${option.providerId}\u001f${option.modelId}`}>
                    {option.label || option.modelId}
                  </option>
                ))}
              </optgroup>
            ),
          )}
        </select>
      </label>

      <label className="composer-field composer-effort">
        <span>Esforço</span>
        <select
          className="participant-effort-select"
          value={seat.effort}
          disabled={disabled || !supported.length}
          onChange={event => {
            if (identity) localStorage.setItem(effortKey(identity.modelId), event.target.value)
            onChange({ ...seat, effort: event.target.value })
          }}
        >
          {!supported.length && <option value="">Não configurável</option>}
          {supported.map(level => (
            <option key={level} value={level}>
              {EFFORT_LABELS[level] ?? level}
            </option>
          ))}
        </select>
      </label>

      <label className="composer-field composer-role">
        <span>Papel</span>
        <select
          className="participant-role-select"
          value={seat.access}
          disabled={disabled}
          onChange={event => onChange({ ...seat, access: event.target.value as 'repo' | 'opinion' })}
        >
          <option value="repo">Lê o código</option>
          <option value="opinion">Opina</option>
        </select>
      </label>

      <button
        type="button"
        className="participant-remove-button"
        title="Remover participante"
        aria-label="Remover participante"
        disabled={disabled}
        onClick={onRemove}
      >
        <span aria-hidden="true">✕</span>
      </button>
      <span className="sr-only">{`Assento ${index + 1}`}</span>
    </div>
  )
}

export { PERMISSION_MODE_LABELS }
