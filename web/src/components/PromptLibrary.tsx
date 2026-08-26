import { useState } from 'react'
import { Check } from 'lucide-react'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { EmptyState } from '@/components/product/EmptyState'
import { MOCK_SKILLS, PROMPT_TEMPLATES, SKILL_STAGES } from '@/data/prompts'
import type { PromptTemplate } from '@/data/prompts'

/**
 * Ações preparadas e skills — portado de `web/prompt-library.js`, redesenhado
 * na M3 do PLANO-UI-MELHORIAS como `Command` (busca) em vez de mural fixo.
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

  const selectedCount = selection.templates.length + selection.skills.length

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Filtrar ações e skills…" />
      <p className="sr-only" role="status">
        {status}
      </p>
      <CommandList>
        <CommandEmpty>
          <EmptyState kind="skills" className="min-h-[180px] border-0 bg-transparent p-4" />
        </CommandEmpty>
        <CommandGroup heading="Ações preparadas">
          {PROMPT_TEMPLATES.map(template => (
            <HoverCard key={template.title} openDelay={250}>
              <HoverCardTrigger asChild>
                <CommandItem
                  value={`${template.title} ${template.description}`}
                  className={selection.templates.includes(template) ? 'selected' : undefined}
                  onSelect={() => toggleTemplate(template)}
                >
                  {selection.templates.includes(template) ? (
                    <Check aria-hidden="true" className="size-4 shrink-0" />
                  ) : (
                    <span className="size-4 shrink-0" aria-hidden="true" />
                  )}
                  {template.title}
                </CommandItem>
              </HoverCardTrigger>
              <HoverCardContent side="right" align="start">
                {template.description}
              </HoverCardContent>
            </HoverCard>
          ))}
        </CommandGroup>

        {SKILL_STAGES.map(stage => {
          const stageSkills = MOCK_SKILLS.filter(skill => skill.stage === stage.id)
          if (!stageSkills.length) return null
          return (
            <CommandGroup key={stage.id} heading={stage.label}>
              {stageSkills.map(skill => (
                <HoverCard key={skill.id} openDelay={250}>
                  <HoverCardTrigger asChild>
                    <CommandItem
                      value={`${skill.title} ${skill.description}`}
                      data-skill-id={skill.id}
                      data-stage={stage.id}
                      className={selection.skills.includes(skill) ? 'selected' : undefined}
                      onSelect={() => toggleSkill(skill)}
                    >
                      {selection.skills.includes(skill) ? (
                        <Check aria-hidden="true" className="size-4 shrink-0" />
                      ) : (
                        <span className="size-4 shrink-0" aria-hidden="true" />
                      )}
                      {skill.title}
                    </CommandItem>
                  </HoverCardTrigger>
                  <HoverCardContent side="right" align="start">
                    {skill.description}
                  </HoverCardContent>
                </HoverCard>
              ))}
            </CommandGroup>
          )
        })}
      </CommandList>
      <div className="command-footer border-t border-line px-3 py-2 text-xs text-ink-muted">
        {selectedCount} selecionada{selectedCount === 1 ? '' : 's'} · Enter alterna · Esc fecha
      </div>
    </CommandDialog>
  )
}
