import { useEffect, useRef, useState } from 'react'
import type {
  CodexElicitationEvent,
  ConversationItem,
  OptionChoiceEvent,
  PermissionEvent,
  PlanDecisionEvent,
  QuestionEvent,
} from '@/state/conversation'
import { DiffPreview } from './DiffPreview'

/**
 * Superfície de decisão do humano — portada de `web/interactions.js`.
 * Várias interações podem coexistir; nenhum campo carrega id fixo.
 */

export type ReplyOutcome = {
  payload: Record<string, unknown>
  /** Mensagem de resultado em caso de sucesso. */
  success: string
  /** Status resultante: resposta normal ou recusa deliberada. */
  status: 'answered' | 'denied'
}

type Props = {
  item: Extract<ConversationItem, { kind: 'interaction' }>
  onReply: (outcome: ReplyOutcome) => Promise<void>
  /** Custo acumulado do turno até o momento da decisão (U6). */
  turnCostUsd?: number | null
}

const INTERACTION_TITLE = 'm-0 mb-1 text-[15px] font-semibold'
const INTERACTION_SUBTITLE = 'm-0 mb-3 text-[11.5px] text-ink-muted'
const INTERACTION_ACTIONS = 'interaction-actions mt-3.5 flex flex-wrap items-center justify-end gap-1.5'
const INTERACTION_BUTTON =
  'rounded-xs border border-line bg-canvas px-3 py-1.5 text-[11.5px] font-semibold text-ink-primary transition-colors hover:border-line-strong hover:bg-surface-elevated disabled:cursor-not-allowed disabled:opacity-50'
const PRIMARY_BUTTON = `${INTERACTION_BUTTON} border-action bg-action text-white hover:border-action-hover hover:bg-action-hover`
const DANGER_BUTTON = `${INTERACTION_BUTTON} mr-auto text-danger`
const PERSIST_BUTTON = `${INTERACTION_BUTTON} border-warning/40 bg-transparent text-warning hover:bg-warning-soft`
const FIELD_LABEL = 'field-label mt-2.5 mb-1 block text-[11px] font-semibold text-ink-secondary'
const FORM_FIELD =
  'w-full rounded-xs border border-line bg-canvas px-2 py-1.5 text-xs text-ink-primary outline-none transition-colors focus:border-action focus:ring-1 focus:ring-action'
const CLOSE_BUTTON =
  'interaction-close grid size-11 place-items-center rounded-xs border-0 bg-transparent p-0 text-lg text-ink-muted hover:bg-surface-hover hover:text-ink-primary'

/** Navegação por setas entre os controles do card, como no original. */
function useArrowNavigation(selector: string, initialSelector?: string) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const controls = Array.from(container.querySelectorAll<HTMLElement>(selector))
    if (!controls.length) return
    for (const control of controls) {
      control.addEventListener('keydown', event => {
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
          return
        }
        event.preventDefault()
        const index = controls.indexOf(control)
        const backwards = event.key === 'ArrowUp' || event.key === 'ArrowLeft'
        const nextIndex = (index + (backwards ? -1 : 1) + controls.length) % controls.length
        controls[nextIndex]?.focus()
      })
    }
    ;(initialSelector ? container.querySelector<HTMLElement>(initialSelector) : controls[0])?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return containerRef
}

