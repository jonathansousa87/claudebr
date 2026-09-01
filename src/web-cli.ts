#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import {
  defaultRemoteTranslationCacheUrl,
  translationCacheUrl,
} from './translation-cache.js'
import { createWebServer } from './web-server.js'

type Config = {
  cwd: string
  host: string
  port: number
  model?: string
  translationCacheUrl?: string
  translate: boolean
  open: boolean
}

function parseArgs(args: string[]): Config {
  const config: Config = {
    cwd: process.cwd(),
    host: '127.0.0.1',
    port: 4317,
    translationCacheUrl: defaultRemoteTranslationCacheUrl(),
    translate: true,
    open: true,
  }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--cwd') config.cwd = resolve(args[++index] ?? '')
    else if (arg === '--host') config.host = args[++index] ?? config.host
    else if (arg === '--port') config.port = Number(args[++index] ?? config.port)
    else if (arg === '--model') config.model = args[++index]
    else if (arg === '--translation-cache-url') {
      const selected = translationCacheUrl(args[++index])
      if (!selected) throw new Error('URL do histórico SQLite inválida.')
      config.translationCacheUrl = selected
    }
    else if (arg === '--no-translate') config.translate = false
    else if (arg === '--no-open') config.open = false
    else if (arg === '-h' || arg === '--help') {
      process.stdout.write(`claudebr [opções]\n\n`)
      process.stdout.write('  --cwd <diretório>  diretório de trabalho do Claude\n')
      process.stdout.write('  --model <modelo>   modelo inicial ou alias\n')
      process.stdout.write('  --translation-cache-url <URL>  histórico SQLite no Docker\n')
      process.stdout.write('  --port <porta>     porta local (padrão: 4317)\n')
      process.stdout.write('  --no-open          não abre o navegador automaticamente\n')
      process.stdout.write('  --no-translate     desativa a tradução dos prompts de entrada\n')
      process.exit(0)
    }
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65_535) {
    throw new Error('A porta precisa ser um número entre 1 e 65535.')
  }
  return config
}

function openBrowser(url: string): void {
  const command =
    process.platform === 'win32'
      ? { file: 'cmd.exe', args: ['/c', 'start', '', url] }
      : process.platform === 'darwin'
        ? { file: 'open', args: [url] }
        : { file: 'xdg-open', args: [url] }
  const child = spawn(command.file, command.args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.on('error', () => {})
  child.unref()
}

const config = parseArgs(process.argv.slice(2))
if (config.translationCacheUrl) {
  const healthUrl = `${config.translationCacheUrl}/health`
  try {
    const response = await fetch(healthUrl, { signal: AbortSignal.timeout(5_000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`O cache Docker não respondeu em ${healthUrl}: ${detail}`)
  }
}
const server = createWebServer(config)
let shuttingDown = false
const shutdown = (): void => {
  if (shuttingDown) return
  shuttingDown = true
  void server.closeGracefully()
    .then(() => {
      process.exitCode = 0
    })
    .catch(error => {
      process.stderr.write(`Não foi possível encerrar o claudebr: ${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
    })
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
server.listen(config.port, config.host, () => {
  const url = `http://${config.host}:${config.port}`
  process.stdout.write(`claudebr aberto em ${url}\n`)
  process.stdout.write(`Projeto: ${config.cwd}\n`)
  process.stdout.write('Pressione Ctrl+C para encerrar.\n')
  if (config.open) openBrowser(url)
})

server.on('error', error => {
  process.stderr.write(`Não foi possível iniciar o claudebr: ${error.message}\n`)
  process.exitCode = 1
})
