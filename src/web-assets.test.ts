import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, test } from 'node:test'

// `web/app.js` roda no navegador e faz `await fetch('/api/state')` no topo do
// módulo, então não pode ser importado aqui. As asserções são sobre a fonte e
// cobrem contratos observáveis — nomes acessíveis, ação primária das permissões
// e ausência de id fixo nos campos dinâmicos —, não estrutura de layout.
const WEB_ROOT = fileURLToPath(new URL('../web/', import.meta.url))
const run = promisify(execFile)

const html = await readFile(`${WEB_ROOT}index.html`, 'utf8')
const script = await readFile(`${WEB_ROOT}app.js`, 'utf8')

function staticIds(source: string): string[] {
  return [...source.matchAll(/\sid="([^"]+)"/g)].map(match => match[1] as string)
}

describe('assets web', () => {
  test('app.js é sintaticamente válido', async () => {
    await run(process.execPath, ['--check', `${WEB_ROOT}app.js`])
  })

  test('todo elemento do mapa estático existe no HTML e é único', () => {
    const ids = staticIds(html)
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index)
    assert.deepEqual(duplicates, [], 'ids repetidos no index.html')

    const mapBlock = script.slice(script.indexOf('const elements = {'), script.indexOf('\n}\n'))
    const referenced = [...mapBlock.matchAll(/querySelector\('#([^']+)'\)/g)].map(
      match => match[1] as string,
    )
    assert.ok(referenced.length > 20, 'mapa de elementos não foi localizado')
    for (const id of referenced) {
      assert.ok(ids.includes(id), `#${id} é consultado em app.js mas não existe no index.html`)
    }
  })

  test('os seletores do composer mantêm nome acessível em qualquer largura', async () => {
    const css = await readFile(`${WEB_ROOT}app.css`, 'utf8')
    for (const id of ['model-select', 'permission-mode-select', 'consensus-select', 'codex-model-select']) {
      const field = html.slice(html.lastIndexOf('<label', html.indexOf(`id="${id}"`)))
      assert.match(
        field,
        /<span>[^<]+<\/span>/,
        `o seletor #${id} precisa de um rótulo textual`,
      )
    }
    // `display: none` remove o rótulo da árvore de acessibilidade; no mobile ele
    // deve sair da tela sem sair da semântica.
    assert.doesNotMatch(
      css,
      /\.composer-field\s*>\s*span\s*\{[^}]*display:\s*none/,
      'o rótulo dos seletores não pode ser removido com display: none',
    )
  })

  test('a permissão destaca a concessão de menor alcance', () => {
    const card = script.slice(script.indexOf('function showPermission'), script.indexOf('function showQuestions'))
    assert.match(card, /class="primary"[^>]*data-choice="once"/, '"Permitir uma vez" deve ser a ação primária')
    assert.doesNotMatch(card, /class="[^"]*primary[^"]*"[^>]*data-choice="always"/, '"Sempre neste projeto" não pode ser a ação primária')
    assert.match(card, /data-choice="always"/, 'a opção persistente deve continuar disponível')
    assert.match(card, /data-choice="deny"/, 'a recusa deve continuar disponível')
  })

  test('campos dinâmicos de permissões e perguntas não usam id fixo', () => {
    assert.doesNotMatch(script, /id="deny-reason"/, 'o motivo da recusa não pode ter id fixo')
    assert.doesNotMatch(script, /\.free-answer'\s*\)\s*\.id\s*=\s*'/, 'a resposta livre não pode ter id fixo')
    assert.match(script, /deny-reason-\$\{/, 'o motivo da recusa precisa de id derivado por interação')
    assert.match(script, /free-answer-\$\{/, 'a resposta livre precisa de id derivado por interação')
  })

  test('o fechamento do diálogo respeita a trava da instalação', () => {
    assert.match(script, /function modalCanClose\(\)/, 'o diálogo precisa de um predicado de fechamento')
    assert.match(script, /if \(modalCanClose\(\)\) closeModal\(\)/, 'Esc não pode contornar o botão desabilitado')
  })

  test('as regiões vivas não anunciam streaming', () => {
    assert.match(html, /id="session-status" role="status"/, 'o estado da sessão precisa ser uma live region')
    assert.match(script, /card\.setAttribute\('role', 'alert'\)/, 'erros precisam de role="alert"')
    for (const streaming of ['reasoning-summary', 'graph-update-log', 'diff-code']) {
      const index = script.indexOf(streaming)
      assert.ok(index > 0, `${streaming} não foi localizado`)
      assert.match(
        script.slice(index, index + 400),
        /aria-live['"]?[:=,]?\s*['"]off['"]/,
        `${streaming} recebe conteúdo em fluxo e deve ter aria-live="off"`,
      )
    }
  })
})

describe('seletor agrupado de provedor e modelo', () => {
  test('o seletor usa optgroup nativo, que já é navegável por teclado', () => {
    assert.match(script, /createElement\('optgroup'\)/)
    assert.match(script, /optgroup\.label\s*=/)
    assert.match(script, /optgroup\.disabled\s*=/)
  })

  test('provedor, modelo e cobrança do próximo envio ficam visíveis', () => {
    for (const id of ['active-model', 'next-turn', 'billing-hint']) {
      assert.match(html, new RegExp(`id="${id}"`), `#${id} ausente`)
    }
    assert.match(script, /Cobrança: \$\{providerLabel\}/)
  })

  test('a seleção pendente não sobrescreve a execução ativa', () => {
    const sync = script.slice(
      script.indexOf('function syncSelectedModel()'),
      script.indexOf('function providerModelRow('),
    )
    assert.equal(
      /setActiveModel\(/.test(sync.slice(0, sync.indexOf('function ', 10))),
      false,
      'syncSelectedModel não pode alterar o modelo reportado',
    )
  })

  test('o turno envia identidade composta, nunca só o modelId', () => {
    assert.match(script, /providerId: selectedIdentity\(\)\.providerId/)
    assert.match(script, /modelId: selectedIdentity\(\)\.modelId/)
  })

  test('o evento de transferência é renderizado também ao retomar o histórico', () => {
    const replay = script.slice(script.indexOf('function renderHistory'), script.indexOf('async function resumeSession'))
    assert.match(replay, /provider_transfer/)
    assert.match(replay, /provider_failure/)
  })

  test('o gerenciador de modelos exige confirmação e não pede segredo algum', () => {
    const manager = script.slice(
      script.indexOf('async function showProviderModelManager'),
      script.indexOf('async function showSessions'),
    )
    assert.match(manager, /confirmation: 'save-implementer-models'/)
    assert.match(manager, /confirm\(/)
    assert.equal(/type="password"/i.test(manager), false, 'nenhum campo de senha é apresentado')
    // The payload is exactly confirmation + {id,label}: no token, no path.
    assert.match(manager, /body: JSON\.stringify\(\{ confirmation: 'save-implementer-models', models \}\)/)
    const built = manager.slice(manager.indexOf('const models = ['), manager.indexOf('if (!confirm'))
    assert.deepEqual(
      [...built.matchAll(/^\s+(\w+): row\.querySelector/gm)].map(match => match[1]),
      ['id', 'label'],
    )
  })

  test('continuar com OmniRoute apenas foca a opção, sem trocar de provedor sozinho', () => {
    const failure = script.slice(
      script.indexOf('function addProviderFailure'),
      script.indexOf('function providerLabelOf'),
    )
    assert.match(failure, /canContinueWithImplementer/)
    assert.match(failure, /elements\.model\.focus\(\)/)
    assert.equal(/fetch\('\/api\/turn'/.test(failure), false, 'a ação não pode enviar um turno sozinha')
  })
})