export function InteractionCard({ item, onReply, turnCostUsd = null }: Props) {
  const { event, status, result } = item
  const resolved = status !== 'active'
  const kindBorder =
    event.kind === 'permission'
      ? 'border-l-warning'
      : event.kind === 'codex_elicitation'
        ? 'border-l-codex'
        : event.kind === 'implementer_choice'
          ? 'border-l-consensus'
          : event.kind === 'draft_choice'
            ? 'border-l-warning'
            : 'border-l-accent'
  const statusClasses =
    status === 'active'
      ? ''
      : status === 'denied'
        ? 'border-l-danger opacity-80'
        : status === 'expired'
        ? 'border-l-ink-muted opacity-80'
        : 'border-l-consensus opacity-80'
  const borderClass = status === 'active' ? kindBorder : statusClasses
  const resultClass =
    status === 'denied'
      ? 'text-danger'
      : status === 'expired'
        ? 'text-ink-muted'
        : 'text-consensus'

  async function send(outcome: ReplyOutcome) {
    await onReply(outcome)
  }

  let body: React.ReactNode = null
  if (event.kind === 'permission') body = <PermissionBody event={event} resolved={resolved} send={send} />
  else if (event.kind === 'question') body = <QuestionBody event={event} resolved={resolved} send={send} />
  else if (event.kind === 'codex_elicitation')
    body = <ElicitationBody event={event} resolved={resolved} send={send} />
  else if (event.kind === 'implementer_choice')
    body = <ImplementerBody event={event as OptionChoiceEvent} resolved={resolved} send={send} />
  else if (event.kind === 'review_decision')
    body = <ReviewDecisionBody event={event as OptionChoiceEvent} resolved={resolved} send={send} />
  else if (event.kind === 'draft_choice')
    body = <DraftChoiceBody event={event as OptionChoiceEvent} resolved={resolved} send={send} />
  else if (event.kind === 'plan_decision')
    body = <PlanDecisionBody event={event} resolved={resolved} send={send} turnCostUsd={turnCostUsd} />

  return (
    <section
      className={`interaction-card ${event.kind}-interaction interaction-${status} mx-auto mb-4 max-w-[var(--measure)] rounded-sm border border-line-strong border-l-[3px] bg-surface px-4 py-3.5 shadow-panel ${borderClass}`}
    >
      {body}
      {result && <div className={`interaction-result mt-2.5 border-t border-line pt-2 text-[11px] font-semibold ${resultClass}`}>{result}</div>}
      {resolved && !result && (
        <div className={`interaction-result mt-2.5 border-t border-line pt-2 text-[11px] font-semibold ${resultClass}`}>
          Decisão enviada.
        </div>
      )}
    </section>
  )
}

