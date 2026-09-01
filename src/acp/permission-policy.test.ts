import assert from 'node:assert/strict'
import test from 'node:test'

import {
  commandPathArguments,
  commandRepresentationsMatch,
  containsHomeExpansion,
  hasShellControl,
  isAllowlistedCommand,
  isAutomaticallySafeCommand,
  isReadOnlyCommand,
  parseCommandArguments,
} from './permission-policy.js'

test('separa comandos allowlisted de comandos seguros para aprovação automática', () => {
  assert.equal(isAllowlistedCommand('npm test'), true)
  assert.equal(isAllowlistedCommand('git diff'), true)
  assert.equal(isAllowlistedCommand('git status --porcelain'), true)
  assert.equal(isAllowlistedCommand('git diff --staged'), true)
  assert.equal(isAutomaticallySafeCommand('printf OK'), true)
  assert.equal(isAutomaticallySafeCommand('pwd'), true)
  assert.equal(isAutomaticallySafeCommand('npm test'), false)
  assert.equal(isAutomaticallySafeCommand('git diff'), false)
  assert.equal(isAutomaticallySafeCommand('ls .'), false)
})

test('aceita somente leitura comprovável e recusa efeitos escondidos', () => {
  assert.equal(isReadOnlyCommand('sed -n "1,20p" /workspace/README.md'), true)
  assert.equal(isReadOnlyCommand('cat /workspace/README.md'), true)
  assert.equal(isReadOnlyCommand('pwd'), true)
  assert.equal(isReadOnlyCommand('ls .'), true)
  assert.equal(isReadOnlyCommand('sed -i "s/a/b/" /workspace/README.md'), false)
  assert.equal(isReadOnlyCommand('find . -exec rm {} +'), false)
  assert.equal(isReadOnlyCommand('python -c "open(\'x\',\'w\').write(\'x\')"'), false)
})

test('reconhece a listagem detalhada observada no Chat e extrai o path para containment', () => {
  assert.equal(isAllowlistedCommand('ls -la /workspace'), true)
  assert.deepEqual(commandPathArguments('ls -la /workspace'), ['/workspace'])
})

test('detecta controles, paths indiretos e divergência entre representações', () => {
  assert.equal(hasShellControl('printf x > /tmp/outside.txt'), true)
  assert.equal(hasShellControl('printf $(pwd)'), true)
  assert.deepEqual(commandPathArguments('sed -n "1,20p" /tmp/outside.txt'), ['/tmp/outside.txt'])
  assert.deepEqual(commandPathArguments('printf /tmp/only-output'), [])
  assert.equal(containsHomeExpansion('~/outside.txt'), true)
  assert.equal(containsHomeExpansion('workspace/file.txt'), false)
  assert.equal(
    commandRepresentationsMatch(
      "/usr/bin/bash -lc 'printf OK'",
      'printf OK',
    ),
    true,
  )
  assert.equal(
    commandRepresentationsMatch(
      "/usr/bin/bash -lc 'rm -f /tmp/outside.txt'",
      'printf OK',
    ),
    false,
  )
})

test('tokeniza argv sem shell para ações propostas pela plataforma', () => {
  assert.deepEqual(parseCommandArguments('npm test'), ['npm', 'test'])
  assert.deepEqual(parseCommandArguments('printf "CLI ACTION OK"'), ['printf', 'CLI ACTION OK'])
  assert.equal(parseCommandArguments('npm test && touch outside.txt'), undefined)
})
