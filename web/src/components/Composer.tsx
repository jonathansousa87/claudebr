import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Square } from 'lucide-react'
import { parseIdentity, providerLabelOf, type CodexModel, type ProviderCatalog } from '@/lib/models'
import { TaskCostBanner, type TaskCostEvent } from './cards'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ModeDropdown } from './composer/ModeDropdown'
import { ModelPicker } from './composer/ModelPicker'
import { PermissionPicker } from './composer/PermissionPicker'
import { ParticipantsPopover } from './composer/ParticipantsPopover'
import { InstructionsAndAttachments } from './composer/InstructionsAndAttachments'
import { MAX_PARTICIPANTS, normalizeParticipantSeats, type FallbackSelection, type ParticipantSeat } from './composer/types'
import {
  fileAsBase64,
  imageMarker,
  safeRandomId,
  SUPPORTED_IMAGE_TYPES,
  validateFile,
  type LocalAttachment,
} from './composer/attachments'

export type TaskCostState =
  | { kind: 'hidden' }
  | { kind: 'unavailable' }
  | { kind: 'shown'; event: Record<string, any> }
import type { LibrarySelection } from './PromptLibrary'

export type Mode = 'chat' | 'consensus'

export { MAX_PARTICIPANTS, normalizeParticipantSeats, type FallbackSelection, type ParticipantSeat }

export type CommandEntry = {
  name: string
  description?: string
  argumentHint?: string
}

type SlashCommandMatch = {
  start: number
  end: number
  query: string
}

function findSlashCommand(value: string): SlashCommandMatch | null {
  const match = /(?:^|\s)\/([^\s]*)$/.exec(value)
  if (!match || match.index === undefined) return null

  const query = match[1] ?? ''
  const start = match.index + match[0].indexOf('/')
  return { start, end: start + query.length + 1, query }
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
  fallback?: { providerId: string; modelId: string; effort?: string }
  groundPlanProof: boolean
  effort: string
  implementationReviewer: string
  implementationReviewerEffort: string
  participants: Array<{ providerId: string; modelId: string; effort?: string; access: 'repo' | 'opinion' }>
  attachments: Array<{ name: string; mediaType: string; data: string }>
  attachmentViews: Array<{ name: string; mediaType: string; previewUrl?: string; marker?: number }>
}

