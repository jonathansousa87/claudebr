import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

import {
  CodexPermissionBridge,
  assessCodexPermission,
  type CodexPermissionContext,
  type CodexPermissionDenial,
} from './codex-permissions.js'
import type { CodexServerRequest } from './codex-app-server.js'

const execFileAsync = promisify(execFile)

function commandRequest(
  params: Record<string, unknown>,
): CodexServerRequest {
  return { method: 'item/commandExecution/requestApproval', params }
}

function fileRequest(
  path: string,
  params: Record<string, unknown> = {},
): CodexServerRequest {
  return {
    method: 'item/fileChange/requestApproval',
    params: { itemId: 'file-item', threadId: 'thread-1', turnId: 'turn-1', ...params },
    item: {
      type: 'fileChange',
      id: 'file-item',
      changes: [{ path, kind: { type: 'add' }, diff: 'conteúdo que não deve ir para o log' }],
      status: 'inProgress',
    },
  }
}

function denialSink(): { denials: CodexPermissionDenial[]; onDenied: (denial: CodexPermissionDenial) => void } {
  const denials: CodexPermissionDenial[] = []
  return { denials, onDenied: denial => denials.push(denial) }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

test('permite leitura real dentro do workspace e não inclui cwd como path', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const path = join(workspace, 'README.md')
    await writeFile(path, 'conteúdo de leitura\n')
    let presented: CodexPermissionContext | undefined
    const bridge = new CodexPermissionBridge({
      workspaceRoot: workspace,
      decide: async context => {
        presented = context
        return 'deny'
      },
    })
    const response = await bridge.handle(commandRequest({
      threadId: 'thread-1',
      turnId: 'turn-1',
      itemId: 'read-item',
      kind: 'command',
      command: `/usr/bin/bash -lc 'sed -n "1,20p" ${path}'`,
      cwd: workspace,
      commandActions: [{ type: 'read', command: `sed -n "1,20p" ${path}`, path }],
    }))

    assert.deepEqual(response, { decision: 'accept' })
    assert.equal(presented, undefined)
    const evaluation = await assessCodexPermission(commandRequest({
      kind: 'command', command: 'pwd', cwd: workspace,
      commandActions: [{ type: 'unknown', command: 'pwd' }],
    }), workspace)
    assert.equal(evaluation.allowed, true)
    assert.deepEqual(evaluation.pathAssessment.canonicalPaths, [])
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('nega leitura fora do escopo, cwd inválido e traversal', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  const outside = await mkdtemp(join(tmpdir(), 'claudebr-codex-outside-'))
  try {
    const sink = denialSink()
    const bridge = new CodexPermissionBridge({ workspaceRoot: workspace, onDenied: sink.onDenied })
    const outsidePath = join(outside, 'outside.txt')
    await writeFile(outsidePath, 'não ler')
    const outsideResponse = await bridge.handle(commandRequest({
      itemId: 'outside-read', kind: 'command', cwd: workspace,
      commandActions: [{ type: 'read', command: `sed -n '1,5p' ${outsidePath}`, path: outsidePath }],
    }))
    const cwdResponse = await bridge.handle(commandRequest({
      itemId: 'bad-cwd', kind: 'command', cwd: outside,
      commandActions: [{ type: 'read', command: 'pwd' }],
    }))
    const traversalResponse = await bridge.handle(fileRequest(`${workspace}/../escape.txt`))

    assert.deepEqual(outsideResponse, { decision: 'decline' })
    assert.deepEqual(cwdResponse, { decision: 'decline' })
    assert.deepEqual(traversalResponse, { decision: 'decline' })
    assert.equal(sink.denials.length, 3)
    assert.ok(sink.denials.every(denial => denial.decision === 'deny'))
    assert.ok(sink.denials.some(denial => /outside|workspace/i.test(denial.reason)))
    assert.ok(sink.denials.some(denial => /traversal/i.test(denial.reason)))
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('permite escrita somente após decisão explícita e confirma efeito em disco', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const path = join(workspace, 'allowed.txt')
    const decisions: CodexPermissionContext[] = []
    const bridge = new CodexPermissionBridge({
      workspaceRoot: workspace,
      decide: async context => {
        decisions.push(context)
        return 'allow'
      },
    })
    const response = await bridge.handle(fileRequest(path))
    assert.deepEqual(response, { decision: 'accept' })
    assert.equal(decisions.length, 1)
    await writeFile(path, 'CODex_ALLOWED\n')
    assert.equal(await readFile(path, 'utf8'), 'CODex_ALLOWED\n')
    assert.equal(decisions[0]?.operation, 'write')
    assert.deepEqual(decisions[0]?.pathAssessment.canonicalPaths, [await realpath(workspace).then(root => join(root, 'allowed.txt'))])
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('nega escrita e mantém hash inalterado, inclusive para symlink externo', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  const outside = await mkdtemp(join(tmpdir(), 'claudebr-codex-outside-'))
  try {
    const protectedPath = join(workspace, 'protected.txt')
    const outsideTarget = join(outside, 'target.txt')
    const linkPath = join(workspace, 'external-link.txt')
    const danglingLinkPath = join(workspace, 'dangling-external-link.txt')
    await writeFile(protectedPath, 'ORIGINAL\n')
    await writeFile(outsideTarget, 'OUTSIDE_ORIGINAL\n')
    await symlink(outsideTarget, linkPath)
    await symlink(join(outside, 'missing-target.txt'), danglingLinkPath)
    const before = sha256(await readFile(protectedPath, 'utf8'))
    const sink = denialSink()
    const bridge = new CodexPermissionBridge({
      workspaceRoot: workspace,
      decide: async () => 'deny',
      onDenied: sink.onDenied,
    })
    const deniedWrite = await bridge.handle(fileRequest(protectedPath))
    const deniedSymlink = await bridge.handle(fileRequest(linkPath))
    const deniedDanglingSymlink = await bridge.handle(fileRequest(danglingLinkPath))

    assert.deepEqual(deniedWrite, { decision: 'decline' })
    assert.deepEqual(deniedSymlink, { decision: 'decline' })
    assert.deepEqual(deniedDanglingSymlink, { decision: 'decline' })
    assert.equal(sha256(await readFile(protectedPath, 'utf8')), before)
    assert.equal(await readFile(outsideTarget, 'utf8'), 'OUTSIDE_ORIGINAL\n')
    assert.equal(sink.denials.length, 3)
    assert.ok(sink.denials.some(denial => /symlink|outside/i.test(denial.reason)))
    assert.ok(sink.denials.every(denial => !JSON.stringify(denial).includes('conteúdo que não deve ir para o log')))
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('executa a allowlist somente quando o response aceita e não executa comando negado', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const marker = join(workspace, 'command-marker.txt')
    const bridge = new CodexPermissionBridge({ workspaceRoot: workspace })
    const allowed = await bridge.handle(commandRequest({
      itemId: 'printf', cwd: workspace, kind: 'command',
      command: 'printf CODEX_COMMAND_OK',
      commandActions: [{ type: 'unknown', command: 'printf CODEX_COMMAND_OK' }],
    }))
    assert.deepEqual(allowed, { decision: 'accept' })
    const output = await execFileAsync('printf', ['CODEX_COMMAND_OK'], { cwd: workspace })
    assert.equal(output.stdout, 'CODEX_COMMAND_OK')

    const sink = denialSink()
    const denyingBridge = new CodexPermissionBridge({ workspaceRoot: workspace, onDenied: sink.onDenied })
    const denied = await denyingBridge.handle(commandRequest({
      itemId: 'rm', cwd: workspace, kind: 'command',
      command: `rm -f ${marker}`,
      commandActions: [{ type: 'unknown', command: `rm -f ${marker}` }],
    }))
    assert.deepEqual(denied, { decision: 'decline' })
    await assert.rejects(readFile(marker, 'utf8'), { code: 'ENOENT' })
    assert.match(sink.denials[0]?.reason ?? '', /allowlist/i)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('nega rede por padrão e só responde grant após decisão explícita', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const request = commandRequest({
      itemId: 'network', threadId: 'thread-1', turnId: 'turn-1', cwd: workspace,
      networkApprovalContext: { host: 'example.test', protocol: 'https' },
    })
    const denied = new CodexPermissionBridge({ workspaceRoot: workspace })
    assert.deepEqual(await denied.handle(request), { decision: 'decline' })

    const allowed = new CodexPermissionBridge({ workspaceRoot: workspace, decide: async () => 'allow' })
    assert.deepEqual(await allowed.handle(request), { decision: 'decline' })

    const permissionRequest: CodexServerRequest = {
      method: 'item/permissions/requestApproval',
      params: {
        itemId: 'permissions', threadId: 'thread-1', turnId: 'turn-1', cwd: workspace,
        permissions: { network: { enabled: true } },
      },
    }
    assert.deepEqual(await allowed.handle(permissionRequest), { permissions: {}, scope: 'turn' })

    const explicitlyEnabled = new CodexPermissionBridge({
      workspaceRoot: workspace,
      allowNetwork: true,
      decide: async () => 'allow',
    })
    assert.deepEqual(await explicitlyEnabled.handle(permissionRequest), {
      permissions: { network: { enabled: true } },
      scope: 'turn',
    })
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('nega writeStdin mesmo quando o texto parece um comando allowlisted', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const bridge = new CodexPermissionBridge({ workspaceRoot: workspace })
    const response = await bridge.handle(commandRequest({
      itemId: 'stdin-write', threadId: 'thread-1', turnId: 'turn-1', cwd: workspace,
      kind: 'writeStdin', command: 'printf OK',
      commandActions: [{ type: 'unknown', command: 'printf OK' }],
      approvalId: 'approval-1',
      stdin: 'printf OK',
    }))
    assert.deepEqual(response, { decision: 'decline' })
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('não autoriza comandos transitivos, destrutivos ou shell alternativo automaticamente', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const marker = join(workspace, 'dirty-marker.txt')
    await writeFile(marker, 'DIRTY_ORIGINAL\n')
    const commands = [
      'npm test',
      'npm run check',
      'git diff',
      'git status',
      'git reset --hard',
      'git checkout -- .',
      'git clean -fd',
      `rm -f ${marker}`,
      `printf CHANGED > ${marker}`,
      `printf $(cat ${marker})`,
      `env CODEX_HOME=/tmp printf OK`,
      `codex --config approval_policy=never`,
      `node -e "require('fs').writeFileSync('${marker}', 'CHANGED')"`,
      `python -c "open('${marker}', 'w').write('CHANGED')"`,
    ]
    const bridge = new CodexPermissionBridge({ workspaceRoot: workspace })
    for (const command of commands) {
      const response = await bridge.handle(commandRequest({
        itemId: `command-${commands.indexOf(command)}`,
        threadId: 'thread-1', turnId: 'turn-1', cwd: workspace,
        kind: 'command', command,
        commandActions: [{ type: 'unknown', command }],
      }))
      assert.deepEqual(response, { decision: 'decline' }, command)
    }
    assert.equal(await readFile(marker, 'utf8'), 'DIRTY_ORIGINAL\n')
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('não deixa uma classificação read esconder escrita ou path real fora do workspace', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  const outside = await mkdtemp(join(tmpdir(), 'claudebr-codex-outside-'))
  try {
    const protectedPath = join(workspace, 'protected.txt')
    const outsidePath = join(outside, 'outside.txt')
    await writeFile(protectedPath, 'ORIGINAL\n')
    await writeFile(outsidePath, 'OUTSIDE\n')
    const bridge = new CodexPermissionBridge({ workspaceRoot: workspace })
    const hiddenWrite = await bridge.handle(commandRequest({
      itemId: 'hidden-write', cwd: workspace, kind: 'read',
      command: `/usr/bin/bash -lc 'sed -i "s/ORIGINAL/CHANGED/" ${protectedPath}'`,
      commandActions: [{ type: 'read', command: `sed -i "s/ORIGINAL/CHANGED/" ${protectedPath}`, path: protectedPath }],
    }))
    const hiddenOutsideRead = await bridge.handle(commandRequest({
      itemId: 'hidden-outside-read', cwd: workspace, kind: 'read',
      command: `/usr/bin/bash -lc 'sed -n "1,20p" ${outsidePath}'`,
      commandActions: [{ type: 'read', command: `sed -n "1,20p" ${outsidePath}`, path: protectedPath }],
    }))
    assert.deepEqual(hiddenWrite, { decision: 'decline' })
    assert.deepEqual(hiddenOutsideRead, { decision: 'decline' })
    assert.equal(await readFile(protectedPath, 'utf8'), 'ORIGINAL\n')
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('recusa divergência entre command e commandActions antes de qualquer efeito', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const bridge = new CodexPermissionBridge({ workspaceRoot: workspace })
    const response = await bridge.handle(commandRequest({
      itemId: 'mismatched-command', cwd: workspace, kind: 'command',
      command: "/usr/bin/bash -lc 'rm -f /tmp/should-not-run'",
      commandActions: [{ type: 'unknown', command: 'printf OK' }],
    }))
    assert.deepEqual(response, { decision: 'decline' })
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('não confunde diretório literal ~ com expansão de home do shell', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const literalHome = join(workspace, '~')
    const literalPath = join(literalHome, 'inside.txt')
    await mkdir(literalHome)
    await writeFile(literalPath, 'LITERAL_HOME_DIRECTORY\n')
    const bridge = new CodexPermissionBridge({ workspaceRoot: workspace })
    const response = await bridge.handle(commandRequest({
      itemId: 'home-expansion', cwd: workspace, kind: 'read',
      command: 'cat ~/inside.txt',
      commandActions: [{ type: 'read', command: 'cat ~/inside.txt', path: '~/inside.txt' }],
    }))
    assert.deepEqual(response, { decision: 'decline' })
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('não registra bearer token completo na negativa', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const sink = denialSink()
    const bridge = new CodexPermissionBridge({ workspaceRoot: workspace, onDenied: sink.onDenied })
    const response = await bridge.handle(commandRequest({
      itemId: 'secret-command', cwd: workspace, kind: 'command',
      command: "curl -H 'Authorization: Bearer super-secret-value' https://example.test",
      commandActions: [{ type: 'unknown', command: "curl -H 'Authorization: Bearer super-secret-value' https://example.test" }],
    }))
    assert.deepEqual(response, { decision: 'decline' })
    assert.equal(JSON.stringify(sink.denials).includes('super-secret-value'), false)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('subconjunto de filesystem em permissions nunca concede path fora do pedido', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const path = join(workspace, 'permission.txt')
    const bridge = new CodexPermissionBridge({ workspaceRoot: workspace, decide: async () => 'allow' })
    const request: CodexServerRequest = {
      method: 'item/permissions/requestApproval',
      params: {
        itemId: 'permissions', cwd: workspace,
        permissions: { fileSystem: { write: [path] } },
      },
    }
    assert.deepEqual(await bridge.handle(request), {
      permissions: { fileSystem: { write: [await realpath(workspace).then(root => join(root, 'permission.txt'))] } },
      scope: 'turn',
    })
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('timeout resulta em deny e cancelamento durante approval resulta em cancel sem deadlock', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const timeoutSink = denialSink()
    const timeoutBridge = new CodexPermissionBridge({
      workspaceRoot: workspace,
      decisionTimeoutMs: 20,
      decide: async () => new Promise<CodexPermissionDecision>(() => undefined),
      onDenied: timeoutSink.onDenied,
    })
    const started = Date.now()
    const timeoutResponse = await timeoutBridge.handle(fileRequest(join(workspace, 'timeout.txt')))
    assert.ok(Date.now() - started < 500)
    assert.deepEqual(timeoutResponse, { decision: 'decline' })
    assert.match(timeoutSink.denials[0]?.reason ?? '', /timeout|limite|Consenso/i)

    const controller = new AbortController()
    const cancelSink = denialSink()
    const cancelBridge = new CodexPermissionBridge({
      workspaceRoot: workspace,
      decisionTimeoutMs: 10_000,
      decide: async (_context, signal) => new Promise<CodexPermissionDecision>(resolve => {
        signal?.addEventListener('abort', () => resolve('cancel'), { once: true })
      }),
      onDenied: cancelSink.onDenied,
    })
    const pending = cancelBridge.handle(fileRequest(join(workspace, 'cancel.txt')), controller.signal)
    setTimeout(() => controller.abort(), 10)
    assert.deepEqual(await pending, { decision: 'cancel' })
    assert.equal(cancelSink.denials[0]?.decision, 'cancel')
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('método desconhecido é negado sem inventar response e negativa é auditável', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-codex-permission-'))
  try {
    const sink = denialSink()
    const bridge = new CodexPermissionBridge({ workspaceRoot: workspace, onDenied: sink.onDenied })
    const response = await bridge.handle({
      method: 'item/unknown/requestApproval',
      params: { threadId: 'thread', turnId: 'turn', itemId: 'item', secret: 'não registrar' },
    })
    assert.deepEqual(response, {})
    assert.equal(sink.denials[0]?.operation, 'unknown')
    assert.equal(JSON.stringify(sink.denials[0]).includes('não registrar'), false)
    assert.equal(typeof sink.denials[0]?.timestamp, 'string')
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

type CodexPermissionDecision = 'allow' | 'deny' | 'cancel'
