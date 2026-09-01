#!/usr/bin/env node

import { query } from '@anthropic-ai/claude-agent-sdk'
import { createInterface } from 'node:readline/promises'
import { resolve } from 'node:path'
import { stdin, stdout } from 'node:process'
import { TerminalInteraction } from './terminal.js'
import {
  PORTUGUESE_RESPONSE_INSTRUCTIONS,
  Translator,
  translateUserInput,
} from './translator.js'
import {
  assertProviderProfileReady,
  claudeProfileSdkOptions,
  defaultClaudeProviderProfiles,
  validateClaudeProviderProfiles,
} from './provider-profiles.js'

type CliConfig = {
  cwd: string
  model?: string
  translate: boolean
  prompt?: string
  help: boolean
}

function parseArgs(args: string[]): CliConfig {
  const promptParts: string[] = []
  const config: CliConfig = { cwd: process.cwd(), translate: true, help: false }

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!
    if (arg === '-h' || arg === '--help') config.help = true
    else if (arg === '--no-translate') config.translate = false
    else if (arg === '--cwd') config.cwd = resolve(args[++index] ?? '')
    else if (arg === '--model') config.model = args[++index]
    else promptParts.push(arg)
  }
  if (promptParts.length) config.prompt = promptParts.join(' ')
  return config
}

function printHelp(): void {
  process.stdout.write(`claudebr [opções] [prompt]\n\n`)
  process.stdout.write('  --cwd <diretório>  diretório de trabalho do Claude\n')
  process.stdout.write('  --model <modelo>   modelo ou alias do Claude Code\n')
  process.stdout.write('  --no-translate     não traduz o prompt de entrada\n')
  process.stdout.write('  -h, --help         mostra esta ajuda\n')
}

function textBlocks(message: unknown): string[] {
  if (!message || typeof message !== 'object' || !('message' in message)) return []
  const apiMessage = (message as { message?: { content?: unknown[] } }).message
  if (!Array.isArray(apiMessage?.content)) return []
  return apiMessage.content.flatMap(block => {
    if (!block || typeof block !== 'object') return []
    const value = block as { type?: string; text?: string }
    return value.type === 'text' && value.text ? [value.text] : []
  })
}

async function main(): Promise<void> {
  const config = parseArgs(process.argv.slice(2))
  if (config.help) {
    printHelp()
    return
  }

  const providerProfiles = defaultClaudeProviderProfiles()
  const providerStatuses = await validateClaudeProviderProfiles(providerProfiles)
  assertProviderProfileReady(providerStatuses.primary)
  const primarySdkOptions = claudeProfileSdkOptions(providerProfiles.primary)

  const translator = new Translator(fetch, config.translate)
  translator.setFailureHandler(failure => {
    const status = failure.status ? `HTTP ${failure.status}` : failure.message
    process.stderr.write(
      `Tradução externa indisponível (${status}); o Claude continuará em português nativo.\n`,
    )
  })
  const terminal = createInterface({ input: stdin, output: stdout })
  const interaction = new TerminalInteraction(terminal, translator)
  let sessionId: string | undefined

  const runTurn = async (portuguesePrompt: string): Promise<void> => {
    const prompt = await translateUserInput(translator, portuguesePrompt, config.translate)
    let printed = false
    let sawResult = false

    for await (const message of query({
      prompt,
      options: {
        ...primarySdkOptions,
        cwd: config.cwd,
        model: config.model,
        resume: sessionId,
        systemPrompt: {
          type: 'preset',
          preset: 'claude_code',
          append: PORTUGUESE_RESPONSE_INSTRUCTIONS,
        },
        canUseTool: async (toolName, input, context) => {
          const safeInput = input as Record<string, unknown>
          if (toolName === 'AskUserQuestion') {
            return interaction.handleQuestion(safeInput)
          }
          return interaction.handlePermission(toolName, safeInput, context)
        },
      },
    })) {
      if (message.type === 'system' && message.subtype === 'api_retry') {
        process.stderr.write(
          `Claude Code reconectando (${message.attempt}/${message.max_retries})…\n`,
        )
      }
      if ('session_id' in message && typeof message.session_id === 'string') {
        sessionId = message.session_id
      }
      if (message.type === 'assistant') {
        for (const block of textBlocks(message)) {
          process.stdout.write(`${printed ? '\n' : ''}${block.trim()}\n`)
          printed = true
        }
      }
      // Some Claude Code/SDK combinations only expose the final text on the
      // result event. Keep this fallback so a successful turn is never blank.
      if (message.type === 'result' && message.subtype === 'success' && !printed) {
        process.stdout.write(`${message.result.trim()}\n`)
        printed = true
      }
      if (message.type === 'result' && message.subtype !== 'success') {
        const detail = JSON.stringify(message.errors)
        process.stderr.write(`Claude Code terminou com erro: ${detail}\n`)
      }
      if (message.type === 'result') sawResult = true
    }
    if (!sawResult) {
      throw new Error('Claude Code encerrou a sessão sem enviar um resultado.')
    }
  }

  try {
    if (config.prompt) {
      await runTurn(config.prompt)
      return
    }

    process.stdout.write('claudebr — português ↔ inglês  (/sair para encerrar)\n')
    while (true) {
      const prompt = (await terminal.question('\nVocê: ')).trim()
      if (!prompt) continue
      if (prompt === '/sair' || prompt === '/exit') break
      await runTurn(prompt)
    }
  } finally {
    terminal.close()
  }
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`Erro: ${message}\n`)
  process.exitCode = 1
})
