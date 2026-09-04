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

test('aceita a listagem legível observada no Chat sem liberar flags recursivas', () => {
  assert.equal(isAllowlistedCommand('ls -lh /workspace/file.html'), true)
  assert.equal(isReadOnlyCommand('ls -lh /workspace/file.html'), true)
  assert.equal(isAllowlistedCommand('ls -lR /workspace'), false)
})

test('wc é permitido apenas em formas de contagem read-only com arquivo', () => {
  assert.equal(isAllowlistedCommand('wc -l wireframes-v8.html'), true)
  assert.equal(isAllowlistedCommand('wc wireframes-v8.html'), true)
  assert.equal(isAllowlistedCommand('wc -w -c notas.md'), true)
  assert.equal(isReadOnlyCommand('wc -l wireframes-v8.html'), true)
  assert.equal(isReadOnlyCommand('wc -m resumo.txt'), true)
  // negativos
  assert.equal(isAllowlistedCommand('wc'), false)
  assert.equal(isAllowlistedCommand('wc -L wireframes-v8.html'), false)
  assert.equal(isAllowlistedCommand('wc --files0-from=- x.txt'), false)
  assert.equal(isReadOnlyCommand('wc -l /etc/passwd'), true) // read-only classificação; containment é do path
  assert.deepEqual(commandPathArguments('wc -l src/app.ts'), ['src/app.ts'])
})

test('diff read-only aceita dois arquivos com opções limitadas e recusa pipes e mutantes', () => {
  assert.equal(isAllowlistedCommand('diff -u wireframes-v8.html wireframes-v8-final.html'), true)
  assert.equal(isAllowlistedCommand('diff a.txt b.txt'), true)
  assert.equal(isReadOnlyCommand('diff -u a.txt b.txt'), true)
  assert.deepEqual(commandPathArguments('diff -u a.txt b.txt'), ['a.txt', 'b.txt'])
  // negativos
  assert.equal(isAllowlistedCommand('diff a.txt'), false)
  assert.equal(isAllowlistedCommand('diff a.txt b.txt c.txt'), false)
  assert.equal(isAllowlistedCommand('diff -e a.txt b.txt'), false)
  assert.equal(isAllowlistedCommand('diff --rcs a.txt b.txt'), false)
  assert.equal(isAllowlistedCommand('diff -u a.txt b.txt | head -n 30'), false)
})

test('head e tail aceitam somente -n <número> com arquivo', () => {
  assert.equal(isAllowlistedCommand('head -n 20 app.ts'), true)
  assert.equal(isAllowlistedCommand('tail -n 5 log.txt'), true)
  assert.equal(isReadOnlyCommand('tail -n 5 log.txt'), true)
  assert.equal(isAllowlistedCommand('head -c 100 app.ts'), false)
  assert.equal(isAllowlistedCommand('tail -f log.txt'), false)
  assert.equal(isAllowlistedCommand('head app.ts'), true) // 10 linhas padrão, read-only
})

test('find read-only aceita apenas predicados de valor limitados e recusa execução', () => {
  assert.equal(isAllowlistedCommand('find . -name "*.html" -type f -maxdepth 2 -print'), true)
  assert.equal(isReadOnlyCommand('find src -name "*.ts"'), true)
  assert.equal(isAllowlistedCommand('find . -exec rm {} +'), false)
  assert.equal(isAllowlistedCommand('find . -delete'), false)
  assert.equal(isAllowlistedCommand('find . -fprintf out.txt x'), false)
  assert.equal(isAllowlistedCommand('find -name x'), false)
})

test('git read-only estende log com -n <n> e recusa formas mutantes', () => {
  assert.equal(isAllowlistedCommand('git log -n 5 --stat'), true)
  assert.equal(isAllowlistedCommand('git log --oneline -n 10'), true)
  assert.equal(isReadOnlyCommand('git log --oneline'), true)
  assert.equal(isReadOnlyCommand('git status --short'), true)
  assert.equal(isReadOnlyCommand('git diff --stat'), true)
  assert.equal(isAllowlistedCommand('git log -n x'), false)
  assert.equal(isAllowlistedCommand('git log -p'), false)
  assert.equal(isAllowlistedCommand('git diff --output=x'), false)
  assert.equal(isAllowlistedCommand('git push'), false)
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
