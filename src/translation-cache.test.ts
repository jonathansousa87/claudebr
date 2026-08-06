import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  defaultRemoteTranslationCacheUrl,
  RemoteTranslationCache,
  translationCacheUrl,
} from './translation-cache.js'

describe('remote translation cache', () => {
  test('only accepts an HTTP service on the local machine', () => {
    assert.equal(translationCacheUrl('http://localhost:4318'), 'http://localhost:4318')
    assert.equal(translationCacheUrl('http://127.0.0.1:4318/'), 'http://127.0.0.1:4318')
    assert.equal(translationCacheUrl('https://localhost:4318'), undefined)
    assert.equal(translationCacheUrl('http://cache.example.com:4318'), undefined)
    assert.equal(translationCacheUrl('http://localhost:4318/path'), undefined)
  })

  test('uses the Docker cache by default only for the native Windows app', () => {
    assert.equal(defaultRemoteTranslationCacheUrl('win32'), 'http://localhost:4318')
    assert.equal(defaultRemoteTranslationCacheUrl('linux'), undefined)
    assert.equal(defaultRemoteTranslationCacheUrl('darwin'), undefined)
  })

  test('stores and retrieves a translation through the Docker-compatible API', async () => {
    const entries = new Map<string, string>()
    const requests: string[] = []
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input)
      requests.push(url)
      const body = JSON.parse(String(init?.body)) as { key: string; value?: string }
      if (url.endsWith('/set')) {
        entries.set(body.key, body.value ?? '')
        return Response.json({ ok: true })
      }
      return Response.json({ value: entries.get(body.key) })
    }
    const cache = new RemoteTranslationCache('http://127.0.0.1:4318', fetchImpl)

    assert.equal(await cache.get('missing'), undefined)
    await cache.set('model\0en\0pt\0hello', 'olá')
    assert.equal(await cache.get('model\0en\0pt\0hello'), 'olá')
    assert.deepEqual(requests, [
      'http://127.0.0.1:4318/get',
      'http://127.0.0.1:4318/set',
      'http://127.0.0.1:4318/get',
    ])
  })
})
