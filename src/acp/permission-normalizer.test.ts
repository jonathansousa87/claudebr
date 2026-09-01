import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

import {
  assessPermissionPaths,
  normalizePermissionRequest,
  sanitizePermissionPayload,
} from './permission-normalizer.js'

test('enxerga path dentro de rawInput serializado e o mantém sob o workspace', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-permission-'))
  try {
    const path = join(workspace, 'index.html')
    const request = normalizePermissionRequest({
      toolCall: {
        title: 'Creating index.html',
        rawInput: JSON.stringify({ command: 'create', path }),
      },
    })

    assert.deepEqual(request.paths, [path])
    assert.equal(request.command, 'create')
    const assessment = await assessPermissionPaths(request, workspace)
    assert.equal(assessment.allowed, true)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('nega path fora do workspace mesmo quando rawInput é JSON', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-permission-'))
  const outside = await mkdtemp(join(tmpdir(), 'claudebr-outside-'))
  try {
    const request = normalizePermissionRequest({
      toolCall: { rawInput: JSON.stringify({ command: 'create', path: join(outside, 'index.html') }) },
    })
    const assessment = await assessPermissionPaths(request, workspace)
    assert.equal(assessment.allowed, false)
    assert.match(assessment.reason ?? '', /outside/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('JSON inválido em rawInput nega com motivo e não lança exceção', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-permission-'))
  try {
    const request = normalizePermissionRequest({
      toolCall: { title: 'Creating index.html', rawInput: '{invalid json' },
    })
    const assessment = await assessPermissionPaths(request, workspace)
    assert.equal(assessment.allowed, false)
    assert.match(assessment.reason ?? '', /path/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('mantém o formato de rawInput como objeto', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-permission-'))
  try {
    const path = join(workspace, 'index.html')
    const request = normalizePermissionRequest({
      toolCall: { rawInput: { command: 'create', path } },
    })
    assert.deepEqual(request.paths, [path])
    assert.equal(request.command, 'create')
    assert.equal((await assessPermissionPaths(request, workspace)).allowed, true)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('normaliza approval do App Server sem confundir cwd com path solicitado', () => {
  const request = normalizePermissionRequest({
    itemId: 'item-1',
    threadId: 'thread-1',
    turnId: 'turn-1',
    kind: 'command',
    command: '/usr/bin/bash -lc \'sed -n "1,20p" /workspace/README.md\'',
    cwd: '/workspace',
    commandActions: [{
      type: 'read',
      path: '/workspace/README.md',
      command: 'sed -n "1,20p" /workspace/README.md',
    }],
    reason: 'ler o arquivo',
  })

  assert.equal(request.kind, 'read')
  assert.equal(request.workingDirectory, '/workspace')
  assert.deepEqual(request.paths, ['/workspace/README.md'])
  assert.equal(request.reason, 'ler o arquivo')
  assert.equal(request.command, '/usr/bin/bash -lc \'sed -n "1,20p" /workspace/README.md\'')
})

test('extrai write/network e mapeia fileChanges por suas chaves', () => {
  const request = normalizePermissionRequest({
    permissions: {
      fileSystem: {
        write: ['/workspace/new.txt'],
        read: ['/workspace/README.md'],
      },
      network: { enabled: true },
    },
    fileChanges: { '/workspace/new.txt': { type: 'add', content: 'segredo' } },
    networkApprovalContext: { host: 'example.test', protocol: 'https' },
  })

  assert.equal(request.kind, 'write')
  assert.deepEqual(request.paths, ['/workspace/new.txt', '/workspace/README.md'])
  assert.equal(request.networkHost, 'example.test')
  assert.equal(request.networkProtocol, 'https')
  assert.equal(request.networkRequested, true)
  assert.equal(JSON.stringify(request.rawPayload).includes('segredo'), false)
})

test('sanitiza payload de approval sem apagar contexto operacional', () => {
  const payload = sanitizePermissionPayload({
    command: 'printf OK',
    cwd: '/workspace',
    reason: 'teste',
    content: 'não registrar este conteúdo',
    authorization: 'token-interno',
  })

  assert.equal(payload.command, 'printf OK')
  assert.equal(payload.cwd, '/workspace')
  assert.equal(payload.reason, 'teste')
  assert.deepEqual(payload.content, { redacted: true, length: 27 })
  assert.equal(payload.authorization, '[REDACTED]')
})

test('sanitiza credencial embutida em comando antes de expor rawPayload ao decisor', () => {
  const request = normalizePermissionRequest({
    command: 'curl -H "Authorization: Bearer super-secret-value" https://example.test',
  })
  const serialized = JSON.stringify(request.rawPayload)
  assert.equal(serialized.includes('super-secret-value'), false)
  assert.match(serialized, /Bearer \[REDACTED\]/)
})

test('a avaliação comum rejeita traversal antes de canonicalizar', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-permission-'))
  try {
    const request = normalizePermissionRequest({ kind: 'write', path: `${workspace}/../escape.txt` })
    const assessment = await assessPermissionPaths(request, workspace, { allowMissingLeaf: true })
    assert.equal(assessment.allowed, false)
    assert.match(assessment.reason ?? '', /traversal/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})
