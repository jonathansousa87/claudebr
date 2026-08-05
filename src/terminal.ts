import type { Interface } from 'node:readline/promises'
import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import type { Translator } from './translator.js'

type QuestionOption = {
  label: string
  description?: string
}

type ClaudeQuestion = {
  question: string
  header?: string
  options?: QuestionOption[]
  multiSelect?: boolean
}

type AskUserInput = {
  questions?: ClaudeQuestion[]
}

type PermissionContext = {
  suggestions?: PermissionUpdate[]
}

export class TerminalInteraction {
  constructor(
    private readonly terminal: Interface,
    private readonly translator: Translator,
  ) {}

  async handleQuestion(rawInput: Record<string, unknown>) {
    const input = rawInput as AskUserInput
    const questions = input.questions ?? []
    const answers: Record<string, string> = {}

    for (const question of questions) {
      const title = await this.translator.translate(question.question, 'auto', 'pt')
      process.stdout.write(`\n? ${title}\n`)

      const translatedOptions = await Promise.all(
        (question.options ?? []).map(async option => ({
          original: option,
          label: await this.translator.translate(option.label, 'auto', 'pt'),
          description: option.description
            ? await this.translator.translate(option.description, 'auto', 'pt')
            : '',
        })),
      )
      translatedOptions.forEach((option, index) => {
        const detail = option.description ? ` — ${option.description}` : ''
        process.stdout.write(`  ${index + 1}) ${option.label}${detail}\n`)
      })

      const hint = question.multiSelect
        ? 'Escolha números separados por vírgula ou escreva outra resposta: '
        : 'Escolha um número ou escreva outra resposta: '
      const rawAnswer = (await this.terminal.question(hint)).trim()
      const indexes = rawAnswer
        .split(',')
        .map(value => Number(value.trim()) - 1)
        .filter(index => Number.isInteger(index) && translatedOptions[index])

      if (indexes.length > 0) {
        answers[question.question] = indexes
          .map(index => translatedOptions[index]!.original.label)
          .join(', ')
      } else {
        answers[question.question] = await this.translator.translate(rawAnswer, 'pt', 'en')
      }
    }

    return {
      behavior: 'allow' as const,
      updatedInput: { ...rawInput, answers },
    }
  }

  async handlePermission(
    toolName: string,
    input: Record<string, unknown>,
    context: PermissionContext,
  ) {
    process.stdout.write(`\n⚠ Claude quer usar ${toolName}\n`)
    await this.printPermissionDetails(input)
    const persistentRules = (context.suggestions ?? []).filter(
      suggestion => suggestion.destination === 'localSettings',
    )
    process.stdout.write('  1) Permitir uma vez\n')
    if (persistentRules.length) process.stdout.write('  2) Permitir sempre\n')
    process.stdout.write('  3) Negar\n')
    const choice = (await this.terminal.question('Escolha: ')).trim()

    if (choice === '1') {
      return { behavior: 'allow' as const, updatedInput: input }
    }
    if (choice === '2' && persistentRules.length) {
      return {
        behavior: 'allow' as const,
        updatedInput: input,
        updatedPermissions: persistentRules,
      }
    }

    const reason = (await this.terminal.question('Motivo (opcional): ')).trim()
    const englishReason = reason
      ? await this.translator.translate(reason, 'pt', 'en')
      : 'User denied this action.'
    return { behavior: 'deny' as const, message: englishReason }
  }

  private async printPermissionDetails(input: Record<string, unknown>): Promise<void> {
    const shown = { ...input }
    if (typeof shown.description === 'string') {
      shown.description = await this.translator.translate(shown.description, 'auto', 'pt')
    }
    process.stdout.write(`${JSON.stringify(shown, null, 2)}\n`)
  }
}
