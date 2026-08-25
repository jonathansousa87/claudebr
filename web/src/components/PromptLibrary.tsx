import { useEffect, useRef, useState } from 'react'
import { MOCK_SKILLS, PROMPT_TEMPLATES, SKILL_STAGES } from '@/data/prompts'
import type { PromptTemplate } from '@/data/prompts'

/**
 * Ações preparadas e skills — portado de `web/prompt-library.js`.
 * Cards anexam chips removíveis fora da caixa de mensagem; nunca passam pelo
 * tradutor pt→en junto com o texto do usuário.
 *
 * A seleção é controlada pelo App porque o chip e o envio dependem dela.
 */

type Skill = (typeof MOCK_SKILLS)[number]

export type LibrarySelection = {
  templates: PromptTemplate[]
  skills: Skill[]
}

export const EMPTY_SELECTION: LibrarySelection = { templates: [], skills: [] }

export function PromptLibraryPanel({
  open,
  onOpenChange,
  selection,
  onSelectionChange,
  onAttachPrompt,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  selection: LibrarySelection
  onSelectionChange: (next: LibrarySelection) => void
  /** Card de ação insere o prompt na caixa? Não: vira chip. Só devolve foco. */
  onAttachPrompt: () => void
}) {
  const [status, setStatus] = useState('')
  const panelRef = useRef<HTMLElement | null>(null)

  function toggleTemplate(template: PromptTemplate) {
    const has = selection.templates.includes(template)
    onSelectionChange({
      ...selection,
      templates: has
        ? selection.templates.filter(item => item !== template)
        : [...selection.templates, template],
    })
    setStatus(has ? 'Instrução removida do envio.' : 'Instrução anexada ao envio.')
    onAttachPrompt()
  }

  function toggleSkill(skill: Skill) {
    const has = selection.skills.includes(skill)
    onSelectionChange({
      ...selection,
      skills: has ? selection.skills.filter(item => item !== skill) : [...selection.skills, skill],
    })
    setStatus(has ? 'Skill removida do envio.' : 'Skill anexada ao envio.')
    onAttachPrompt()
  }

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onOpenChange(false)
      }
    }
    panelRef.current?.addEventListener('keydown', onKeyDown)
    return () => panelRef.current?.removeEventListener('keydown', onKeyDown)
  }, [open, onOpenChange])

  return (
    <aside
      ref={panelRef}
      className={`prompt-library${open ? '' : ' hidden'}`}
      id="prompt-library"
      aria-label="Ações preparadas e Skills"
      hidden={!open}
    >
      <header>
        <div>
          <strong>Ações Preparadas &amp; Skills de Engenharia</strong>
          <span>Anexe instruções padronizadas ou ative skills por etapa de fluxo.</span>
        </div>
      </header>
      <p className="prompt-library-status" role="status">
        {status}
      </p>
      <div className="prompt-library-list">
        {PROMPT_TEMPLATES.map(template => (
          <button
            key={template.title}
            type="button"
            className={`prompt-template${selection.templates.includes(template) ? ' selected' : ''}`}
            onClick={() => toggleTemplate(template)}
          >
            <strong>{template.title}</strong>
            <span>{template.description}</span>
          </button>
        ))}
      </div>

      {/* Skills agrupadas por etapa */}
      <div className="skills-library-container">
        <header className="skills-library-header">
          <div>
            <strong>Skills por etapa</strong>
            <span>Ative habilidades especializadas para cada etapa do fluxo.</span>
          </div>
        </header>
        <div className="skills-stages-grid">
          {SKILL_STAGES.map(stage => (
            <div className="skills-stage-group" key={stage.id}>
              <div className="skills-stage-title">{stage.label}</div>
              {MOCK_SKILLS.filter(skill => skill.stage === stage.id).map(skill => (
                <button
                  key={skill.id}
                  type="button"
                  className={`prompt-template skill-template${selection.skills.includes(skill) ? ' selected' : ''}`}
                  data-skill-id={skill.id}
                  data-stage={stage.id}
                  onClick={() => toggleSkill(skill)}
                >
                  <strong>{skill.title}</strong>
                  <span>{skill.description}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </aside>
  )
}
