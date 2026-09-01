import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  ACP_REGISTRY_URL,
  AcpAgentRegistry,
  parseAcpRegistry,
  type AcpRegistryDocument,
} from './agent-registry.js'

const checksum = 'a'.repeat(64)

function registryDocument(): AcpRegistryDocument {
  return {
    version: '1',
    agents: [
      {
        id: 'antigravity-acp',
        name: 'Google Antigravity',
        version: '1.0.0',
        distribution: {
          binary: {
            'linux-x86_64': {
              archive: 'https://dl.google.com/antigravity/linux-x86_64.zip',
              cmd: './agy_acp_server.par',
              args: ['--uid='],
              sha256: checksum,
            },
          },
        },
      },
    ],
  }
}

describe('AcpAgentRegistry', () => {
  test('interpreta um manifesto oficial válido sem perder o alvo binário', () => {
    const parsed = parseAcpRegistry(registryDocument())
    const agent = parsed.agents[0]
    assert.equal(agent?.id, 'antigravity-acp')
    assert.equal(agent?.distribution.binary?.['linux-x86_64']?.cmd, './agy_acp_server.par')
    assert.deepEqual(agent?.distribution.binary?.['linux-x86_64']?.args, ['--uid='])
    assert.equal(agent?.distribution.binary?.['linux-x86_64']?.sha256, checksum)
  })

  test('rejeita manifesto inválido na fronteira', () => {
    assert.throws(
      () => parseAcpRegistry({ version: '1', agents: [{ id: 'antigravity-acp' }] }),
      /manifesto|agent|distribution/i,
    )
    assert.throws(
      () => parseAcpRegistry({ version: '1', agents: [{
        id: 'antigravity-acp',
        name: 'Google Antigravity',
        version: '1.0.0',
        distribution: { binary: { 'linux-x86_64': { archive: 'http://example.test/a.zip', cmd: './agent' } } },
      }] }),
      /https|archive/i,
    )
  })

  test('consulta o índice oficial por id, sem inventar um agente', async () => {
    const urls: string[] = []
    const registry = new AcpAgentRegistry({
      fetchJson: async url => {
        urls.push(url)
        return registryDocument()
      },
    })

    const found = await registry.getAgent('antigravity-acp')
    assert.equal(found?.name, 'Google Antigravity')
    assert.equal(urls[0], ACP_REGISTRY_URL)
    assert.equal(await registry.getAgent('missing-agent'), undefined)
    assert.equal(urls.length, 1)
  })

  test('não persiste credenciais presentes em extensões desconhecidas do manifesto', () => {
    const parsed = parseAcpRegistry({
      ...registryDocument(),
      agents: [{
        ...registryDocument().agents[0]!,
        distribution: {
          ...registryDocument().agents[0]!.distribution,
          npx: { package: '@example/agent', env: { API_TOKEN: 'secret-token' } },
        },
      }],
    })
    const serialized = JSON.stringify(parsed)
    assert.match(serialized, /npx/)
    assert.doesNotMatch(serialized, /secret-token/)
  })
})
