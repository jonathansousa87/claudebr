import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { streamVisibleText } from './web-server.js'

describe('streamVisibleText — streaming real com o marcador de consenso retido', () => {
  test('texto sem marcador passa inteiro', () => {
    assert.equal(streamVisibleText('Posição inicial do Claude.'), 'Posição inicial do Claude.')
  })

  test('marcador completo é cortado como no texto final', () => {
    assert.equal(streamVisibleText('Concordo com o plano.\nCONSENSO: SIM'), 'Concordo com o plano.')
    assert.equal(streamVisibleText('Discordo.\nCONSENSO: NÃO'), 'Discordo.')
  })

  test('marcador parcial ainda sendo digitado fica retido', () => {
    assert.equal(streamVisibleText('Concordo.\nCONS'), 'Concordo.')
    assert.equal(streamVisibleText('Concordo.\nCONSENSO:'), 'Concordo.')
    assert.equal(streamVisibleText('Concordo.\nCONSENSO: S'), 'Concordo.')
  })

  test('o texto visível só cresce por prefixo (deltas incrementais válidos)', () => {
    const steps = ['Olá', 'Olá, mundo', 'Olá, mundo!\nCONSENSO', 'Olá, mundo!\nCONSENSO: SIM']
    let previous = ''
    for (const step of steps) {
      const visible = streamVisibleText(step)
      assert.ok(visible.startsWith(previous), `"${visible}" deve estender "${previous}"`)
      previous = visible
    }
    assert.equal(previous, 'Olá, mundo!')
  })

  test('linha final que pode virar marcador é retida; prosa comum não', () => {
    // A última linha começando como o marcador fica retida por cautela…
    assert.equal(streamVisibleText('texto anterior\nC'), 'texto anterior')
    assert.equal(streamVisibleText('texto anterior\nCONSENSO: NÃ'), 'texto anterior')
    // …mas CONSENSO no meio de uma linha comum nunca é marcador.
    assert.equal(streamVisibleText('Sobre o CONSENSO'), 'Sobre o CONSENSO')
    assert.equal(streamVisibleText('Sobre o CONSENSO no documento'), 'Sobre o CONSENSO no documento')
  })
})