type Props = {
  busy: boolean
  codexAvailable: boolean
  catalog: ProviderCatalog
  commands?: CommandEntry[]
  models: Array<{ value: string; displayName?: string }>
  codexModels: CodexModel[]
  selectedModelValue: string
  effort: string
  permissionMode: string
  mode: Mode
  onModeChange: (mode: Mode) => void
  seats: ParticipantSeat[]
  onSeatsChange: (next: ParticipantSeat[]) => void
  /** Optional controlled fallback; omitted callers keep it local to the composer. */
  fallback?: FallbackSelection
  onFallbackChange?: (next: FallbackSelection) => void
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
  const [implementationReviewerEffort, setImplementationReviewerEffort] = useState(
    () => localStorage.getItem('claudebr:implementation-reviewer-effort') ?? '',
  )
  const [dragging, setDragging] = useState(false)
  const [reviewerOptions, setReviewerOptions] = useState<CodexModel[]>(codexModels)
  const [participantError, setParticipantError] = useState('')
  const [fallback, setFallback] = useState<FallbackSelection>({ model: '', effort: '' })
  const [commandMenuDismissed, setCommandMenuDismissed] = useState(false)
  const [highlightedCommandIndex, setHighlightedCommandIndex] = useState(0)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const commandSelectionRef = useRef<number | null>(null)
  // Caret do textarea no momento em que o seletor de arquivo abriu; o diálogo
  // rouba o foco e o marcador precisa voltar exatamente aonde o cursor estava.
  const attachCaretRef = useRef<{ start: number; end: number } | null>(null)
  // Numeração dos marcadores `[Image #N]` no prompt; histórica, não recomeça.
  const nextImageMarkerRef = useRef(1)

  useEffect(() => setReviewerOptions(codexModels), [codexModels])

  const { seats } = props

  const identity = useMemo(() => parseIdentity(selectedModelValue), [selectedModelValue])
  const fallbackSelection = props.fallback ?? fallback
  const slashCommand = findSlashCommand(prompt)
  const slashQuery = slashCommand?.query ?? null
  const filteredCommands = useMemo(() => {
    if (slashQuery === null) return []
    const query = slashQuery.toLowerCase()
    return (props.commands ?? []).filter(command =>
      [command.name, command.description, command.argumentHint]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(query),
    )
  }, [props.commands, slashQuery])
  const commandMenuOpen = slashCommand !== null && !commandMenuDismissed
  // Agentes são configuráveis nos dois modos: no Chat eles entram na conversa,
  // no Consenso debatem o plano. Só o turno em curso trava a configuração.
  const enabled = !busy

  useEffect(() => {
    setHighlightedCommandIndex(0)
  }, [slashQuery])

  useEffect(() => {
    setHighlightedCommandIndex(current => Math.min(current, Math.max(filteredCommands.length - 1, 0)))
  }, [filteredCommands.length])

  useEffect(() => {
    const caret = commandSelectionRef.current
    if (caret === null || !textareaRef.current) return
    textareaRef.current.focus()
    textareaRef.current.setSelectionRange(caret, caret)
    commandSelectionRef.current = null
  }, [prompt])

  function addFiles(files: Iterable<File>) {
    // Snapshot em array: o `FileList` do input é vivo e `input.value = ''`
    // (no onChange) o esvazia antes do updater do React rodar — era o motivo
    // de a segunda seleção (e a pós-remoção) não inserir nada.
    const incoming = [...files]
    if (!incoming.length) return
    // Tudo calculado de forma síncrona aqui: os marcadores dos anexos novos não
    // podem depender de um updater de estado (que o React executa depois) —
    // antes o marcador nunca chegava ao prompt e a imagem virava só um anexo.
    const errors: string[] = []
    const newAttachments: LocalAttachment[] = []
    const markers: Array<{ id: string; marker: number }> = []
    for (const file of incoming) {
      const { mediaType, error } = validateFile(file, attachments.length + newAttachments.length)
      if (error) {
        errors.push(error)
        continue
      }
      const isImage = SUPPORTED_IMAGE_TYPES.has(mediaType!)
      const attachment: LocalAttachment = {
        id: safeRandomId(),
        file,
        mediaType: mediaType!,
        previewUrl: isImage ? URL.createObjectURL(file) : undefined,
        ...(isImage ? { marker: nextImageMarkerRef.current++ } : {}),
      }
      if (isImage) markers.push({ id: attachment.id, marker: attachment.marker! })
      newAttachments.push(attachment)
    }
    for (const message of errors) queueMicrotask(() => props.onError(message))
    if (newAttachments.length) setAttachments(current => [...current, ...newAttachments])
    // O marcador vai para o texto na posição do cursor: a imagem fica na
    // ordem da escrita, como no Claude Code/Codex CLI — nunca empilhada
    // sobre o texto.
    if (markers.length) {
      queueMicrotask(() => {
        // Restaura o caret salvo quando o seletor abriu (foco perdido no
        // diálogo) para o marcador entrar de fato na posição do cursor.
        const resume = attachCaretRef.current
        attachCaretRef.current = null
        if (resume && textareaRef.current) {
          const textarea = textareaRef.current
          textarea.focus()
          textarea.setSelectionRange(resume.start, resume.end)
        }
        const insertion = markers.map(({ marker }) => imageMarker(marker)).join(' ')
        insertAtCaret(insertion)
      })
    }
  }

  /** Insere texto na posição do cursor do textarea (ou no fim, sem seleção). */
  function insertAtCaret(text: string) {
    const textarea = textareaRef.current
    if (!textarea) {
      setPrompt(current => (current ? `${current} ${text}` : text))
      return
    }
    const start = textarea.selectionStart ?? textarea.value.length
    const end = textarea.selectionEnd ?? start
    const current = textarea.value
    const before = current.slice(0, start)
    const after = current.slice(end)
    // Espaço separador quando o marcador encosta em texto nos dois lados.
    const lead = before && !/\s$/.test(before) ? ' ' : ''
    const trail = after && !/^\s/.test(after) ? ' ' : ''
    const next = `${before}${lead}${text}${trail}${after}`
    setPrompt(next)
    const caret = `${before}${lead}${text}`.length
    requestAnimationFrame(() => {
      textarea.focus()
      textarea.setSelectionRange(caret, caret)
      textarea.style.height = 'auto'
      textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`
    })
  }

  /** Remove do prompt o marcador da imagem excluída, se ainda estiver lá. */
  function removeMarker(marker: number) {
    const token = imageMarker(marker)
    setPrompt(current => {
      const index = current.indexOf(token)
      if (index < 0) return current
      let next = current.slice(0, index) + current.slice(index + token.length)
      next = next.replace(/ {2,}/g, ' ').trim()
      return next
    })
  }

  async function submit(submitEvent?: React.FormEvent) {
    submitEvent?.preventDefault()
    const text = prompt.trim()
    const sentAttachments = attachments
    const instructions = props.librarySelection.templates
    const skills = props.librarySelection.skills.map(skill => skill.id)
    const fallbackIdentity = parseIdentity(fallbackSelection.model)
    if (!text && !sentAttachments.length) return
    if (seats.some(seat => !seat.model)) {
      setParticipantError('Configure um modelo para cada participante ou remova os assentos pendentes.')
      return
    }
    setParticipantError('')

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
      ...(mode !== 'chat' && fallbackIdentity.modelId
        ? {
            fallback: {
              ...fallbackIdentity,
              ...(fallbackSelection.effort ? { effort: fallbackSelection.effort } : {}),
            },
          }
        : {}),
      groundPlanProof: groundProof === 'on',
      effort,
      implementationReviewer,
      implementationReviewerEffort,
      participants: seats
        .filter(seat => seat.model)
        .map(seat => {
          const seatIdentity = parseIdentity(seat.model)
          return {
            ...seatIdentity,
            ...(seat.effort ? { effort: seat.effort } : {}),
            access: seat.access || 'repo',
          }
        }),
      attachments: payloadAttachments,
      attachmentViews: sentAttachments.map(attachment => ({
        name: attachment.file.name,
        mediaType: attachment.mediaType,
        previewUrl: attachment.previewUrl,
        ...(attachment.marker !== undefined ? { marker: attachment.marker } : {}),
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

  function selectCommand(command: CommandEntry) {
    const match = findSlashCommand(prompt)
    if (!match) return

    const before = prompt.slice(0, match.start)
    const after = prompt.slice(match.end)
    const nextPrompt = `${before}/${command.name} ${after}`
    commandSelectionRef.current = before.length + command.name.length + 2
    setPrompt(nextPrompt)
    setCommandMenuDismissed(true)
  }

  const showParticipants = true
  const showGroundProof = mode !== 'chat'
  const showReviewer = mode !== 'chat'

  return (
    <footer className="composer-wrap col-start-1 row-start-2 min-w-0 bg-gradient-to-b from-transparent via-canvas via-40% to-canvas px-[max(24px,calc((100%-var(--measure))/2))] pb-4 pt-1.5 max-[820px]:px-2 max-[820px]:pb-3">
      {props.taskCost.kind === 'shown' && (
        <TaskCostBanner event={props.taskCost.event as unknown as TaskCostEvent} />
      )}
      <form
        className={`composer rounded-md border border-line-strong bg-surface-subtle shadow-panel transition-[border-color,box-shadow] duration-150 focus-within:border-line-focus${dragging ? ' dragging border-action bg-action-soft' : ''}`}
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
          onRemoveAttachment={id => {
            const removed = attachments.find(candidate => candidate.id === id)
            if (removed) {
              if (removed.previewUrl) URL.revokeObjectURL(removed.previewUrl)
              if (removed.marker !== undefined) removeMarker(removed.marker)
            }
            setAttachments(current =>
              current.filter(candidate => {
                if (candidate.id === id && candidate.previewUrl) URL.revokeObjectURL(candidate.previewUrl)
                return candidate.id !== id
              }),
            )
          }}
        />

        {participantError && (
          <p className="px-3.5 pb-1 text-xs text-danger" role="alert">
            {participantError}
          </p>
        )}

        <div className="composer-input-row relative px-3.5 pb-1 pt-3">
          <label className="sr-only" htmlFor="prompt">
            Mensagem ou instrução técnica
          </label>
          <textarea
            id="prompt"
            ref={textareaRef}
            className="block max-h-40 w-full resize-none border-0 bg-transparent p-0 text-sm leading-normal text-ink-primary outline-none placeholder:text-ink-muted"
            rows={1}
            placeholder="Instrua o Consenso ou digite / para ver comandos…"
            autoComplete="off"
            value={prompt}
            onChange={event => {
              setPrompt(event.target.value)
              setCommandMenuDismissed(false)
              setHighlightedCommandIndex(0)
              event.target.style.height = 'auto'
              event.target.style.height = `${Math.min(event.target.scrollHeight, 180)}px`
            }}
            onFocus={() => setCommandMenuDismissed(false)}
            onBlur={event => {
              const nextTarget = event.relatedTarget
              if (nextTarget && event.currentTarget.parentElement?.contains(nextTarget as Node)) return
              setCommandMenuDismissed(true)
            }}
            onKeyDown={event => {
              if (commandMenuOpen && event.key === 'Escape') {
                event.preventDefault()
                setCommandMenuDismissed(true)
                return
              }
              if (commandMenuOpen && filteredCommands.length > 0) {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setHighlightedCommandIndex(current => (current + 1) % filteredCommands.length)
                  return
                }
                if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  setHighlightedCommandIndex(current => (current - 1 + filteredCommands.length) % filteredCommands.length)
                  return
                }
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  selectCommand(filteredCommands[highlightedCommandIndex] ?? filteredCommands[0]!)
                  return
                }
              }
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
            aria-controls={commandMenuOpen ? 'slash-command-menu' : undefined}
            aria-expanded={commandMenuOpen ? true : undefined}
            aria-haspopup={commandMenuOpen ? 'listbox' : undefined}
            aria-activedescendant={commandMenuOpen && filteredCommands.length > 0 ? `slash-command-${highlightedCommandIndex}` : undefined}
          />
          {commandMenuOpen && (
            <div
              className="slash-command-menu absolute inset-x-3.5 bottom-full z-30 mb-2 overflow-hidden rounded-md border border-line-strong bg-surface shadow-panel"
              id="slash-command-menu"
              role="listbox"
              aria-label="Comandos"
            >
              {filteredCommands.length > 0 ? (
                <div className="max-h-64 overflow-y-auto p-1">
                  {filteredCommands.map((command, index) => (
                    <button
                      className={`slash-command-item flex w-full items-center gap-2 rounded-sm px-2.5 py-2 text-left text-xs text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink-primary${index === highlightedCommandIndex ? ' bg-surface-active text-ink-primary' : ''}`}
                      id={`slash-command-${index}`}
                      key={command.name}
                      type="button"
                      role="option"
                      aria-selected={index === highlightedCommandIndex}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => selectCommand(command)}
                    >
                      <span className="shrink-0 font-mono text-[12px]">/{command.name}</span>
                      {command.description && <span className="min-w-0 flex-1 truncate text-ink-muted">{command.description}</span>}
                      {command.argumentHint && <span className="shrink-0 font-mono text-[11px] text-ink-muted">{command.argumentHint}</span>}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="px-3 py-2.5 text-xs text-ink-muted">Nenhum comando encontrado.</p>
              )}
            </div>
          )}
        </div>

        <div className="composer-controls-bar flex flex-wrap items-center justify-between gap-2 rounded-b-[inherit] border-t border-line bg-canvas px-3 py-2 max-[820px]:flex-col max-[820px]:items-stretch">
          <div className="flex flex-wrap items-center gap-1">
            <ModeDropdown
              mode={mode}
              consensusAvailable={codexAvailable || seats.some(seat => seat.model)}
              onModeChange={props.onModeChange}
            />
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
                onSeatsChange={next => {
                  setParticipantError('')
                  props.onSeatsChange(next)
                }}
                catalog={catalog}
                models={models}
                codexModels={codexModels}
                disabled={!enabled}
                mode={mode}
                showReviewer={showReviewer}
                implementationReviewer={implementationReviewer}
                implementationReviewerEffort={implementationReviewerEffort}
                reviewerOptions={reviewerOptions}
                fallback={fallbackSelection}
                fallbackRuntime={identity.providerId === 'codex' ? 'codex' : 'claude'}
                onFallbackChange={next => {
                  if (props.fallback === undefined) setFallback(next)
                  props.onFallbackChange?.(next)
                }}
                onReviewerChange={value => {
                  setImplementationReviewer(value)
                  if (value) localStorage.setItem('claudebr:implementation-reviewer', value)
                  else localStorage.removeItem('claudebr:implementation-reviewer')
                }}
                onReviewerEffortChange={level => {
                  setImplementationReviewerEffort(level)
                  if (level) localStorage.setItem('claudebr:implementation-reviewer-effort', level)
                  else localStorage.removeItem('claudebr:implementation-reviewer-effort')
                }}
              />
            )}

            <button
              className="attach-button prompt-library-button inline-flex items-center gap-1.5 rounded-xs border border-line bg-surface px-2.25 py-1.25 text-[11px] font-medium text-ink-secondary transition hover:border-line-strong hover:bg-surface-elevated hover:text-ink-primary"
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
              className="attach-button inline-flex items-center gap-1.5 rounded-xs border border-line bg-surface px-2.25 py-1.25 text-[11px] font-medium text-ink-secondary transition hover:border-line-strong hover:bg-surface-elevated hover:text-ink-primary disabled:pointer-events-none disabled:opacity-50"
              id="attach-button"
              type="button"
              title="Anexar arquivos"
              disabled={busy}
              onClick={() => {
                const textarea = textareaRef.current
                attachCaretRef.current =
                  textarea && document.activeElement === textarea
                    ? { start: textarea.selectionStart ?? textarea.value.length, end: textarea.selectionEnd ?? textarea.value.length }
                    : null
                fileInputRef.current?.click()
              }}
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
              onChange={event => {
                const input = event.currentTarget
                if (input.files) addFiles(input.files)
                // Após o snapshot (addFiles copiou o FileList), limpar aqui é
                // seguro e permite selecionar o mesmo arquivo de novo.
                input.value = ''
              }}
            />
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              {busy ? (
                <button
                  className="send-button stop-button group inline-flex size-11 items-center justify-center rounded-full border-0 bg-transparent p-0 text-white transition disabled:pointer-events-none disabled:opacity-50"
                  id="send-button"
                  type="button"
                  aria-label="Parar"
                  onClick={event => {
                    event.preventDefault()
                    void props.onStop()
                  }}
                >
                  <span className="grid size-9 place-items-center rounded-full bg-danger opacity-80 transition group-hover:bg-[#e11d48] group-hover:opacity-100">
                    <Square aria-hidden="true" className="size-3" fill="currentColor" />
                  </span>
                </button>
              ) : (
                <button className="send-button group inline-flex size-11 items-center justify-center rounded-full border-0 bg-transparent p-0 text-white transition disabled:pointer-events-none disabled:opacity-50" id="send-button" type="submit" aria-label="Enviar">
                  <span className="grid size-9 place-items-center rounded-full bg-action opacity-80 transition group-hover:bg-action-hover group-hover:opacity-100">
                    <ArrowUp aria-hidden="true" className="size-4" />
                  </span>
                </button>
              )}
            </TooltipTrigger>
            <TooltipContent>
              {busy
                ? 'Parar'
                : `Enter envia · Shift+Enter quebra linha · Cobrança: ${providerLabelOf(catalog, identity.providerId || 'primary')}`}
            </TooltipContent>
          </Tooltip>
        </div>
      </form>
    </footer>
  )
}
