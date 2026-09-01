import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  discoverKiroCli,
  parseKiroModelList,
  type KiroCliExec,
} from './kiro-discovery.js'

describe('Kiro CLI discovery', () => {
  test('keeps the model ids and labels returned by the CLI JSON', () => {
    const parsed = parseKiroModelList(JSON.stringify({
      models: [
        { id: 'claude-haiku-4.5', displayName: 'Claude Haiku 4.5' },
        { modelId: 'gpt-5.6-luna', name: 'GPT-5.6 Luna' },
        { id: 'claude-haiku-4.5', displayName: 'duplicado' },
      ],
    }))

    assert.deepEqual(parsed, {
      models: [
        { id: 'claude-haiku-4.5', displayName: 'Claude Haiku 4.5' },
        { id: 'gpt-5.6-luna', displayName: 'GPT-5.6 Luna' },
      ],
    })
  })

  test('parses the snake-case model fields emitted by kiro-cli 2.19.0', () => {
    assert.deepEqual(parseKiroModelList(JSON.stringify({
      models: [{ model_name: 'auto', model_id: 'auto', context_window_tokens: 200000 }],
      default_model: 'auto',
    })), {
      models: [{ id: 'auto', displayName: 'auto' }],
    })
  })

  test('does not invent models when the CLI output has no recognized list', () => {
    assert.deepEqual(parseKiroModelList(JSON.stringify({ provider: 'kiro' })), {
      models: [],
      issue: 'kiro-models-invalid',
    })
    assert.deepEqual(parseKiroModelList(JSON.stringify({ models: [] })), {
      models: [],
      issue: 'kiro-models-empty',
    })
  })

  test('probes the binary and lists models with the documented commands', async () => {
    const calls: string[][] = []
    const exec: KiroCliExec = async args => {
      calls.push([...args])
      if (args[0] === '--version') return 'kiro-cli 2.19.0\n'
      return JSON.stringify({ models: [{ id: 'claude-haiku-4.5', displayName: 'Claude Haiku 4.5' }] })
    }

    const discovery = await discoverKiroCli({ cwd: '/workspace/consenso', exec })

    assert.deepEqual(calls, [
      ['--version'],
      ['chat', '--list-models', '--format', 'json'],
    ])
    assert.deepEqual(discovery, {
      status: 'available',
      available: true,
      version: '2.19.0',
      models: [{ id: 'claude-haiku-4.5', displayName: 'Claude Haiku 4.5' }],
    })
  })

  test('names a missing binary without exposing process output', async () => {
    const exec: KiroCliExec = async () => {
      const error = new Error('spawn kiro-cli ENOENT') as NodeJS.ErrnoException
      error.code = 'ENOENT'
      throw error
    }

    const discovery = await discoverKiroCli({ cwd: '/workspace/consenso', exec })

    assert.deepEqual(discovery, {
      status: 'unavailable',
      available: false,
      error: 'kiro-cli não encontrado no PATH.',
      issue: 'kiro-cli-not-found',
      models: [],
    })
  })

  test('keeps runtime availability separate from a failed model listing', async () => {
    const exec: KiroCliExec = async args => {
      if (args[0] === '--version') return 'kiro-cli 2.19.0'
      throw new Error('OAuth token must not reach the UI')
    }

    const discovery = await discoverKiroCli({ cwd: '/workspace/consenso', exec })

    assert.deepEqual(discovery, {
      status: 'available',
      available: true,
      version: '2.19.0',
      error: 'Não foi possível listar os modelos do kiro-cli.',
      issue: 'kiro-models-unavailable',
      models: [],
    })
    assert.equal(JSON.stringify(discovery).includes('OAuth'), false)
  })
})
