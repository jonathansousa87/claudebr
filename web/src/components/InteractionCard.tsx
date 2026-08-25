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
    <section className={`interaction-card ${event.kind}-interaction interaction-${status}`}>
      {body}
      {result && <div className="interaction-result">{result}</div>}
      {resolved && !result && (
        <div className="interaction-result">Decisão enviada.</div>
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
      <h2>Permissão necessária</h2>
      <p className="interaction-subtitle">Revise a ação antes de permitir que o Claude continue.</p>
      <span className="permission-tool">{event.toolName}</span>
      <div className="permission-content">
        {event.diff ? (
          <DiffPreview diff={event.diff} />
        ) : (
          <>
            {event.planHtml && (
              <div className="message-card permission-plan" dangerouslySetInnerHTML={{ __html: event.planHtml }} />
            )}
            {(!event.planHtml || Object.keys(event.details ?? {}).length > 0) && (
              <pre className="permission-details">{JSON.stringify(event.details ?? {}, null, 2)}</pre>
            )}
          </>
        )}
      </div>
      {!resolved && (
        <>
          <label className="field-label" htmlFor={`deny-reason-${event.id}`}>
            Motivo da recusa (opcional)
          </label>
          <input
            className="deny-reason"
            id={`deny-reason-${event.id}`}
            type="text"
            value={reason}
            onChange={changeEvent => setReason(changeEvent.target.value)}
          />
        </>
      )}
      {!resolved && (
        <div className="interaction-actions">
          {/* A concessão de menor alcance vem primeiro na leitura de risco. */}
          <button className="danger" type="button" data-choice="deny" onClick={() => choose('deny', 'Permissão negada.')}>
            Negar
          </button>
          <button className="primary" type="button" data-choice="once" onClick={() => choose('once', 'Permitido uma vez.')}>
            Permitir uma vez
          </button>
          {event.canSession && (
            <button type="button" data-choice="session" onClick={() => choose('session', 'Permitido nesta sessão.')}>
              Permitir nesta sessão
            </button>
          )}
          {event.canPersist && (
            <button
              className="persist"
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
        <div className="interaction-heading">
          <div>
            <h2>Claude precisa de uma decisão</h2>
            <p className="interaction-subtitle">Escolha uma opção ou escreva sua própria resposta.</p>
          </div>
          {!resolved && (
            <button className="interaction-close" type="button" onClick={cancel} aria-label="Não responder">
              ×
            </button>
          )}
        </div>
        {event.questions.map((question, questionIndex) => (
          <section className="question-block" key={questionIndex}>
            <h3>{question.question}</h3>
            {question.options.map((option, optionIndex) => (
              <label className="option" key={optionIndex}>
                <input
                  type={question.multiSelect ? 'checkbox' : 'radio'}
                  name={`question-${questionIndex}`}
                  value={optionIndex}
                />
                <span>
                  <strong>{option.label}</strong>
                  <span>{option.description}</span>
                </span>
              </label>
            ))}
            <label className="field-label" htmlFor={`free-answer-${event.id}-${questionIndex}`}>
              Outra resposta
            </label>
            <input
              className="free-answer"
              id={`free-answer-${event.id}-${questionIndex}`}
              type="text"
              name={`free-${questionIndex}`}
            />
          </section>
        ))}
        {!resolved && (
          <div className="interaction-actions">
            <button className="danger" type="button" onClick={cancel}>
              Não responder
            </button>
            <button className="primary" type="submit">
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
      <div className="interaction-heading">
        <div>
          <h2>O Codex precisa de uma resposta</h2>
          <p className="interaction-subtitle">
            {event.serverName}: {event.message}
          </p>
        </div>
        {!resolved && (
          <button className="interaction-close" type="button" onClick={cancel} aria-label="Não responder">
            ×
          </button>
        )}
      </div>

      {event.mode === 'url' && event.url && (
        <a className="elicitation-url" href={event.url} target="_blank" rel="noopener noreferrer">
          Abrir página solicitada pelo servidor MCP
        </a>
      )}

      {Object.entries(properties).map(([name, rawDefinition]) => {
        const definition = rawDefinition && typeof rawDefinition === 'object' ? rawDefinition : {}
        const enumValues = Array.isArray(definition.enum) ? definition.enum : undefined
        return (
          <label className="elicitation-field" key={name}>
            <strong>{(definition.title as string) || name}</strong>
            {definition.description ? <span>{String(definition.description)}</span> : null}
            {enumValues ? (
              <select name={name} data-elicitation-key={name} data-elicitation-type={String(definition.type ?? 'string')} required={required.has(name)}>
                {enumValues.map(value => (
                  <option key={String(value)} value={String(value)}>
                    {String(value)}
                  </option>
                ))}
              </select>
            ) : definition.type === 'boolean' ? (
              <select name={name} data-elicitation-key={name} data-elicitation-type="boolean" required={required.has(name)}>
                <option value="true">Sim</option>
                <option value="false">Não</option>
              </select>
            ) : (
              <input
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
        <div className="interaction-actions">
          <button className="danger" type="button" onClick={cancel}>
            Não responder
          </button>
          <button className="primary" type="submit">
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
  function cancel() {
    void send({ payload: { choice: 'deny' }, success: 'Plano guardado sem implementação.', status: 'denied' })
  }
  function submit(submitEvent: React.FormEvent) {
    submitEvent.preventDefault()
    const picked = (submitEvent.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>(
      '[name="implementer"]:checked',
    )!
    void send({
      payload: { option: Number(picked.value) },
      success: `Implementação com ${event.options[Number(picked.value)]?.label}.`,
      status: 'answered',
    })
  }
  return (
    <div ref={navRef}>
      <form onSubmit={submit}>
        <div className="interaction-heading">
          <div>
            <h2>Consenso alcançado · quem implementa?</h2>
            <p className="interaction-subtitle">
              O plano já está no histórico. Escolha o modelo que vai executá-lo.
            </p>
          </div>
          {!resolved && (
            <button className="interaction-close" type="button" onClick={cancel} aria-label="Não implementar agora">
              ×
            </button>
          )}
        </div>
        <section className="question-block">
          {event.options.map((option, index) => (
            <label className="option" key={index}>
              <input type="radio" name="implementer" value={index} defaultChecked={index === 0} />
              <span>
                <strong>{option.label}</strong>
                <span>{option.providerLabel}</span>
              </span>
            </label>
          ))}
        </section>
        {!resolved && (
          <div className="interaction-actions">
            <button className="danger" type="button" onClick={cancel}>
              Só o plano, não implementar
            </button>
            <button className="primary" type="submit">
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
        <div className="interaction-heading">
          <div>
            <h2>Consenso alcançado · revisores concluíram</h2>
            <p className="interaction-subtitle">Os pareceres estão no histórico. Como deseja seguir?</p>
          </div>
          {!resolved && (
            <button className="interaction-close" type="button" onClick={cancel} aria-label="Manter só o plano">
              ×
            </button>
          )}
        </div>
        <div className="review-summary">
          {(event.reviews ?? []).map((review, index) => (
            <details key={index}>
              <summary>{`Revisor ${index + 1} · ${review.providerLabel} / ${review.label}`}</summary>
              <pre>{review.parecer}</pre>
            </details>
          ))}
        </div>
        <section className="question-block">
          {event.options.map((option, index) => (
            <label className="option" key={index}>
              <input type="radio" name="review" value={index} defaultChecked={index === 0} />
              <span>
                <strong>{option.label}</strong>
                <span>{option.description}</span>
              </span>
            </label>
          ))}
        </section>
        {!resolved && (
          <div className="interaction-actions">
            <button className="danger" type="button" onClick={cancel}>
              Manter só o plano
            </button>
            <button className="primary" type="submit">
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
        <div className="interaction-heading">
          <div>
            <h2>Sem consenso · rascunho preservado</h2>
            <p className="interaction-subtitle">
              Não houve acordo; o último plano válido ficou guardado como rascunho da rodada{' '}
              {event.roundOfOrigin} e pode estar desatualizado.
            </p>
          </div>
          {!resolved && (
            <button className="interaction-close" type="button" onClick={cancel} aria-label="Encerrar">
              ×
            </button>
          )}
        </div>
        <div className="message-card permission-plan draft-plan">
          <h3>Rascunho sem consenso</h3>
          <pre>{event.plan}</pre>
        </div>
        <section className="question-block">
          {event.options.map((option, index) => (
            <label className="option" key={index}>
              <input type="radio" name="draft" value={index} defaultChecked={index === 0} />
              <span>
                <strong>{option.label}</strong>
                <span>{option.description}</span>
              </span>
            </label>
          ))}
        </section>
        {!resolved && (
          <div className="interaction-actions">
            <button className="danger" type="button" onClick={cancel}>
              Encerrar
            </button>
            <button className="primary" type="submit">
              Prosseguir
            </button>
          </div>
        )}
      </form>
    </div>
  )
}

/**
 * U6/B4 — fim do modo Planejamento. O humano decide o destino do plano;
 * nada é implementado aqui. Aprovar encerra sem texto; Corrigir e
 * Redirecionar exigem o texto do humano — é ele quem instrui o próximo
 * turno. A faixa ao lado dos botões diz quanto o turno já custou: uma
 * decisão que pode gastar dinheiro precisa dizer quanto, ali mesmo.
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
        ? 'Plano aprovado.'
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
      <h2>Fim do Planejamento · decisão sua</h2>
      <p className="interaction-subtitle">{event.message}</p>

      <div className="message-card permission-plan plan-decision-plan">
        <h3>Proposta</h3>
        <pre>{event.plan}</pre>
      </div>

      {!resolved && (
        <>
          <label className="field-label" htmlFor={`plan-decision-text-${event.id}`}>
            Se corrigir ou redirecionar, descreva aqui — o texto vai para o próximo turno
          </label>
          <textarea
            className="plan-decision-text"
            id={`plan-decision-text-${event.id}`}
            rows={3}
            value={text}
            onChange={changeEvent => setText(changeEvent.target.value)}
            placeholder="Ex.: trocar a fila por Redis; focar só no endpoint de exportação…"
          />
          {error && (
            <p className="plan-decision-error" role="alert">
              {error}
            </p>
          )}
          <div className="interaction-actions plan-decision-actions">
            <div className="decision-cost-band" role="note">
              Custo acumulado do turno:{' '}
              <strong>{turnCostUsd === null ? 'indisponível' : `US$ ${turnCostUsd.toFixed(2).replace('.', ',')}`}</strong>
              {turnCostUsd === null && (
                <small> disponível a partir da próxima versão do servidor.</small>
              )}
            </div>
            {/* Aprovar encerra sem implementar: é o caminho barato e vem primeiro. */}
            <button className="primary" type="button" data-choice="approve" onClick={() => decide('approve')}>
              Aprovar
            </button>
            <button type="button" data-choice="revise" onClick={() => decide('revise')}>
              Corrigir
            </button>
            <button type="button" data-choice="redirect" onClick={() => decide('redirect')}>
              Redirecionar
            </button>
          </div>
        </>
      )}
    </div>
  )
}
