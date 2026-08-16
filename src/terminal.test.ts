import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'
import type { Interface } from 'node:readline/promises'
import { TerminalInteraction } from './terminal.js'
import { Translator } from './translator.js'

function fakeTerminal(answers: string[]): Interface {
  return {
    question: async () => answers.shift() ?? '',
  } as unknown as Interface
}

let originalWrite: typeof process.stdout.write

beforeEach(() => {
  originalWrite = process.stdout.write.bind(process.stdout)
  process.stdout.write = (() => true) as typeof process.stdout.write
})

afterEach(() => {
  process.stdout.write = originalWrite
})

describe('questions', () => {
  test('returns a selected label without translating model output', async () => {
    const failOnTranslation = (async () => {
      throw new Error('output must not be sent to Google')
    }) as unknown as typeof fetch
    const interaction = new TerminalInteraction(
      fakeTerminal(['2']),
      new Translator(failOnTranslation),
    )
    const result = await interaction.handleQuestion({
      questions: [
        {
          question: 'Which database?',
          options: [{ label: 'SQLite' }, { label: 'PostgreSQL' }],
          multiSelect: false,
        },
      ],
    })

    assert.deepEqual(result.updatedInput.answers, {
      'Which database?': 'PostgreSQL',
    })
  })

  test('supports selecting more than one option', async () => {
    const interaction = new TerminalInteraction(
      fakeTerminal(['1, 2']),
      new Translator(fetch, false),
    )
    const result = await interaction.handleQuestion({
      questions: [
        {
          question: 'Which checks?',
          options: [{ label: 'Tests' }, { label: 'Lint' }],
          multiSelect: true,
        },
      ],
    })

    assert.deepEqual(result.updatedInput.answers, {
      'Which checks?': 'Tests, Lint',
    })
  })
})

describe('permissions', () => {
  test('allows a tool once without translating its description or changing its input', async () => {
    const failOnTranslation = (async () => {
      throw new Error('output must not be sent to Google')
    }) as unknown as typeof fetch
    const interaction = new TerminalInteraction(
      fakeTerminal(['1']),
      new Translator(failOnTranslation),
    )
    const input = { command: 'bun test', description: 'Executar os testes' }
    assert.deepEqual(await interaction.handlePermission('Bash', input, {}), {
      behavior: 'allow',
      updatedInput: input,
    })
  })

  test('persists only local settings suggestions', async () => {
    const interaction = new TerminalInteraction(
      fakeTerminal(['2']),
      new Translator(fetch, false),
    )
    const localRule = {
      type: 'addRules' as const,
      rules: [{ toolName: 'Bash', ruleContent: 'bun test' }],
      behavior: 'allow' as const,
      destination: 'localSettings' as const,
    }
    const sessionRule = { ...localRule, destination: 'session' as const }
    const input = { command: 'bun test' }
    assert.deepEqual(
      await interaction.handlePermission('Bash', input, {
        suggestions: [localRule, sessionRule],
      }),
      {
        behavior: 'allow',
        updatedInput: input,
        updatedPermissions: [localRule],
      },
    )
  })

  test('denies with a default English explanation', async () => {
    const interaction = new TerminalInteraction(
      fakeTerminal(['3', '']),
      new Translator(fetch, false),
    )
    assert.deepEqual(await interaction.handlePermission('Write', {}, {}), {
      behavior: 'deny',
      message: 'User denied this action.',
    })
  })
})
