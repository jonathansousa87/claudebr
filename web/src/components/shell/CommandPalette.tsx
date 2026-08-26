import { useEffect } from 'react'

import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'

type CommandEntry = { name: string; description?: string; argumentHint?: string }

/** Paleta ⌘K: os mesmos comandos da sessão, navegáveis por teclado. */
export function CommandPalette({
  open,
  onOpenChange,
  commands,
  onPick,
  onOpenSkills,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  commands: CommandEntry[]
  onPick: (name: string) => void
  onOpenSkills: () => void
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        onOpenChange(!open)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, onOpenChange])

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Digite um comando…" />
      <CommandList>
        <CommandEmpty>Nenhum comando encontrado.</CommandEmpty>
        <CommandGroup heading="Ações">
          <CommandItem
            value="Skills ações preparadas"
            onSelect={() => {
              onOpenSkills()
              onOpenChange(false)
            }}
          >
            ✦ Skills
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Comandos">
          {commands.map(command => (
            <CommandItem
              key={command.name}
              value={`${command.name} ${command.description ?? ''}`}
              onSelect={() => {
                onPick(command.name)
                onOpenChange(false)
              }}
            >
              /{command.name}
              {command.description ? <small style={{ color: 'var(--text-muted)' }}>{command.description}</small> : null}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
