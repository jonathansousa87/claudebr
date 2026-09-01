import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { resolve } from 'node:path'
import {
  buildPromptBlocks,
  inferMimeType,
  parseArgs,
  sanitizeWireMessage,
  type SpikeImageInput,
} from './run.js'

const images: SpikeImageInput[] = [
  { path: '/tmp/one.png', data: 'c2VjcmV0LWltYWdl', mimeType: 'image/png' },
  { path: '/tmp/two.jpg', data: 'b3RoZXI=', mimeType: 'image/jpeg' },
]

test('builds image-first and text-first ACP content without changing block order', () => {
  assert.deepEqual(buildPromptBlocks('descreva', images, 'image-first').map(block => block.type), [
    'image', 'image', 'text',
  ])
  assert.deepEqual(buildPromptBlocks('descreva', images, 'text-first').map(block => block.type), [
    'text', 'image', 'image',
  ])
  assert.equal(buildPromptBlocks('descreva', images, 'image-first')[0]?.data, 'c2VjcmV0LWltYWdl')
})

test('infers image MIME types and keeps unknown extensions explicit', () => {
  assert.equal(inferMimeType('screen.PNG'), 'image/png')
  assert.equal(inferMimeType('photo.jpeg'), 'image/jpeg')
  assert.equal(inferMimeType('photo.webp'), 'image/webp')
  assert.equal(inferMimeType('blob.bin'), 'application/octet-stream')
})

test('parses repeated image flags, block order and cancellation delay', () => {
  const parsed = parseArgs([
    '--image', 'one.png',
    '--image', '/tmp/two.jpg',
    '--image-order', 'text-first',
    '--cancel-after-ms', '250',
    '--follow-up-prompt', 'responda novamente OK',
  ])

  assert.deepEqual(parsed.imagePaths, [
    resolve('one.png'),
    '/tmp/two.jpg',
  ])
  assert.equal(parsed.imageOrder, 'text-first')
  assert.equal(parsed.cancelAfterMs, 250)
  assert.equal(parsed.followUpPrompt, 'responda novamente OK')
})

test('redacts binary image data from sanitized wire logs', () => {
  const log = sanitizeWireMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'session/prompt',
    params: { prompt: [{ type: 'image', data: 'c2VjcmV0LWltYWdl', mimeType: 'image/png' }] },
  }, '/tmp/workspace')

  assert.match(log, /BINARY_DATA_REDACTED/)
  assert.doesNotMatch(log, /c2VjcmV0LWltYWdl/)
})
