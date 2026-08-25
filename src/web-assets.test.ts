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
const css = await readFile(`${WEB_ROOT}app.css`, 'utf8')
const browserModuleNames = [
  'app.js',
  'conversation-scroll.js',
  'interactions.js',
  'code-graph-panel.js',
  'impeccable-controller.js',
  'provider-model-manager.js',
  'prompt-library.js',
]
const browserModules = await Promise.all(
  browserModuleNames.map(async name => ({ name, source: await readFile(`${WEB_ROOT}${name}`, 'utf8') })),
)
const browserSource = browserModules.map(module => module.source).join('\n')
const providerManagerSource = browserModules.find(module => module.name === 'provider-model-manager.js')?.source ?? ''
const promptLibrarySource = browserModules.find(module => module.name === 'prompt-library.js')?.source ?? ''
const conversationScrollSource = browserModules.find(module => module.name === 'conversation-scroll.js')?.source ?? ''
const conversationScrollModule = await import(
  new URL('../web/conversation-scroll.js', import.meta.url).href
)

function staticIds(source: string): string[] {
  return [...source.matchAll(/\sid="([^"]+)"/g)].map(match => match[1] as string)
}

describe('assets web', () => {
  test('todos os módulos do navegador são sintaticamente válidos', async () => {
    for (const module of browserModules) {
      await run(process.execPath, ['--check', `${WEB_ROOT}${module.name}`])
    }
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
    for (const id of [
      'model-select',
      'permission-mode-select',
      'mode-select',
      'effort-select',
      'implementation-reviewer-select',
      'ground-proof-select',
    ]) {
      const field = html.slice(html.lastIndexOf('<label', html.indexOf(`id="${id}"`)))
      assert.match(
        field,
        /<span>[^<]+<\/span>/,
        `o seletor #${id} precisa de um rótulo textual`,
      )
    }
    // Os campos dinâmicos de participante mantêm rótulos acessíveis ao serem criados
    assert.match(script, /modelSpan\.textContent = 'Modelo'/)
    assert.match(script, /effortSpan\.textContent = 'Esforço'/)
    assert.match(script, /roleSpan\.textContent = 'Papel'/)
    // `display: none` remove o rótulo da árvore de acessibilidade; no mobile ele
    // deve sair da tela sem sair da semântica.
    assert.doesNotMatch(
      css,
      /\.composer-field\s*>\s*span\s*\{[^}]*display:\s*none/,
      'o rótulo dos seletores não pode ser removido com display: none',
    )
  })

  // Effort belongs to the model, and each participant holds a different one.
  test('cada participante do debate escolhe o próprio esforço e papel dinamicamente', () => {
    assert.match(script, /participant-model-select/)
    assert.match(script, /participant-effort-select/)
    assert.match(script, /participant-role-select/)
  })

  test('a permissão destaca a concessão de menor alcance', () => {
    const card = browserSource.slice(
      browserSource.indexOf('function showPermission'),
      browserSource.indexOf('function showQuestions'),
    )
    assert.match(card, /class="primary"[^>]*data-choice="once"/, '"Permitir uma vez" deve ser a ação primária')
    assert.doesNotMatch(card, /class="[^"]*primary[^"]*"[^>]*data-choice="always"/, '"Sempre neste projeto" não pode ser a ação primária')
    assert.match(card, /data-choice="always"/, 'a opção persistente deve continuar disponível')
    assert.match(card, /data-choice="deny"/, 'a recusa deve continuar disponível')
  })

  test('campos dinâmicos de permissões e perguntas não usam id fixo', () => {
    assert.doesNotMatch(browserSource, /id="deny-reason"/, 'o motivo da recusa não pode ter id fixo')
    assert.doesNotMatch(browserSource, /\.free-answer'\s*\)\s*\.id\s*=\s*'/, 'a resposta livre não pode ter id fixo')
    assert.match(browserSource, /deny-reason-\$\{/, 'o motivo da recusa precisa de id derivado por interação')
    assert.match(browserSource, /free-answer-\$\{/, 'a resposta livre precisa de id derivado por interação')
  })

  test('o fechamento do diálogo respeita a trava da instalação', () => {
    assert.match(script, /function modalCanClose\(\)/, 'o diálogo precisa de um predicado de fechamento')
    assert.match(script, /if \(modalCanClose\(\)\) closeModal\(\)/, 'Esc não pode contornar o botão desabilitado')
  })

  test('as regiões vivas não anunciam streaming', () => {
    assert.match(html, /id="session-status" role="status"/, 'o estado da sessão precisa ser uma live region')
    assert.match(browserSource, /card\.setAttribute\('role', 'alert'\)/, 'erros precisam de role="alert"')
    for (const streaming of ['reasoning-summary', 'graph-update-log', 'diff-code']) {
      const index = browserSource.indexOf(streaming)
      assert.ok(index > 0, `${streaming} não foi localizado`)
      assert.match(
        browserSource.slice(index, index + 400),
        /aria-live['"]?[:=,]?\s*['"]off['"]/,
        `${streaming} recebe conteúdo em fluxo e deve ter aria-live="off"`,
      )
    }
  })

  test('o streaming respeita a posição de leitura e oferece retorno ao fim', () => {
    assert.match(html, /id="new-content-button"/)
    assert.match(browserSource, /distanceFromBottom/)
    assert.match(html, /Novas mensagens/)
    assert.match(html, /aria-live="off"/)
  })

  test('não move a conversa depois que o leitor se afasta do fim', () => {
    const containerListeners = new Map<string, (event?: { deltaY?: number; key?: string }) => void>()
    const buttonListeners = new Map<string, () => void>()
    const container = {
      scrollHeight: 1_000,
      clientHeight: 400,
      scrollTop: 600,
      addEventListener: (name: string, listener: () => void) => containerListeners.set(name, listener),
    }
    const button = {
      hidden: true,
      addEventListener: (name: string, listener: () => void) => buttonListeners.set(name, listener),
    }
    const controller = conversationScrollModule.createConversationScroll({
      container,
      newContentButton: button,
    })

    container.scrollTop = 250
    containerListeners.get('scroll')?.()
    container.scrollHeight = 1_200
    controller.scrollToBottom()

    assert.equal(container.scrollTop, 250)
    assert.equal(button.hidden, false)
    buttonListeners.get('click')?.()
    assert.equal(container.scrollTop, 1_200)
    assert.equal(button.hidden, true)
  })

  test('uma rolagem para cima pausa antes mesmo do evento scroll', () => {
    const listeners = new Map<string, (event?: { deltaY?: number }) => void>()
    const container = {
      scrollHeight: 1_000,
      clientHeight: 400,
      scrollTop: 600,
      addEventListener: (name: string, listener: (event?: { deltaY?: number }) => void) =>
        listeners.set(name, listener),
    }
    const button = {
      hidden: true,
      addEventListener: () => undefined,
    }
    const controller = conversationScrollModule.createConversationScroll({
      container,
      newContentButton: button,
    })

    listeners.get('wheel')?.({ deltaY: -1 })
    container.scrollHeight = 1_200
    controller.scrollToBottom()

    assert.equal(container.scrollTop, 600)
    assert.equal(button.hidden, false)
  })

  test('ações preparadas ficam anexadas como instruções, fora da caixa de mensagem', () => {
    assert.match(html, /id="prompt-library-button"/)
    assert.match(html, /id="prompt-library"/)
    assert.match(html, /id="instruction-list"/)
    assert.match(browserSource, /Planejar com consenso/)
    assert.match(browserSource, /Implementar com economia/)
    assert.match(browserSource, /Use the code-review-graph MCP/)
    assert.match(browserSource, /Use the installed Impeccable skill/)
    // O card nunca deve escrever na textarea: nem inserir texto nela, nem
    // usar a API de edição de seleção que a antiga inserção usava.
    assert.doesNotMatch(promptLibrarySource, /prompt\.value/)
    assert.doesNotMatch(promptLibrarySource, /setRangeText/)
    assert.match(promptLibrarySource, /selected: \(\) =>/)
    assert.match(promptLibrarySource, /clear: \(\) =>/)
    assert.doesNotMatch(
      promptLibrarySource.slice(promptLibrarySource.indexOf('function toggleTemplate')),
      /sendPrompt\(/,
      'clicar numa ação preparada não pode enviar o turno',
    )
  })

  test('o turno envia as instruções selecionadas junto com o prompt', () => {
    assert.match(script, /const sentInstructions = promptLibrary\.selected\(\)/)
    assert.match(script, /instructions:\s*sentInstructions/)
    // Só depois do servidor aceitar o turno: uma falha de rede não pode
    // apagar silenciosamente os cards que o usuário escolheu.
    assert.match(script, /promptLibrary\.clear\(\)/)
  })
})

describe('seletor agrupado de provedor e modelo', () => {
  test('recarrega o catálogo agrupado depois da carga inicial não bloqueante', () => {
    const startup = script.slice(script.lastIndexOf("const state = await fetch('/api/state')"))

    assert.match(startup, /renderModels\(\)\s*renderReviewerOptions\(\)\s*void refreshProviderCatalog\(\)\.catch/)
  })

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

  test('os cards de ações ficam visíveis e inserem prompts em inglês', () => {
    assert.match(html, /id="prompt-library"/)
    const libraryId = html.indexOf('id="prompt-library"')
    const libraryTag = html.slice(html.lastIndexOf('<section', libraryId), html.indexOf('>', libraryId) + 1)
    assert.doesNotMatch(libraryTag, /\shidden(?:\s|>)/)
    assert.match(promptLibrarySource, /title: 'Planejar com consenso'/)
    assert.match(promptLibrarySource, /description: 'Investiga o projeto/)
    assert.match(promptLibrarySource, /prompt: 'Before modifying any files/)
    assert.match(css, /grid-auto-columns:\s*minmax\(220px,\s*1fr\)/)
  })

  test('rolar para cima pausa imediatamente o acompanhamento de novas mensagens', () => {
    assert.match(conversationScrollSource, /deltaY < 0/)
    assert.match(conversationScrollSource, /pauseFollowing/)
    assert.match(conversationScrollSource, /newContentButton\.hidden = false/)
  })

  test('a implementação automática atualiza modelo e desliga o consenso na interface', () => {
    const handler = script.slice(script.indexOf("else if (event.type === 'consensus')"), script.indexOf("else if (event.type === 'compaction')"))
    assert.match(handler, /event\.phase === 'implementing'/)
    assert.match(handler, /elements\.mode\.value = 'chat'/)
    assert.match(handler, /modelValue\(event\.providerId, event\.modelId\)/)
  })

  test('explica quando a compactação recupera a conversa renovando a sessão técnica', () => {
    assert.match(script, /event\.phase === 'recovered'/)
    assert.match(script, /Contexto renovado/)
    assert.match(script, /Envie a próxima mensagem para continuar/)
  })

  test('o evento de transferência é renderizado também ao retomar o histórico', () => {
    const replay = script.slice(script.indexOf('function renderHistory'), script.indexOf('async function resumeSession'))
    assert.match(replay, /provider_transfer/)
    assert.match(replay, /provider_failure/)
  })

  // The field teaches the shape of what goes in it. Showing a bare alias taught
  // the wrong one: a route on the gateway is named provider/model, and the
  // registry refused those until the identifier accepted the separator.
  test('o campo de identificador mostra o formato da rota, não um apelido', () => {
    assert.match(providerManagerSource, /placeholder="deepseek\/deepseek-v4-flash"/)
  })

  test('o gerenciador de modelos exige confirmação e não pede segredo algum', () => {
    const manager = providerManagerSource.slice(
      providerManagerSource.indexOf('async function showProviderModelManager'),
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

describe('Codex activity cards', () => {
  // The app-server reports each item twice — started, then completed — so a
  // card that always appends left two entries for a single action. The item id
  // is the key that lets the second arrival replace the first in place, which
  // also keeps the "running" state visible while a long command executes.
  test('an activity card is keyed by the item id and replaced in place', () => {
    const start = script.indexOf('function addCodexActivity')
    assert.ok(start > 0, 'addCodexActivity precisa existir')
    const body = script.slice(start, start + 800)

    assert.match(body, /itemId/, 'o cartão precisa ser identificado pelo item')
    assert.match(body, /data-item-id|dataset\.itemId/)
    assert.match(body, /replaceWith/, 'a segunda fase substitui a primeira, não acumula')
  })
})

describe('composer wording and grouping', () => {
  test('o seletor de modo substitui o consenso e mantém o valor plan do modo de permissão', () => {
    assert.match(html, /id="mode-select"/)
    const modeSelect = html.slice(html.indexOf('id="mode-select"'), html.indexOf('</select>', html.indexOf('id="mode-select"')))
    assert.match(modeSelect, /value="chat"/)
    assert.match(modeSelect, /value="planning"/)
    assert.match(modeSelect, /value="consensus"/)
    assert.equal(html.includes('id="consensus-select"'), false, '#consensus-select não pode mais existir')
    const permSelect = html.slice(html.indexOf('id="permission-mode-select"'), html.indexOf('</select>', html.indexOf('id="permission-mode-select"')))
    assert.match(permSelect, /value="plan">[^<]*Só planejar \(SDK\)/, 'o rótulo do plan deve ser renomeado mantendo value="plan"')
    assert.match(script, /mode:\s*elements\.mode\.value/)
    assert.match(script, /consensus:\s*elements\.mode\.value\s*!==\s*'chat'/)
  })

  // The model selector already names the participant that opens, so a separate
  // "who starts" control carried the same bit and could contradict it.
  test('there is no second control for a decision the model list already makes', () => {
    assert.equal(html.includes('Cérebro'), false)
    assert.equal(html.includes('Quem inicia'), false)
    assert.equal(html.includes('main-brain-select'), false)
    assert.equal(script.includes('mainBrain'), false)
  })

  // One list, three groups: the Codex is a participant like any other.
  test('the model list carries the Codex beside Anthropic and OmniRoute', () => {
    const start = script.indexOf('function renderModels')
    assert.ok(start > 0, 'renderModels precisa existir')
    const body = script.slice(start, start + 2_600)

    assert.match(body, /optgroup\.label = 'Codex'/)
    assert.match(body, /modelValue\('codex'/)
  })

  // The Codex stopped being a channel of its own: it is one option in the same
  // list as every other model, both for the brain and for the participants.
  test('the Codex has no selector of its own any more', () => {
    assert.equal(html.includes('codex-model-select'), false)
    assert.equal(html.includes('codex-effort-select'), false)
    assert.equal(script.includes('elements.codexModel'), false)
    assert.equal(script.includes('elements.codexEffort'), false)
  })

  test('a lista de participantes gerencia de 0 a 4 participantes com papel e esforço', () => {
    assert.match(html, /<legend>Quem debate o plano<\/legend>/)
    const section = html.slice(html.indexOf('Quem debate o plano'))
    const end = section.indexOf('</fieldset>')
    assert.ok(end > 0, 'a seção precisa ser um fieldset fechado')
    const body = section.slice(0, end)
    assert.match(body, /id="participant-list"/)
    assert.match(body, /id="add-participant-button"/)
    assert.match(body, /Quem <strong>opina<\/strong> julga pelo texto que recebeu\. Quem <strong>lê o código<\/strong> abre o projeto/)

    // Prova U2:
    // 1. A lista começa com zero participantes
    assert.match(html, /<div class="participant-list" id="participant-list"><\/div>/)

    // 2. O botão de adicionar cria uma linha com os três seletores (modelo, esforço, papel)
    assert.match(script, /createParticipantRow/)
    assert.match(script, /participant-model-select/)
    assert.match(script, /participant-effort-select/)
    assert.match(script, /participant-role-select/)

    // 3. O primeiro nasce repo e o segundo opinion
    assert.match(script, /currentCount === 0 \? 'repo' : 'opinion'/)

    // 4. O quinto botão de adicionar fica desabilitado (MAX_PARTICIPANTS = 4)
    assert.match(script, /MAX_PARTICIPANTS = 4/)
    assert.match(script, /elements\.addParticipantButton\.disabled = !enabled \|\| \(elements\.participantList\?\.children\.length \?\? 0\) >= MAX_PARTICIPANTS/)

    // 5. Payload do turno inclui access
    assert.match(script, /access: slot\.role\.value \|\| 'opinion'/)
  })

  // Every other opinion this composer collects is about the plan. This one is
  // about the result, so it is a Codex model: that runtime reaches the working
  // tree read-only and can run `git diff` and the plan's own proof.
  test('the implementation reviewer is picked from the Codex models', () => {
    const section = html.slice(html.indexOf('Quem debate o plano'))
    assert.match(section.slice(0, section.indexOf('</fieldset>')), /id="implementation-reviewer-select"/)
    assert.match(script, /elements\.implementationReviewer/)
    assert.match(script, /implementationReviewer: elements\.implementationReviewer\.value/)
    const start = script.indexOf('function renderImplementationReviewerOptions')
    assert.ok(start > 0, 'renderImplementationReviewerOptions precisa existir')
    assert.match(script.slice(start, start + 1_200), /codexModels/)
  })

  test('os assentos escolhidos sobrevivem a uma recarga', () => {
    assert.match(script, /claudebr:participants/)
    assert.match(script, /claudebr:implementation-reviewer/)
    const start = script.indexOf('function restoreSeatChoices')
    assert.ok(start > 0, 'restoreSeatChoices precisa existir')
    assert.match(script.slice(start, start + 900), /localStorage\.getItem/)
  })
})

describe('round limit notice', () => {
  // As a `status` it said nothing about which cap fired and vanished on
  // reload, leaving a round that visibly stopped short with no recorded reason.
  test('the reason is rendered both live and on replay', () => {
    const occurrences = script.split("event.type === 'round_limit'").length - 1
    assert.equal(occurrences, 2, 'o motivo precisa aparecer no fluxo e no histórico')
    assert.match(css, /\.system-notice-limit/)
  })
})

describe('deleting a conversation', () => {
  // The history only grew: pruning it meant opening the SQLite file by hand.
  test('the session list offers a delete that asks before acting', () => {
    const start = script.indexOf('function deleteSessionButton')
    assert.ok(start > 0, 'deleteSessionButton precisa existir')
    const body = script.slice(start, start + 1_800)

    assert.match(body, /\/api\/sessions\/delete/)
    assert.match(body, /Confirmar\?/, 'apagar é irreversível e precisa de confirmação')
    assert.match(body, /aria-label/, 'o botão precisa de nome acessível')
    assert.match(css, /\.session-delete/)
  })

  // Nesting a button inside a button is invalid, so the row is the container.
  test('the delete button sits beside the entry, not inside it', () => {
    assert.match(script, /session-row/)
    assert.match(css, /\.session-row/)
  })
})

describe('effort selector', () => {
  // Effort belongs to the model: the levels differ per model, and the two
  // runtimes do not even share a vocabulary. The options are therefore built
  // from what the selected model declared, never written into the markup.
  test('the selector is populated from the catalogue, not hardcoded', () => {
    assert.match(html, /id="effort-select"/)
    const select = html.slice(html.indexOf('id="effort-select"'), html.indexOf('id="effort-select"') + 120)
    assert.equal(select.includes('<option'), false, 'o nível não pode ser fixo no HTML')
    assert.match(script, /supportedEfforts/)
  })

  test('a model that declares no level offers none', () => {
    const start = script.indexOf('function renderEffortOptions')
    assert.ok(start > 0, 'renderEffortOptions precisa existir')
    const body = script.slice(start, start + 900)

    assert.match(body, /Não configurável/)
    assert.match(body, /disabled = true/)
  })

  test('medium is the default, and each model remembers its own level', () => {
    const start = script.indexOf('function renderEffortOptions')
    assert.match(script.slice(start, start + 900), /'medium'/)
    assert.match(script, /claudebr:effort:/)
  })

  test('the chosen level is sent with the turn', () => {
    assert.match(script, /effort: elements\.effort\.value/)
  })
})

describe('consumption card', () => {
  // Behind a gateway the card can show no price at all, so the hit rate is the
  // only economic fact left on screen. Context alone ranks a caching route
  // below a non-caching one that carried a tenth as much and cost more.
  test('the total shows how much of the context came from cache', () => {
    const start = script.indexOf('function addUsage')
    const body = script.slice(start, start + 2_400)

    assert.match(body, /cacheReadTokens/)
    assert.match(body, /em cache/)
  })

  // A ceiling shown in the same field as a cost reads as a cost. The four facts
  // are separate in the event, and have to stay separate on screen.
  test('the total keeps cost, ceiling and unpriced rounds apart', () => {
    const start = script.indexOf('function addUsage')
    assert.ok(start > 0, 'addUsage precisa existir')
    const body = script.slice(start, start + 1_600)

    assert.match(body, /estimatedCostUsd/)
    assert.match(body, /limitUsd/)
    assert.match(body, /unpricedRounds/)
    assert.match(body, /stoppedByBudget/)
    // The old single field must be gone: reading it now would render undefined.
    assert.equal(body.includes('event.costUsd'), false)
  })
})

describe('painel de contexto da conversa (U3)', () => {
  test('a seção de contexto da conversa existe na barra lateral', () => {
    assert.match(html, /id="context-ledger-section"/)
    assert.match(html, /id="context-ledger-container"/)
    assert.match(html, /id="context-ledger-empty"/)
    assert.match(html, /id="context-ledger-groups"/)
  })

  test('o estado vazio aparece sem nenhum evento', () => {
    assert.match(html, /Nenhum contexto registrado nesta conversa ainda\./)
  })

  test('um context_ledger com uma entrada de cada kind renderiza os cinco grupos na ordem correta', () => {
    const start = script.indexOf('const CONTEXT_LEDGER_KINDS =')
    assert.ok(start > 0, 'CONTEXT_LEDGER_KINDS precisa existir')
    const body = script.slice(start, start + 800)

    // Agrupada por kind, nesta ordem, com estes rótulos:
    // invariant -> Invariantes
    // decision -> Decisões vigentes
    // frozen -> Partes congeladas
    // refuted -> Já refutado
    // next-step -> Próximos passos
    assert.match(body, /kind:\s*'invariant',\s*label:\s*'Invariantes'/)
    assert.match(body, /kind:\s*'decision',\s*label:\s*'Decisões vigentes'/)
    assert.match(body, /kind:\s*'frozen',\s*label:\s*'Partes congeladas'/)
    assert.match(body, /kind:\s*'refuted',\s*label:\s*'Já refutado'/)
    assert.match(body, /kind:\s*'next-step',\s*label:\s*'Próximos passos'/)

    assert.match(script, /updateContextLedger/)
    assert.match(script, /a\.superseded \? 1 : -1/)
  })
})

describe('custo por tarefa (U4)', () => {
  test('a faixa de fechamento de custo por tarefa existe no DOM', () => {
    assert.match(html, /id="task-cost-banner"/)
  })

  test('um turno sem task_cost mostra o texto de indisponibilidade', () => {
    assert.match(script, /Custo por tarefa disponível a partir da próxima versão do servidor\./)
    assert.match(script, /showTaskCostUnavailable/)
  })

  test('um task_cost com unpricedRounds diz quantas rodadas ficaram sem custo estimável', () => {
    const start = script.indexOf('function renderTaskCost')
    assert.ok(start > 0, 'renderTaskCost precisa existir')
    const body = script.slice(start, start + 2_500)

    assert.match(body, /unpricedRounds/)
    assert.match(body, /sem custo estimável/)
  })
})

describe('skills selecionáveis (U5)', () => {
  test('as skills declaram agrupamento por etapa com os 5 rótulos', () => {
    assert.match(promptLibrarySource, /Pesquisa/)
    assert.match(promptLibrarySource, /Planejamento/)
    assert.match(promptLibrarySource, /Implementação/)
    assert.match(promptLibrarySource, /Revisão/)
    assert.match(promptLibrarySource, /Investigação/)
  })

  test('ligar uma skill inclui seu id em skills no corpo do envio', () => {
    assert.match(promptLibrarySource, /selectedSkillIds/)
    assert.match(script, /skills:\s*sentSkills/)
  })
})

