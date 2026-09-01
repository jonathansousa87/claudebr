import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, chmod, copyFile, mkdir, mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { promisify } from 'node:util'

import {
  AcpAgentManager,
  resolveAcpPlatform,
  type AcpArchiveExtractor,
  type AcpArchiveDownloader,
} from './agent-manager.js'
import { AcpAgentRegistry, type AcpRegistryDocument } from './agent-registry.js'

const archiveBytes = Buffer.from('fake-official-archive')
const archiveSha256 = createHash('sha256').update(archiveBytes).digest('hex')
const execFileAsync = promisify(execFile)

function document(version = '1.0.0', agentId = 'antigravity-acp'): AcpRegistryDocument {
  return {
    version: '1',
    agents: [{
      id: agentId,
      name: agentId === 'antigravity-acp' ? 'Google Antigravity' : 'Another ACP Agent',
      version,
      distribution: {
        binary: {
          'linux-x86_64': {
            archive: `https://dl.google.com/${agentId}/${version}.zip`,
            cmd: './agy_acp_server.par',
            args: ['--uid='],
            sha256: archiveSha256,
          },
        },
      },
    }],
  }
}

function makeRegistry(getDocument: () => AcpRegistryDocument): AcpAgentRegistry {
  return new AcpAgentRegistry({ fetchJson: async () => getDocument() })
}

function makeInstaller(overrides: {
  root: string
  registry: AcpAgentRegistry
  download?: AcpArchiveDownloader
  extract?: AcpArchiveExtractor
}) {
  const download = overrides.download ?? (async (_url, destination) => {
    await writeFile(destination, archiveBytes)
  })
  const extract = overrides.extract ?? (async (_archive, destination, target) => {
    const commandPath = join(destination, target.cmd)
    await mkdirFor(commandPath)
    await writeFile(commandPath, '#!/bin/sh\nprintf ok\n')
    await chmod(commandPath, 0o755)
  })
  return new AcpAgentManager({
    cacheRoot: overrides.root,
    platform: 'linux-x86_64',
    registry: overrides.registry,
    downloadArchive: download,
    extractArchive: extract,
  })
}

async function mkdirFor(path: string): Promise<void> {
  const { mkdir } = await import('node:fs/promises')
  await mkdir(dirname(path), { recursive: true })
}

async function temporaryRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'claudebr-agent-manager-'))
}

