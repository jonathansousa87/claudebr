import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

import type { JsonObject, RpcRequest } from './acp/acp-client.js'
import {
  assessClaudeCodePermission,
  type ClaudeCodePermissionEvaluation,
} from './claude-code-permissions.js'

function permissionRequest(
  params: JsonObject,
  id = 1,
): RpcRequest {
  return {
    jsonrpc: '2.0',
    id,
    method: 'session/request_permission',
    params,
  }
}

function toolRequest(
  toolCall: JsonObject,
  id = 1,
): RpcRequest {
  return permissionRequest({ sessionId: 'session-1', toolCall }, id)
}

function assertDenied(evaluation: ClaudeCodePermissionEvaluation, reason: RegExp): void {
  assert.equal(evaluation.allowed, false)
  assert.equal(evaluation.automaticAllowed, false)
  assert.match(evaluation.reason, reason)
}

test('normaliza o payload oficial de Write e permite apresentar a decisão humana', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-claude-permission-'))
  try {
    const path = join(workspace, 'index.html')
    const evaluation = await assessClaudeCodePermission(
      toolRequest({
        toolCallId: 'tool-1',
        title: 'Write index.html',
        kind: 'edit',
        rawInput: { file_path: path, content: '<h1>OK</h1>' },
        locations: [{ path }],
      }),
      workspace,
    )

    assert.equal(evaluation.allowed, true)
    assert.equal(evaluation.automaticAllowed, false)
    assert.equal(evaluation.normalized.kind, 'write')
    assert.deepEqual(evaluation.pathAssessment.canonicalPaths, [path])
    assert.deepEqual(evaluation.details, {
      operation: 'write',
      toolName: 'Write index.html',
      paths: [path],
      canonicalPaths: [path],
    })
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('normaliza rawInput serializado do Claude sem expor o conteúdo no card', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-claude-permission-'))
  try {
    const path = join(workspace, 'serialized.html')
    const evaluation = await assessClaudeCodePermission(
      toolRequest({
        toolCallId: 'tool-serialized',
        title: 'Write serialized.html',
        kind: 'edit',
        rawInput: JSON.stringify({ file_path: path, content: '<h1>não registrar</h1>' }),
      }),
      workspace,
    )

    assert.equal(evaluation.allowed, true)
    assert.equal(evaluation.normalized.kind, 'write')
    assert.deepEqual(evaluation.normalized.paths, [path])
    assert.equal('content' in evaluation.details, false)
    assert.equal(JSON.stringify(evaluation.details).includes('não registrar'), false)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('permite leitura existente e marca somente leitura segura como automática', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-claude-permission-'))
  try {
    const path = join(workspace, 'README.md')
    await writeFile(path, 'ok')
    const evaluation = await assessClaudeCodePermission(
      toolRequest({
        toolCallId: 'tool-2',
        title: 'Read README.md',
        kind: 'read',
        rawInput: { file_path: path },
        locations: [{ path }],
      }),
      workspace,
    )

    assert.equal(evaluation.allowed, true)
    assert.equal(evaluation.automaticAllowed, true)
    assert.equal(evaluation.normalized.kind, 'read')
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('permite somente comando explicitamente allowlisted e nunca transforma isso em escrita', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-claude-permission-'))
  try {
    const allowed = await assessClaudeCodePermission(
      toolRequest({
        toolCallId: 'tool-3',
        title: 'Bash',
        kind: 'execute',
        rawInput: { command: 'printf CLAUDE_OK' },
      }),
      workspace,
    )
    assert.equal(allowed.allowed, true)
    assert.equal(allowed.automaticAllowed, true)
    assert.deepEqual(allowed.details.command, 'printf CLAUDE_OK')

    const denied = await assessClaudeCodePermission(
      toolRequest({
        toolCallId: 'tool-4',
        title: 'Bash',
        kind: 'execute',
        rawInput: { command: 'rm -f marker.txt' },
      }),
      workspace,
    )
    assertDenied(denied, /allowlist/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('nega parent traversal mesmo quando a resolução textual acabaria no workspace', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-claude-permission-'))
  try {
    const evaluation = await assessClaudeCodePermission(
      toolRequest({
        toolCallId: 'tool-5',
        title: 'Write ../escape.txt',
        kind: 'edit',
        rawInput: { file_path: `${workspace}/../escape.txt`, content: 'no' },
      }),
      workspace,
    )
    assertDenied(evaluation, /traversal/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('nega symlink que aponta para fora do workspace', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-claude-permission-'))
  const outside = await mkdtemp(join(tmpdir(), 'claudebr-claude-outside-'))
  try {
    const outsideFile = join(outside, 'secret.txt')
    await writeFile(outsideFile, 'secret')
    const link = join(workspace, 'linked.txt')
    await symlink(outsideFile, link)
    const evaluation = await assessClaudeCodePermission(
      toolRequest({
        toolCallId: 'tool-6',
        title: 'Read linked.txt',
        kind: 'read',
        rawInput: { file_path: link },
      }),
      workspace,
    )
    assertDenied(evaluation, /fora do workspace|symlink/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('não autoautoriza escrita, mesmo no modo automático da plataforma', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-claude-permission-'))
  try {
    const path = join(workspace, 'new.txt')
    const evaluation = await assessClaudeCodePermission(
      toolRequest({
        toolCallId: 'tool-7',
        title: 'Write new.txt',
        kind: 'edit',
        rawInput: { file_path: path, content: 'no auto grant' },
      }),
      workspace,
    )
    assert.equal(evaluation.allowed, true)
    assert.equal(evaluation.automaticAllowed, false)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('mantém motivo explícito para payload desconhecido e não lança em diretório inválido', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-claude-permission-'))
  try {
    const unknown = await assessClaudeCodePermission(
      toolRequest({ toolCallId: 'tool-8', title: 'Unknown tool', rawInput: {} }),
      workspace,
    )
    assertDenied(unknown, /operação reconhecida/i)

    const invalid = await assessClaudeCodePermission(
      toolRequest({
        toolCallId: 'tool-9',
        title: 'Read missing',
        kind: 'read',
        rawInput: { file_path: join(workspace, 'missing.txt') },
      }),
      join(workspace, 'does-not-exist'),
    )
    assertDenied(invalid, /workspace|path/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})
