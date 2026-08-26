import { formatFileSize } from '@/lib/format'
import type { LibrarySelection } from '../PromptLibrary'
import type { LocalAttachment } from './attachments'

function InstructionChip({ title, onRemove }: { title: string; onRemove: () => void }) {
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
  return (
    <>
      {(librarySelection.templates.length > 0 || librarySelection.skills.length > 0) && (
        <div className="instruction-list" id="instruction-list">
          {librarySelection.templates.map(template => (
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
            <div className="instruction-chip skill-chip" key={skill.id}>
              <span>
                <small>{skill.stageLabel}</small> <strong>{skill.title}</strong>
              </span>
              <button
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