describe('AcpAgentManager', () => {
  test('resolve corretamente a plataforma suportada e recusa plataforma desconhecida', () => {
    assert.equal(resolveAcpPlatform('linux', 'x64'), 'linux-x86_64')
    assert.equal(resolveAcpPlatform('darwin', 'arm64'), 'darwin-aarch64')
    assert.equal(resolveAcpPlatform('win32', 'arm64'), 'windows-aarch64')
    assert.equal(resolveAcpPlatform('freebsd', 'x64'), undefined)
    assert.equal(resolveAcpPlatform('linux', 'ppc64le'), undefined)
  })

  test('publica plataforma não suportada sem tentar instalar', async () => {
    const root = await temporaryRoot()
    const manager = new AcpAgentManager({
      cacheRoot: root,
      platform: 'freebsd',
      registry: makeRegistry(() => document()),
    })
    assert.equal((await manager.status('antigravity-acp')).status, 'unsupported')
    await assert.rejects(
      manager.install('antigravity-acp'),
      error => error instanceof Error && 'code' in error && error.code === 'platform-not-supported',
    )
  })

  test('instala com metadados públicos e resolve o cache persistente', async () => {
    const root = await temporaryRoot()
    const registry = makeRegistry(() => document())
    const manager = makeInstaller({ root, registry })

    const installed = await manager.install('antigravity-acp')
    assert.equal(installed.status, 'available')
    assert.equal(installed.installed?.version, '1.0.0')

    const resolved = await manager.resolveExecutable('antigravity-acp')
    assert.equal(resolved?.source, 'managed-cache')
    assert.equal(resolved?.version, '1.0.0')
    assert.deepEqual(resolved?.args, ['--uid='])
    assert.equal(await readFile(resolved!.command, 'utf8'), '#!/bin/sh\nprintf ok\n')

    const metadata = JSON.parse(await readFile(join(root, 'antigravity-acp', '1.0.0', 'linux-x86_64', 'install.json'), 'utf8'))
    assert.deepEqual(metadata, {
      agentId: 'antigravity-acp',
      version: '1.0.0',
      platform: 'linux-x86_64',
      source: 'https://dl.google.com/antigravity-acp/1.0.0.zip',
      sha256: archiveSha256,
      checksum: 'verified',
      installedAt: metadata.installedAt,
      command: './agy_acp_server.par',
      args: ['--uid='],
      pinned: true,
    })
    assert.equal(typeof metadata.installedAt, 'string')
  })

  test('usa o extrator real para um archive tar.gz sem promover o archive bruto', async () => {
    const root = await temporaryRoot()
    const source = await temporaryRoot()
    const archive = join(root, 'agent.tar.gz')
    const commandPath = join(source, 'agy_acp_server.par')
    await writeFile(commandPath, '#!/bin/sh\nprintf tar-ok\n')
    await execFileAsync('tar', ['-czf', archive, '-C', source, '.'], { shell: false })
    const checksum = createHash('sha256').update(await readFile(archive)).digest('hex')
    const manifest = document()
    const target = manifest.agents[0]!.distribution.binary!['linux-x86_64']!
    target.archive = 'https://dl.google.com/antigravity/1.0.0.tar.gz'
    target.sha256 = checksum
    const manager = new AcpAgentManager({
      cacheRoot: root,
      platform: 'linux-x86_64',
      registry: makeRegistry(() => manifest),
      downloadArchive: async (_url, destination) => copyFile(archive, destination),
    })

    const resolved = await manager.install('antigravity-acp').then(() => manager.resolveExecutable('antigravity-acp'))
    assert.equal(resolved?.source, 'managed-cache')
    assert.equal(await readFile(resolved!.command, 'utf8'), '#!/bin/sh\nprintf tar-ok\n')
    await access(join(root, 'antigravity-acp', '1.0.0', 'linux-x86_64', 'install.json'))
    await assert.rejects(access(join(root, 'antigravity-acp', '1.0.0', 'linux-x86_64', 'agent.tar.gz')))
  })

  test('um novo processo resolve a instalação sem depender do downloader ou do PATH', async () => {
    const root = await temporaryRoot()
    const registry = makeRegistry(() => document())
    await makeInstaller({ root, registry }).install('antigravity-acp')
    const secondProcess = makeInstaller({
      root,
      registry,
      download: async () => { throw new Error('não deveria baixar novamente') },
    })
    const resolved = await secondProcess.resolveExecutable('antigravity-acp')
    assert.equal(resolved?.source, 'managed-cache')
    assert.equal(resolved?.version, '1.0.0')
  })

  test('usa o PATH somente como fallback e preserva args do Registry', async () => {
    const root = await temporaryRoot()
    const pathRoot = await temporaryRoot()
    const commandPath = join(pathRoot, 'agy_acp_server.par')
    await writeFile(commandPath, '#!/bin/sh\n')
    await chmod(commandPath, 0o755)
    const manager = new AcpAgentManager({
      cacheRoot: root,
      platform: 'linux-x86_64',
      pathEnv: pathRoot,
      registry: makeRegistry(() => document()),
    })
    const resolved = await manager.resolveExecutable('antigravity-acp')
    assert.equal(resolved?.source, 'path')
    assert.equal(resolved?.command, commandPath)
    assert.deepEqual(resolved?.args, ['--uid='])
  })

  test('não deixa instalação parcial quando o download falha', async () => {
    const root = await temporaryRoot()
    const manager = makeInstaller({
      root,
      registry: makeRegistry(() => document()),
      download: async (_url, destination) => {
        await writeFile(destination, Buffer.from('parcial'))
        throw new Error('download interrompido')
      },
    })
    await assert.rejects(manager.install('antigravity-acp'), /interrompido/)
    await assert.rejects(stat(join(root, 'antigravity-acp', '1.0.0', 'linux-x86_64')))
  })

  test('não deixa instalação parcial quando a extração/correspondência está corrompida', async () => {
    const root = await temporaryRoot()
    const manager = makeInstaller({
      root,
      registry: makeRegistry(() => document()),
      extract: async (_archive, destination) => {
        await writeFile(join(destination, 'unexpected.bin'), 'corrompido')
      },
    })
    await assert.rejects(manager.install('antigravity-acp'), /comando|arquivo|Registry/i)
    await assert.rejects(stat(join(root, 'antigravity-acp', '1.0.0', 'linux-x86_64')))
  })

  test('checksum divergente interrompe a instalação antes da promoção', async () => {
    const root = await temporaryRoot()
    const manifest = document()
    manifest.agents[0]!.distribution.binary!['linux-x86_64']!.sha256 = 'b'.repeat(64)
    const manager = makeInstaller({ root, registry: makeRegistry(() => manifest) })
    await assert.rejects(manager.install('antigravity-acp'), /checksum|sha256/i)
    await assert.rejects(stat(join(root, 'antigravity-acp', '1.0.0', 'linux-x86_64')))
  })

  test('não substitui automaticamente a versão pinada e só atualiza por chamada explícita', async () => {
    const root = await temporaryRoot()
    let current = document('1.0.0')
    let downloads = 0
    const registry = makeRegistry(() => current)
    const manager = makeInstaller({
      root,
      registry,
      download: async (_url, destination) => {
        downloads += 1
        await writeFile(destination, archiveBytes)
      },
      extract: async (_archive, destination, target) => {
        const commandPath = join(destination, target.cmd)
        await mkdirFor(commandPath)
        await writeFile(commandPath, current.agents[0]!.version)
        await chmod(commandPath, 0o755)
      },
    })
    await manager.install('antigravity-acp')
    current = document('2.0.0')
    const before = await manager.resolveExecutable('antigravity-acp')
    assert.equal(before?.version, '1.0.0')
    assert.equal((await manager.status('antigravity-acp')).status, 'update-available')
    assert.equal(downloads, 1)

    await manager.update('antigravity-acp')
    const after = await manager.resolveExecutable('antigravity-acp')
    assert.equal(after?.version, '2.0.0')
    assert.equal(downloads, 2)
  })

  test('update inválido preserva a versão ativa anterior', async () => {
    const root = await temporaryRoot()
    let current = document('1.0.0')
    const manager = makeInstaller({
      root,
      registry: makeRegistry(() => current),
      extract: async (_archive, destination, target) => {
        if (current.agents[0]!.version === '2.0.0') throw new Error('arquivo corrompido')
        const commandPath = join(destination, target.cmd)
        await mkdirFor(commandPath)
        await writeFile(commandPath, 'v1')
        await chmod(commandPath, 0o755)
      },
    })
    await manager.install('antigravity-acp')
    current = document('2.0.0')
    await assert.rejects(manager.update('antigravity-acp'), /corrompido/)
    const resolved = await manager.resolveExecutable('antigravity-acp')
    assert.equal(resolved?.version, '1.0.0')
    assert.equal(await readFile(resolved!.command, 'utf8'), 'v1')
  })

  test('remove só apaga a versão selecionada e não toca outros agentes', async () => {
    const root = await temporaryRoot()
    let first = document('1.0.0')
    const second = document('1.0.0', 'other-agent')
    const registry = makeRegistry(() => ({
      version: '1',
      agents: [first.agents[0]!, second.agents[0]!],
    }))
    const manager = makeInstaller({
      root,
      registry,
    })
    await manager.install('antigravity-acp')
    await manager.install('other-agent')
    first = document('2.0.0')
    await manager.update('antigravity-acp')

    await manager.remove('antigravity-acp', '2.0.0')
    await assert.rejects(stat(join(root, 'antigravity-acp', '2.0.0', 'linux-x86_64')))
    await access(join(root, 'antigravity-acp', '1.0.0', 'linux-x86_64', 'install.json'))
    await access(join(root, 'other-agent', '1.0.0', 'linux-x86_64', 'install.json'))
  })

  test('checksum ausente fica explícito sem registrar conteúdo ou credenciais', async () => {
    const root = await temporaryRoot()
    const noChecksum = document()
    const target = noChecksum.agents[0]!.distribution.binary!['linux-x86_64']!
    delete target.sha256
    target.env = { API_TOKEN: 'secret-token' }
    const diagnostics: string[] = []
    const manager = new AcpAgentManager({
      cacheRoot: root,
      platform: 'linux-x86_64',
      registry: makeRegistry(() => noChecksum),
      onDiagnostic: message => diagnostics.push(message),
      downloadArchive: async (_url, destination) => writeFile(destination, Buffer.from('secret-content')),
      extractArchive: async (_archive, destination, command) => {
        const commandPath = join(destination, command.cmd)
        await mkdirFor(commandPath)
        await writeFile(commandPath, '#!/bin/sh\n')
        await chmod(commandPath, 0o755)
      },
    })
    await manager.install('antigravity-acp')
    const metadata = await readFile(join(root, 'antigravity-acp', '1.0.0', 'linux-x86_64', 'install.json'), 'utf8')
    assert.match(metadata, /checksum unavailable/)
    assert.doesNotMatch(metadata, /secret-token|secret-content|API_TOKEN/)
    assert.ok(diagnostics.some(message => message.includes('checksum unavailable')))
  })
})
