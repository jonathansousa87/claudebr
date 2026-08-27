import { describe, expect, it } from 'vitest'

import { parsePublicSkills } from './platform-skills'

describe('catálogo público de skills', () => {
  it('aceita apenas metadados válidos e nunca propaga instrução para a UI', () => {
    expect(parsePublicSkills([
      {
        id: 'skill-research-context',
        label: 'Context Engineering',
        title: 'Context Engineering',
        stage: 'research',
        stageLabel: 'Pesquisa',
        description: 'Investiga o contexto.',
        instruction: 'segredo do servidor',
      },
      { id: 'incompleta' },
    ])).toEqual([{
      id: 'skill-research-context',
      label: 'Context Engineering',
      title: 'Context Engineering',
      stage: 'research',
      stageLabel: 'Pesquisa',
      description: 'Investiga o contexto.',
    }])
  })
})
