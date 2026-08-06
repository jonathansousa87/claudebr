import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { PersistentTranslationCache } from './translation-cache.js'

const MAX_CACHE_REQUEST_BYTES = 32 * 1024 * 1024

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(value))
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_CACHE_REQUEST_BYTES) throw new Error('Cache request is too large')
    chunks.push(buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
}

export function createCacheServer(databasePath: string) {
  const cache = new PersistentTranslationCache(databasePath)
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://localhost')
      if (request.method === 'GET' && url.pathname === '/health') {
        sendJson(response, 200, { ok: true })
        return
      }
      if (request.method === 'POST' && url.pathname === '/get') {
        const body = await readJson(request)
        if (typeof body.key !== 'string') {
          sendJson(response, 400, { error: 'Cache key must be a string' })
          return
        }
        sendJson(response, 200, { value: cache.get(body.key) })
        return
      }
      if (request.method === 'POST' && url.pathname === '/set') {
        const body = await readJson(request)
        if (typeof body.key !== 'string' || typeof body.value !== 'string') {
          sendJson(response, 400, { error: 'Cache key and value must be strings' })
          return
        }
        cache.set(body.key, body.value)
        sendJson(response, 200, { ok: true })
        return
      }
      sendJson(response, 404, { error: 'Not found' })
    } catch (error) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  })
  server.on('close', () => cache.close())
  return server
}
