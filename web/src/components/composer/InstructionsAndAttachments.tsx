import { formatFileSize } from '@/lib/format'
import type { LibrarySelection } from '../PromptLibrary'
import type { LocalAttachment } from './attachments'

function InstructionChip({ title, onRemove }: { title: string; onRemove: () => void }) {
  return (
    <div className="instruction-chip static flex items-center gap-1.5 rounded-xs border border-consensus/30 bg-consensus-soft px-2 py-0.5 pl-2.25 text-[11px] font-semibold text-consensus">
      <span>
        <strong>{title}</strong>
      </span>
      <button className="grid size-4 place-items-center rounded-full border-0 bg-transparent text-[13px] leading-none opacity-70 hover:bg-consensus/20 hover:opacity-100" type="button" aria-label={`Remover instrução ${title}`} onClick={onRemove}>
        ×
      </button>
    </div>
  )
}

/** Chips de skill/instrução escolhidas e prévias de anexo — feedback permanente acima da caixa de texto. */
export function InstructionsAndAttachments({
  librarySelection,
  onLibrarySelectionChange,
  attachments,
  onRemoveAttachment,
}: {
  librarySelection: LibrarySelection
  onLibrarySelectionChange: (next: LibrarySelection) => void
  attachments: LocalAttachment[]
  onRemoveAttachment: (id: string) => void
}) {
  const hasTemplates = (librarySelection?.templates?.length ?? 0) > 0
  const hasSkills = (librarySelection?.skills?.length ?? 0) > 0

  return (
    <>
      {(hasTemplates || hasSkills) && (
        <div className="instruction-list flex flex-wrap gap-1.5 px-3.5 pt-2.5" id="instruction-list">
          {librarySelection?.templates?.map(template => (
            <InstructionChip
              key={template.title}
              title={template.title}
              onRemove={() =>
                onLibrarySelectionChange({
                  ...librarySelection,
                  templates: librarySelection.templates.filter(item => item !== template),
                })
              }
            />
          ))}
          {librarySelection.skills.map(skill => (
            <div className="instruction-chip skill-chip flex items-center gap-1.5 rounded-xs border border-codex/30 bg-codex-soft px-2 py-0.5 pl-2.25 text-[11px] font-semibold text-codex" key={skill.id}>
              <span>
                <small className="mr-1 inline-block text-[9px] uppercase tracking-[0.04em] text-codex">{skill.stageLabel}</small> <strong>{skill.title}</strong>
              </span>
              <button
                className="grid size-4 place-items-center rounded-full border-0 bg-transparent text-[13px] leading-none opacity-70 hover:bg-codex/20 hover:opacity-100"
                type="button"
                aria-label={`Remover skill ${skill.title}`}
                onClick={() =>
                  onLibrarySelectionChange({
                    ...librarySelection,
                    skills: librarySelection.skills.filter(item => item.id !== skill.id),
                  })
                }
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <div className={`attachment-list flex gap-2 overflow-x-auto px-3.5 pb-0.5 pt-2${attachments.length ? '' : ' hidden'}`} id="attachment-list">
        {attachments.map(attachment => (
          <div className="attachment-item relative flex min-w-40 max-w-55 items-center gap-1.5 rounded-sm border border-line bg-surface px-1.5 py-1 pr-7" key={attachment.id}>
            {attachment.previewUrl ? (
              <img className="size-[34px] shrink-0 rounded-xs object-cover" src={attachment.previewUrl} alt={attachment.file.name || 'Prévia da imagem'} />
            ) : (
              <span className="attachment-file-icon grid size-8 shrink-0 place-items-center rounded-xs bg-action-soft text-[10px] font-extrabold text-action-hover">
                {attachment.mediaType === 'application/pdf' ? 'PDF' : '</>'}
              </span>
            )}
            <span>
              <strong className="block overflow-hidden text-ellipsis whitespace-nowrap text-[11px]">{attachment.file.name || 'Imagem colada'}</strong>
              <small className="mt-0.5 block text-[10px] text-ink-muted">{formatFileSize(attachment.file.size)}</small>
            </span>
            <button
              className="absolute right-0.75 top-0.75 grid size-[22px] place-items-center rounded-xs border-0 bg-transparent text-[15px] text-ink-muted hover:text-danger"
              type="button"
              aria-label={`Remover ${attachment.file.name || 'imagem'}`}
              onClick={() => onRemoveAttachment(attachment.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </>
  )
}
