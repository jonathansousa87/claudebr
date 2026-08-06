#!/usr/bin/env node

import { resolve } from 'node:path'
import { createCacheServer } from './cache-server.js'
import { defaultTranslationCachePath } from './translation-cache.js'

type CacheConfig = {
  host: string
  port: number
  path: string
}

function parseArgs(args: string[]): CacheConfig {
  const config: CacheConfig = {
    host: '127.0.0.1',
    port: 4318,
    path: defaultTranslationCachePath(),
  }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--host') config.host = args[++index] ?? config.host
    else if (arg === '--port') config.port = Number(args[++index] ?? config.port)
    else if (arg === '--path') config.path = resolve(args[++index] ?? config.path)
    else throw new Error(`Opção desconhecida: ${arg}`)
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65_535) {
    throw new Error('A porta precisa ser um número entre 1 e 65535.')
  }
  return config
}

const config = parseArgs(process.argv.slice(2))
const server = createCacheServer(config.path)
server.listen(config.port, config.host, () => {
  process.stdout.write(`Cache de tradução em http://${config.host}:${config.port}\n`)
  process.stdout.write(`SQLite: ${config.path}\n`)
})
server.on('error', error => {
  process.stderr.write(`Não foi possível iniciar o cache: ${error.message}\n`)
  process.exitCode = 1
})

const shutdown = () => server.close()
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
