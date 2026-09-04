import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

import type { JsonObject, RpcRequest } from './acp/acp-client.js'
import {
  assessAntigravityPermission,
  isAllowlistedAntigravityCommand,
  type AntigravityPermissionEvaluation,
} from './antigravity-permissions.js'
import { parseAllowlistedCommandSequence } from './acp/permission-policy.js'

function permissionRequest(params: JsonObject): RpcRequest {
  return {
    jsonrpc: '2.0',
    id: 1,
    method: 'session/request_permission',
    params,
  }
}

function writePayload(path: string): JsonObject {
  return {
    sessionId: 'session-1',
    toolCall: {
      toolCallId: 'tool-1',
      kind: 'edit',
      title: 'Run create_file?',
      content: [{ type: 'diff', newText: 'hello', path }],
      locations: [{ path }],
      rawInput: JSON.stringify({
        CodeContent: 'hello',
        Description: 'Criando arquivo de teste',
        Overwrite: true,
        TargetFile: path,
      }),
    },
    options: [
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
    ],
  }
}

function evaluationOf(
  result: Awaited<ReturnType<typeof assessAntigravityPermission>>,
): Extract<AntigravityPermissionEvaluation, { allowed: true }> {
  assert.equal(result.allowed, true)
  return result
}

test('normaliza payload real de escrita sem expor conteúdo do diff nos detalhes', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-permission-'))
  try {
    const path = join(workspace, 'src', 'login.html')
    await mkdir(join(workspace, 'src'))
    const result = evaluationOf(await assessAntigravityPermission(permissionRequest(writePayload(path)), workspace))

    assert.equal(result.normalized.kind, 'write')
    assert.deepEqual(result.normalized.paths, [path])
    assert.equal(result.details.operation, 'write')
    assert.deepEqual(result.details.paths, [path])
    assert.equal('rawPayload' in result.details, false)
    assert.equal('content' in result.details, false)
    assert.equal(result.automaticAllowed, true)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('nega escrita fora do workspace, por symlink externo e por parent traversal', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-permission-'))
  const outside = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-outside-'))
  try {
    await mkdir(join(workspace, 'src'))
    await symlink(outside, join(workspace, 'escape'))

    const outsideResult = await assessAntigravityPermission(
      permissionRequest(writePayload(join(outside, 'secret.txt'))),
      workspace,
    )
    const symlinkResult = await assessAntigravityPermission(
      permissionRequest(writePayload(join(workspace, 'escape', 'secret.txt'))),
      workspace,
    )
    const traversalResult = await assessAntigravityPermission(
      permissionRequest(writePayload(`${workspace}/src/../safe.txt`)),
      workspace,
    )

    for (const result of [outsideResult, symlinkResult, traversalResult]) {
      assert.equal(result.allowed, false)
      assert.match(result.reason ?? '', /workspace|parent|traversal|symlink/i)
    }
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('nega leitura de arquivo inexistente, mas permite apresentar escrita de leaf novo', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-permission-'))
  try {
    const missing = join(workspace, 'new.txt')
    const read = await assessAntigravityPermission(permissionRequest({
      sessionId: 'session-1',
      toolCall: { kind: 'read', rawInput: JSON.stringify({ AbsolutePath: missing }) },
    }), workspace)
    const write = evaluationOf(await assessAntigravityPermission(permissionRequest(writePayload(missing)), workspace))

    assert.equal(read.allowed, false)
    assert.match(read.reason ?? '', /path|exist/i)
    assert.equal(write.pathAssessment.allowed, true)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('permite somente comandos de terminal explicitamente allowlisted', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-permission-'))
  try {
    await writeFile(join(workspace, 'visible.txt'), 'visible')
    const safe = evaluationOf(await assessAntigravityPermission(permissionRequest({
      sessionId: 'session-1',
      toolCall: {
        kind: 'execute',
        rawInput: JSON.stringify({ CommandLine: 'printf TERMINAL_OK', Cwd: workspace }),
      },
    }), workspace))
    const safeListing = evaluationOf(await assessAntigravityPermission(permissionRequest({
      sessionId: 'session-1',
      toolCall: {
        kind: 'execute',
        rawInput: JSON.stringify({ CommandLine: `ls -la ${workspace}`, Cwd: workspace }),
      },
    }), workspace))
    const unsafe = await assessAntigravityPermission(permissionRequest({
      sessionId: 'session-1',
      toolCall: {
        kind: 'execute',
        rawInput: JSON.stringify({ CommandLine: 'rm -rf /', Cwd: workspace }),
      },
    }), workspace)
    const outsideListing = await assessAntigravityPermission(permissionRequest({
      sessionId: 'session-1',
      toolCall: {
        kind: 'execute',
        rawInput: JSON.stringify({ CommandLine: 'ls -la /tmp', Cwd: workspace }),
      },
    }), workspace)

    assert.equal(safe.automaticAllowed, true)
    assert.equal(safeListing.automaticAllowed, true)
    assert.deepEqual(safeListing.normalized.paths, [workspace])
    assert.equal(isAllowlistedAntigravityCommand('npm run check'), true)
    assert.equal(isAllowlistedAntigravityCommand('printf OK | sh'), false)
    assert.equal(isAllowlistedAntigravityCommand('/tmp/printf OK'), false)
    assert.equal(unsafe.allowed, false)
    assert.match(unsafe.reason ?? '', /allowlist|comando|workspace|fora|symlink/i)
    assert.equal(outsideListing.allowed, false)
    assert.match(outsideListing.reason ?? '', /workspace|fora|symlink|allowlist/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('permite no modo automático a inspeção `ls -lh` dentro do workspace', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-permission-'))
  try {
    const target = join(workspace, 'wireframes-v8.html')
    await writeFile(target, '<main>ok</main>')
    const result = await assessAntigravityPermission(permissionRequest({
      sessionId: 'session-1',
      toolCall: {
        kind: 'execute',
        rawInput: JSON.stringify({ CommandLine: `ls -lh ${target}`, Cwd: workspace }),
      },
    }), workspace)

    assert.equal(result.allowed, true)
    assert.equal(result.automaticAllowed, true)
    assert.deepEqual(result.normalized.paths, [target])
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('não permite que um comando mutante se apresente como leitura', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-permission-'))
  try {
    const result = await assessAntigravityPermission(permissionRequest({
      sessionId: 'session-1',
      toolCall: {
        kind: 'read',
        rawInput: JSON.stringify({ command: 'rm result.txt', Cwd: workspace }),
      },
    }), workspace)

    assert.equal(result.allowed, false)
    assert.match(result.reason ?? '', /leitura|comando|allowlist/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('modo automático permite escrita dentro do workspace quando o path é seguro', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-permission-'))
  try {
    const result = evaluationOf(await assessAntigravityPermission(
      permissionRequest(writePayload(join(workspace, 'new.txt'))),
      workspace,
    ))
    assert.equal(result.automaticAllowed, true)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('classifica somente sequências compostas de comandos já allowlisted para revisão humana', () => {
  assert.deepEqual(
    parseAllowlistedCommandSequence('npm test && ls -la .'),
    ['npm test', 'ls -la .'],
  )
  assert.equal(parseAllowlistedCommandSequence('npm test && rm -rf /'), undefined)
  assert.equal(parseAllowlistedCommandSequence('npm test || ls -la .'), undefined)
  assert.equal(parseAllowlistedCommandSequence('npm test | ls -la .'), undefined)
  assert.equal(parseAllowlistedCommandSequence(['npm', 'test', '&&', 'ls']), undefined)
})

test('um comando composto externo não vira candidato a aprovação humana', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-permission-'))
  try {
    const result = await assessAntigravityPermission(permissionRequest({
      sessionId: 'session-1',
      toolCall: {
        kind: 'execute',
        rawInput: JSON.stringify({ CommandLine: 'npm test && ls -la /tmp', Cwd: workspace }),
      },
    }), workspace)

    assert.equal(result.allowed, false)
    assert.equal('escalation' in result, false)
    assert.match(result.reason ?? '', /workspace|fora|allowlist/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})
