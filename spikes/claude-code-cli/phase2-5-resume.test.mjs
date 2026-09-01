import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  buildPersistentCliArgs,
  resumeCompatibilityEvidence,
} from './phase2-5-resume.mjs'

test('constrói o turno persistente sem --no-session-persistence nem --continue', () => {
  const args = buildPersistentCliArgs({
    prompt: 'segunda mensagem',
    model: 'haiku',
    effort: 'low',
    resumeSessionId: '00000000-0000-4000-8000-000000000001',
  })

  assert.deepEqual(args, [
    '-p',
    '--resume',
    '00000000-0000-4000-8000-000000000001',
    '--safe-mode',
    '--tools',
    '',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model',
    'haiku',
    '--effort',
    'low',
    'segunda mensagem',
  ])
  assert.equal(args.includes('--no-session-persistence'), false)
  assert.equal(args.includes('--continue'), false)
})

test('registra a incompatibilidade oficial entre resume e no-session-persistence', () => {
  const evidence = resumeCompatibilityEvidence(
    '  -r, --resume [value]                  Resume a conversation by session ID\n'
      + '  --no-session-persistence              Disable session persistence - sessions\n'
      + '                                        will not be saved to disk and cannot be\n'
      + '                                        resumed',
  )

  assert.equal(evidence.resumeMentioned, true)
  assert.equal(evidence.noSessionPersistenceBlocksResume, true)
  assert.equal(evidence.requiresRemovingNoSessionPersistence, true)
})