function PermissionBody({
  event,
  resolved,
  send,
}: {
  event: PermissionEvent
  resolved: boolean
  send: (outcome: ReplyOutcome) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const ref = useArrowNavigation('[data-choice]', '[data-choice="once"]')

  function choose(choice: string, label: string) {
    void send({ payload: { choice, reason }, success: label, status: choice === 'deny' ? 'denied' : 'answered' })
  }

  return (
    <div ref={ref}>
      <h2 className={INTERACTION_TITLE}>Permissão necessária</h2>
      <p className={INTERACTION_SUBTITLE}>Revise a ação antes de permitir que o agente continue.</p>
      <span className="permission-tool mb-2 inline-block rounded-xs bg-action-soft px-1.5 py-0.75 font-mono text-[11px] text-action-hover">{event.toolName}</span>
      <div className="space-y-3">
        {event.diff ? (
          <DiffPreview diff={event.diff} />
        ) : (
          <>
            {event.planHtml && (
              <div
                className="message-card rounded-xs border border-line bg-canvas p-2.5"
                dangerouslySetInnerHTML={{ __html: event.planHtml }}
              />
            )}
            {(!event.planHtml || Object.keys(event.details ?? {}).length > 0) && (
              <pre className="max-h-[220px] overflow-auto whitespace-pre-wrap rounded-xs bg-canvas p-2.5 font-mono text-[11px] text-ink-primary">
                {JSON.stringify(event.details ?? {}, null, 2)}
              </pre>
            )}
          </>
        )}
      </div>
      {!resolved && (
        <>
          <label className={FIELD_LABEL} htmlFor={`deny-reason-${event.id}`}>
            Motivo da recusa (opcional)
          </label>
          <input
            className={`deny-reason ${FORM_FIELD}`}
            id={`deny-reason-${event.id}`}
            type="text"
            value={reason}
            onChange={changeEvent => setReason(changeEvent.target.value)}
          />
        </>
      )}
      {!resolved && (
        <div className={INTERACTION_ACTIONS}>
          {/* A concessão de menor alcance vem primeiro na leitura de risco. */}
          <button className={DANGER_BUTTON} type="button" data-choice="deny" onClick={() => choose('deny', 'Permissão negada.')}>
            Negar
          </button>
          <button className={PRIMARY_BUTTON} type="button" data-choice="once" onClick={() => choose('once', 'Permitido uma vez.')}>
            Permitir uma vez
          </button>
          {event.canSession && (
            <button className={INTERACTION_BUTTON} type="button" data-choice="session" onClick={() => choose('session', 'Permitido nesta sessão.')}>
              Permitir nesta sessão
            </button>
          )}
          {event.canPersist && (
            <button
              className={PERSIST_BUTTON}
              type="button"
              data-choice="always"
              onClick={() => choose('always', 'Permitido sempre neste projeto.')}
            >
              Sempre neste projeto
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function QuestionBody({
  event,
  resolved,
  send,
}: {
  event: QuestionEvent
  resolved: boolean
  send: (outcome: ReplyOutcome) => Promise<void>
}) {
  const formRef = useRef<HTMLFormElement | null>(null)
  const navRef = useArrowNavigation('.option input')

  function cancel() {
    void send({ payload: { choice: 'deny' }, success: 'Você escolheu não responder.', status: 'denied' })
  }

  function submit(submitEvent: React.FormEvent) {
    submitEvent.preventDefault()
    const form = formRef.current!
    const answers = event.questions.map((_, index) => ({
      selected: [
        ...form.querySelectorAll<HTMLInputElement>(`[name="question-${index}"]:checked`),
      ].map(input => Number(input.value)),
      text: form.querySelector<HTMLInputElement>(`[name="free-${index}"]`)!.value,
    }))
    void send({ payload: { answers }, success: 'Respostas enviadas.', status: 'answered' })
  }

  return (
    <div ref={navRef}>
      <form ref={formRef} onSubmit={submit}>
        <div className="interaction-heading flex justify-between">
          <div>
            <h2 className={INTERACTION_TITLE}>Claude precisa de uma decisão</h2>
            <p className={INTERACTION_SUBTITLE}>Escolha uma opção ou escreva sua própria resposta.</p>
          </div>
          {!resolved && (
            <button className={CLOSE_BUTTON} type="button" onClick={cancel} aria-label="Não responder">
              ×
            </button>
          )}
        </div>
        {event.questions.map((question, questionIndex) => (
          <section className="question-block border-t border-line py-2.5 first:border-t-0" key={questionIndex}>
            <h3 className="m-0 mb-2 text-[13px]">{question.question}</h3>
            {question.options.map((option, optionIndex) => (
              <label className="my-1.25 flex cursor-pointer gap-2 rounded-xs border border-line bg-canvas p-2 transition-colors hover:border-action has-[:checked]:border-action has-[:checked]:bg-action-soft" key={optionIndex}>
                <input
                  className="mt-0.5 accent-action"
                  type={question.multiSelect ? 'checkbox' : 'radio'}
                  name={`question-${questionIndex}`}
                  value={optionIndex}
                />
                <span className="block flex-1">
                  <strong className="block text-xs">{option.label}</strong>
                  <span className="mt-px block text-[11px] text-ink-muted">{option.description}</span>
                </span>
              </label>
            ))}
            <label className={FIELD_LABEL} htmlFor={`free-answer-${event.id}-${questionIndex}`}>
              Outra resposta
            </label>
            <input
              className={`free-answer ${FORM_FIELD}`}
              id={`free-answer-${event.id}-${questionIndex}`}
              type="text"
              name={`free-${questionIndex}`}
            />
          </section>
        ))}
        {!resolved && (
          <div className={INTERACTION_ACTIONS}>
            <button className={DANGER_BUTTON} type="button" onClick={cancel}>
              Não responder
            </button>
            <button className={PRIMARY_BUTTON} type="submit">
              Continuar
            </button>
          </div>
        )}
      </form>
    </div>
  )
}

function ElicitationBody({
  event,
  resolved,
  send,
}: {
  event: CodexElicitationEvent
  resolved: boolean
  send: (outcome: ReplyOutcome) => Promise<void>
}) {
  const formRef = useRef<HTMLFormElement | null>(null)
  const schema = event.requestedSchema && typeof event.requestedSchema === 'object' ? event.requestedSchema : {}
  const properties =
    schema.properties && typeof schema.properties === 'object' ? schema.properties : {}
  const required = new Set(Array.isArray(schema.required) ? schema.required : [])

  function cancel() {
    void send({ payload: { choice: 'deny' }, success: 'Pergunta do Codex recusada.', status: 'denied' })
  }

  function submit(submitEvent: React.FormEvent) {
    submitEvent.preventDefault()
    const content: Record<string, unknown> = {}
    for (const input of formRef.current!.querySelectorAll<HTMLSelectElement | HTMLInputElement>('[data-elicitation-key]')) {
      const key = input.dataset.elicitationKey!
      const type = input.dataset.elicitationType
      let value: unknown = input.value
      if (type === 'boolean') value = value === 'true'
      else if (type === 'integer') value = Number.parseInt(String(value), 10)
      else if (type === 'number') value = Number(value)
      content[key] = value
    }
    void send({
      payload: { choice: 'once', content: event.mode === 'url' ? null : content },
      success: 'Resposta enviada ao Codex.',
      status: 'answered',
    })
  }

  return (
    <form ref={formRef} onSubmit={submit}>
      <div className="interaction-heading flex justify-between">
        <div>
          <h2 className={INTERACTION_TITLE}>O Codex precisa de uma resposta</h2>
          <p className={INTERACTION_SUBTITLE}>
            {event.serverName}: {event.message}
          </p>
        </div>
        {!resolved && (
          <button className={CLOSE_BUTTON} type="button" onClick={cancel} aria-label="Não responder">
            ×
          </button>
        )}
      </div>

      {event.mode === 'url' && event.url && (
        <a className="mb-3 inline-block text-xs text-action underline hover:text-action-hover" href={event.url} target="_blank" rel="noopener noreferrer">
          Abrir página solicitada pelo servidor MCP
        </a>
      )}

      {Object.entries(properties).map(([name, rawDefinition]) => {
        const definition = rawDefinition && typeof rawDefinition === 'object' ? rawDefinition : {}
        const enumValues = Array.isArray(definition.enum) ? definition.enum : undefined
        return (
          <label className="mb-3 grid gap-1.5 text-xs" key={name}>
            <strong className="font-semibold text-ink-primary">{(definition.title as string) || name}</strong>
            {definition.description ? <span className="text-[11px] text-ink-muted">{String(definition.description)}</span> : null}
            {enumValues ? (
              <select className={FORM_FIELD} name={name} data-elicitation-key={name} data-elicitation-type={String(definition.type ?? 'string')} required={required.has(name)}>
                {enumValues.map(value => (
                  <option key={String(value)} value={String(value)}>
                    {String(value)}
                  </option>
                ))}
              </select>
            ) : definition.type === 'boolean' ? (
              <select className={FORM_FIELD} name={name} data-elicitation-key={name} data-elicitation-type="boolean" required={required.has(name)}>
                <option value="true">Sim</option>
                <option value="false">Não</option>
              </select>
            ) : (
              <input
                className={FORM_FIELD}
                name={name}
                data-elicitation-key={name}
                data-elicitation-type={String(definition.type ?? 'string')}
                type={definition.type === 'integer' || definition.type === 'number' ? 'number' : 'text'}
                defaultValue={definition.default !== undefined ? String(definition.default) : undefined}
                required={required.has(name)}
              />
            )}
          </label>
        )
      })}

      {!resolved && (
        <div className={INTERACTION_ACTIONS}>
          <button className={DANGER_BUTTON} type="button" onClick={cancel}>
            Não responder
          </button>
          <button className={PRIMARY_BUTTON} type="submit">
            Continuar
          </button>
        </div>
      )}
    </form>
  )
}

function ImplementerBody({
  event,
  resolved,
  send,
}: {
  event: OptionChoiceEvent
  resolved: boolean
  send: (outcome: ReplyOutcome) => Promise<void>
}) {
  const navRef = useArrowNavigation('.option input')
  // Índice do modelo marcado: o seletor de esforço segue o rádio, não o
  // contrário — trocar de modelo mostra os níveis daquele modelo.
  const [picked, setPicked] = useState(() => {
    const firstWithEfforts = event.options.findIndex(option => (option.efforts?.length ?? 0) > 0)
    return firstWithEfforts >= 0 ? firstWithEfforts : 0
  })
  // Esforço por índice de opção; o padrão é o primeiro nível que o modelo
  // declara, nunca um valor escondido do settings.
  const [efforts, setEfforts] = useState<Record<number, string>>(() => {
    const initial: Record<number, string> = {}
    event.options.forEach((option, index) => {
      if (option.efforts?.length) initial[index] = option.efforts[0]!
    })
    return initial
  })
  const currentEfforts = event.options[picked]?.efforts ?? []
  function cancel() {
    void send({ payload: { choice: 'deny' }, success: 'Plano guardado sem implementação.', status: 'denied' })
  }
  function submit(submitEvent: React.FormEvent) {
    submitEvent.preventDefault()
    void send({
      payload: {
        option: picked,
        ...(efforts[picked] ? { effort: efforts[picked] } : {}),
      },
      success: `Implementação com ${event.options[picked]?.label}${efforts[picked] ? ` · ${efforts[picked]}` : ''}.`,
      status: 'answered',
    })
  }
  return (
    <div ref={navRef}>
      <form onSubmit={submit}>
        <div className="interaction-heading flex justify-between">
          <div>
            <h2 className={INTERACTION_TITLE}>Consenso alcançado · quem implementa?</h2>
            <p className={INTERACTION_SUBTITLE}>
              O plano já está no histórico. Escolha o modelo que vai executá-lo e, quando o modelo
              declara níveis, o esforço/thinking desta execução.
            </p>
          </div>
          {!resolved && (
            <button className={CLOSE_BUTTON} type="button" onClick={cancel} aria-label="Não implementar agora">
              ×
            </button>
          )}
        </div>
        <section className="question-block border-t border-line py-2.5 first:border-t-0">
          {event.options.map((option, index) => (
            <label className="option my-1.25 flex cursor-pointer gap-2 rounded-xs border border-line bg-canvas p-2 transition-colors hover:border-action has-[:checked]:border-action has-[:checked]:bg-action-soft" key={index}>
              <input
                className="mt-0.5 accent-action"
                type="radio"
                name="implementer"
                value={index}
                checked={picked === index}
                onChange={() => setPicked(index)}
                disabled={resolved}
              />
              <span className="block flex-1">
                <strong className="block text-xs">{option.label}</strong>
                <span className="mt-px block text-[11px] text-ink-muted">{option.providerLabel}</span>
                {index === picked && currentEfforts.length > 0 && !resolved && (
                  <span className="mt-1.5 flex flex-wrap items-center gap-1">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wide text-ink-muted">Esforço</span>
                    {currentEfforts.map(level => (
                      <button
                        key={level}
                        type="button"
                        className={`rounded-xs border px-1.5 py-0.5 text-[10.5px] transition-colors ${
                          efforts[index] === level
                            ? 'border-action bg-action-soft text-ink-primary'
                            : 'border-line text-ink-secondary hover:border-line-strong hover:text-ink-primary'
                        }`}
                        aria-pressed={efforts[index] === level}
                        onClick={clickEvent => {
                          clickEvent.preventDefault()
                          clickEvent.stopPropagation()
                          setEfforts(current => ({ ...current, [index]: level }))
                        }}
                      >
                        {level}
                      </button>
                    ))}
                  </span>
                )}
              </span>
            </label>
          ))}
        </section>
        {!resolved && (
          <div className={INTERACTION_ACTIONS}>
            <button className={DANGER_BUTTON} type="button" onClick={cancel}>
              Só o plano, não implementar
            </button>
            <button className={PRIMARY_BUTTON} type="submit">
              Implementar
            </button>
          </div>
        )}
      </form>
    </div>
  )
}

function ReviewDecisionBody({
  event,
  resolved,
  send,
}: {
  event: OptionChoiceEvent
  resolved: boolean
  send: (outcome: ReplyOutcome) => Promise<void>
}) {
  const navRef = useArrowNavigation('.option input')
  function cancel() {
    void send({ payload: { option: 2 }, success: 'Plano guardado sem implementação.', status: 'denied' })
  }
  function submit(submitEvent: React.FormEvent) {
    submitEvent.preventDefault()
    const picked = (submitEvent.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>(
      '[name="review"]:checked',
    )!
    void send({
      payload: { option: Number(picked.value) },
      success: `Decisão enviada: ${event.options[Number(picked.value)]?.label}.`,
      status: 'answered',
    })
  }
  return (
    <div ref={navRef}>
      <form onSubmit={submit}>
        <div className="interaction-heading flex justify-between">
          <div>
            <h2 className={INTERACTION_TITLE}>Consenso alcançado · revisores concluíram</h2>
            <p className={INTERACTION_SUBTITLE}>Os pareceres estão no histórico. Como deseja seguir?</p>
          </div>
          {!resolved && (
            <button className={CLOSE_BUTTON} type="button" onClick={cancel} aria-label="Manter só o plano">
              ×
            </button>
          )}
        </div>
        <div className="mb-3 grid gap-1.5">
          {(event.reviews ?? []).map((review, index) => (
            <details className="rounded-xs border border-line bg-canvas p-2 text-xs" key={index}>
              <summary className="cursor-pointer font-semibold text-ink-secondary">{`Revisor ${index + 1} · ${review.providerLabel} / ${review.label}`}</summary>
              <pre className="mt-2 whitespace-pre-wrap text-[11px] text-ink-muted">{review.parecer}</pre>
            </details>
          ))}
        </div>
        <section className="question-block border-t border-line py-2.5 first:border-t-0">
          {event.options.map((option, index) => (
            <label className="option my-1.25 flex cursor-pointer gap-2 rounded-xs border border-line bg-canvas p-2 transition-colors hover:border-action has-[:checked]:border-action has-[:checked]:bg-action-soft" key={index}>
              <input className="mt-0.5 accent-action" type="radio" name="review" value={index} defaultChecked={index === 0} />
              <span className="block flex-1">
                <strong className="block text-xs">{option.label}</strong>
                <span className="mt-px block text-[11px] text-ink-muted">{option.description}</span>
              </span>
            </label>
          ))}
        </section>
        {!resolved && (
          <div className={INTERACTION_ACTIONS}>
            <button className={DANGER_BUTTON} type="button" onClick={cancel}>
              Manter só o plano
            </button>
            <button className={PRIMARY_BUTTON} type="submit">
              Prosseguir
            </button>
          </div>
        )}
      </form>
    </div>
  )
}

function DraftChoiceBody({
  event,
  resolved,
  send,
}: {
  event: OptionChoiceEvent
  resolved: boolean
  send: (outcome: ReplyOutcome) => Promise<void>
}) {
  const navRef = useArrowNavigation('.option input')
  function cancel() {
    void send({ payload: { option: 2 }, success: 'Rascunho guardado sem implementação.', status: 'denied' })
  }
  function submit(submitEvent: React.FormEvent) {
    submitEvent.preventDefault()
    const picked = (submitEvent.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>(
      '[name="draft"]:checked',
    )!
    void send({
      payload: { option: Number(picked.value) },
      success: `Decisão enviada: ${event.options[Number(picked.value)]?.label}.`,
      status: 'answered',
    })
  }
  return (
    <div ref={navRef}>
      <form onSubmit={submit}>
        <div className="interaction-heading flex justify-between">
          <div>
            <h2 className={INTERACTION_TITLE}>Sem consenso · rascunho preservado</h2>
            <p className={INTERACTION_SUBTITLE}>
              Não houve acordo; o último plano válido ficou guardado como rascunho da rodada{' '}
              {event.roundOfOrigin} e pode estar desatualizado.
            </p>
          </div>
          {!resolved && (
            <button className={CLOSE_BUTTON} type="button" onClick={cancel} aria-label="Encerrar">
              ×
            </button>
          )}
        </div>
        <div className="message-card permission-plan draft-plan rounded-xs border border-line bg-canvas p-2.5">
          <h3 className="m-0 mb-2 text-sm">Rascunho sem consenso</h3>
          <pre className="m-0 whitespace-pre-wrap font-mono text-xs text-ink-primary">{event.plan}</pre>
        </div>
        <section className="question-block border-t border-line py-2.5 first:border-t-0">
          {event.options.map((option, index) => (
            <label className="option my-1.25 flex cursor-pointer gap-2 rounded-xs border border-line bg-canvas p-2 transition-colors hover:border-action has-[:checked]:border-action has-[:checked]:bg-action-soft" key={index}>
              <input className="mt-0.5 accent-action" type="radio" name="draft" value={index} defaultChecked={index === 0} />
              <span className="block flex-1">
                <strong className="block text-xs">{option.label}</strong>
                <span className="mt-px block text-[11px] text-ink-muted">{option.description}</span>
              </span>
            </label>
          ))}
        </section>
        {!resolved && (
          <div className={INTERACTION_ACTIONS}>
            <button className={DANGER_BUTTON} type="button" onClick={cancel}>
              Encerrar
            </button>
            <button className={PRIMARY_BUTTON} type="submit">
              Prosseguir
            </button>
          </div>
        )}
      </form>
    </div>
  )
}

/**
 * Portão humano do Consenso (herdado do antigo modo Planejamento). O humano
 * decide o destino do plano acordado: Aprovar libera a implementação;
 * Corrigir e Redirecionar exigem o texto do humano — é ele quem instrui o
 * próximo ciclo do debate. A faixa ao lado dos botões diz quanto o turno já
 * custou: uma decisão que pode gastar dinheiro precisa dizer quanto, ali mesmo.
 */
function PlanDecisionBody({
  event,
  resolved,
  send,
  turnCostUsd,
}: {
  event: PlanDecisionEvent
  resolved: boolean
  send: (outcome: ReplyOutcome) => Promise<void>
  turnCostUsd: number | null
}) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  function decide(choice: 'approve' | 'revise' | 'redirect') {
    if (choice !== 'approve' && text.trim().length === 0) {
      setError(
        choice === 'revise'
          ? 'Descreva o que corrigir no plano antes de enviar.'
          : 'Descreva para onde redirecionar o trabalho antes de enviar.',
      )
      return
    }
    setError(null)
    const success =
      choice === 'approve'
        ? 'Plano aprovado; seguindo para a implementação.'
        : choice === 'revise'
          ? 'Correção enviada; um novo plano será proposto.'
          : 'Redirecionamento enviado.'
    void send({
      // approve não carrega texto, pelo contrato.
      payload: choice === 'approve' ? { choice } : { choice, text: text.trim() },
      success,
      status: 'answered',
    })
  }

  return (
    <div>
      <h2 className={INTERACTION_TITLE}>Plano acordado · decisão sua</h2>
      <p className={INTERACTION_SUBTITLE}>{event.message}</p>

      <div className="message-card permission-plan plan-decision-plan rounded-xs border border-line bg-canvas p-2.5">
        <h3 className="m-0 mb-2 text-sm">Proposta</h3>
        <pre className="m-0 whitespace-pre-wrap font-mono text-xs text-ink-primary">{event.plan}</pre>
      </div>

      {event.improvements && event.improvements.length > 0 && (
        <div className="message-card plan-decision-improvements mt-2.5 rounded-xs border border-line bg-canvas p-2.5">
          <h3 className="m-0 mb-1.5 text-xs font-semibold text-ink-secondary">Melhorias dos participantes</h3>
          <ul className="m-0 list-disc pl-4 text-xs text-ink-primary space-y-1">
            {event.improvements.map((imp, idx) => (
              <li key={idx} className="whitespace-pre-wrap">{imp}</li>
            ))}
          </ul>
        </div>
      )}

      {!resolved && (
        <>
          <p className="mt-2 text-xs text-ink-secondary">Aprovar libera a implementação do plano; corrigir ou redirecionar reabre o debate com a sua direção.</p>
          <label className={FIELD_LABEL} htmlFor={`plan-decision-text-${event.id}`}>
            Se corrigir ou redirecionar, descreva aqui — o texto vai para o próximo turno
          </label>
          <textarea
            className={`${FORM_FIELD} min-h-20 resize-y`}
            id={`plan-decision-text-${event.id}`}
            rows={3}
            value={text}
            onChange={changeEvent => setText(changeEvent.target.value)}
            placeholder="Ex.: trocar a fila por Redis; focar só no endpoint de exportação…"
          />
          {error && (
            <p className="mt-2 text-xs text-danger" role="alert">
              {error}
            </p>
          )}
          <div className={`${INTERACTION_ACTIONS} plan-decision-actions`}>
            <div className="decision-cost-band mr-auto rounded-xs border border-warning/30 bg-warning-soft px-2 py-1.5 text-[11px] text-ink-secondary" role="note">
              Custo acumulado do turno:{' '}
              <strong className="text-warning">{turnCostUsd === null ? 'indisponível' : `US$ ${turnCostUsd.toFixed(2).replace('.', ',')}`}</strong>
              {turnCostUsd === null && (
                <small className="text-[10px]"> disponível a partir da próxima versão do servidor.</small>
              )}
            </div>
            {/* Aprovar libera a implementação — com revisores, eles vêm antes dela. */}
            <button className={PRIMARY_BUTTON} type="button" data-choice="approve" onClick={() => decide('approve')}>
              Aprovar plano
            </button>
            <button className={INTERACTION_BUTTON} type="button" data-choice="revise" onClick={() => decide('revise')}>
              Corrigir
            </button>
            <button className={INTERACTION_BUTTON} type="button" data-choice="redirect" onClick={() => decide('redirect')}>
              Redirecionar
            </button>
          </div>
        </>
      )}
    </div>
  )
}
