import { useEffect, useMemo, useRef, useState } from 'react'
import { parseIdentity, providerLabelOf, type CodexModel, type ProviderCatalog } from '@/lib/models'
import { TaskCostBanner, type TaskCostEvent } from './cards'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { ModelPicker } from './composer/ModelPicker'
import { PermissionPicker } from './composer/PermissionPicker'
import { ParticipantsPopover } from './composer/ParticipantsPopover'
import { InstructionsAndAttachments } from './composer/InstructionsAndAttachments'
import { MAX_PARTICIPANTS, type ParticipantSeat } from './composer/types'
import {
  fileAsBase64,
  SUPPORTED_IMAGE_TYPES,
  validateFile,
  type LocalAttachment,
} from './composer/attachments'

export type TaskCostState =
  | { kind: 'hidden' }
  | { kind: 'unavailable' }
  | { kind: 'shown'; event: Record<string, any> }
import type { LibrarySelection } from './PromptLibrary'

export type Mode = 'chat' | 'planning' | 'consensus'

const MODES: Array<{ value: Mode; label: string }> = [
  { value: 'chat', label: 'Chat' },
  { value: 'planning', label: 'Planejamento' },
  { value: 'consensus', label: 'Consenso' },
]

export { MAX_PARTICIPANTS, type ParticipantSeat }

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
  onModeChange: (mode: Mode) => void
  seats: ParticipantSeat[]
  onSeatsChange: (next: ParticipantSeat[]) => void
  groundProof: 'off' | 'on'
  libraryOpen: boolean
  librarySelection: LibrarySelection
  taskCost: TaskCostState
  onToggleLibrary: () => void
  onLibrarySelectionChange: (next: LibrarySelection) => void
  onModelChange: (value: string) => void
  onEffortChange: (level: string) => void
  onPermissionModeChange: (mode: string) => void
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
  const [implementationReviewer, setImplementationReviewer] = useState(
    () => localStorage.getItem('claudebr:implementation-reviewer') ?? '',
  )
  const [dragging, setDragging] = useState(false)
  const [reviewerOptions, setReviewerOptions] = useState<CodexModel[]>(codexModels)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => setReviewerOptions(codexModels), [codexModels])

  const { seats } = props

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

  const showParticipants = mode !== 'chat'
  const showGroundProof = mode !== 'chat'
  const showReviewer = mode !== 'chat' && mode !== 'planning'

  return (
    <footer className="composer-wrap">
      {props.taskCost.kind === 'shown' && (
        <TaskCostBanner event={props.taskCost.event as unknown as TaskCostEvent} />
      )}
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
        <InstructionsAndAttachments
          librarySelection={props.librarySelection}
          onLibrarySelectionChange={props.onLibrarySelectionChange}
          attachments={attachments}
          onRemoveAttachment={id =>
            setAttachments(current =>
              current.filter(candidate => {
                if (candidate.id === id && candidate.previewUrl) URL.revokeObjectURL(candidate.previewUrl)
                return candidate.id !== id
              }),
            )
          }
        />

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
          <div className="flex flex-wrap items-center gap-2">
            {/* Modo é escolha por turno, mora aqui — não é config do produto (M4.1). */}
            <ButtonGroup role="group" aria-label="Modo">
              {MODES.map(({ value, label }) => (
                <Button
                  key={value}
                  type="button"
                  variant={mode === value ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={mode === value}
                  disabled={!codexAvailable && value !== 'chat'}
                  title={!codexAvailable && value !== 'chat' ? 'Codex indisponível · use Chat' : undefined}
                  onClick={() => props.onModeChange(value)}
                >
                  {label}
                </Button>
              ))}
            </ButtonGroup>

            <ButtonGroup>
            <ModelPicker
              catalog={catalog}
              models={models}
              codexModels={codexModels}
              selectedModelValue={selectedModelValue}
              effort={effort}
              disabled={busy}
              onModelChange={props.onModelChange}
              onEffortChange={props.onEffortChange}
            />
            <PermissionPicker
              permissionMode={permissionMode}
              onPermissionModeChange={props.onPermissionModeChange}
              showGroundProof={showGroundProof}
              groundProof={groundProof}
              onGroundProofChange={props.onGroundProofChange}
              disabled={busy}
            />
            {showParticipants && (
              <ParticipantsPopover
                seats={seats}
                onSeatsChange={props.onSeatsChange}
                catalog={catalog}
                models={models}
                codexModels={codexModels}
                disabled={!enabled}
                showReviewer={showReviewer}
                implementationReviewer={implementationReviewer}
                reviewerOptions={reviewerOptions}
                onReviewerChange={value => {
                  setImplementationReviewer(value)
                  if (value) localStorage.setItem('claudebr:implementation-reviewer', value)
                  else localStorage.removeItem('claudebr:implementation-reviewer')
                }}
              />
            )}
            </ButtonGroup>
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
              <span>Skills{props.librarySelection.skills.length > 0 ? ` · ${props.librarySelection.skills.length}` : ''}</span>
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
      </form>
    </footer>
  )
}
