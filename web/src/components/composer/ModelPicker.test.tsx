import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ModelPicker } from './ModelPicker'
import { modelValue, type ProviderCatalog } from '@/lib/models'

const kiroCatalog: ProviderCatalog = {
  groups: [{
    providerId: 'kiro',
    providerLabel: 'Kiro',
    roles: ['brain', 'participant', 'implementer', 'reviewer'],
    ready: true,
    options: [{ providerId: 'kiro', modelId: 'claude-haiku-4.5', label: 'Claude Haiku 4.5' }],
  }],
}

const pickerProps = {
  models: [],
  codexModels: [],
  selectedModelValue: '',
  onModelChange: () => {},
}

const antigravityCatalog: ProviderCatalog = {
  groups: [{
    providerId: 'antigravity',
    providerLabel: 'Antigravity',
    roles: ['brain', 'participant', 'implementer', 'reviewer'],
    ready: true,
    options: [{ providerId: 'antigravity', modelId: 'gemini-3.7-flash-high', label: 'Gemini 3.7 Flash High' }],
  }],
}

const antigravityVariantCatalog: ProviderCatalog = {
  groups: [{
    providerId: 'antigravity',
    providerLabel: 'Antigravity',
    roles: ['brain', 'participant', 'implementer', 'reviewer'],
    ready: true,
    options: [
      { providerId: 'antigravity', modelId: 'gemini-3.7-flash-high', label: 'Gemini 3.7 Flash (High)' },
      { providerId: 'antigravity', modelId: 'gemini-3.7-flash-medium', label: 'Gemini 3.7 Flash (Medium)' },
      { providerId: 'antigravity', modelId: 'gemini-3.7-flash-low', label: 'Gemini 3.7 Flash (Low)' },
      { providerId: 'antigravity', modelId: 'gemini-3.1-pro-low', label: 'Gemini 3.1 Pro (Low)' },
      { providerId: 'antigravity', modelId: 'gemini-pro-agent', label: 'Gemini 3.1 Pro (High)' },
    ],
  }],
}

const antigravityNonGeminiCatalog: ProviderCatalog = {
  groups: [{
    providerId: 'antigravity',
    providerLabel: 'Antigravity',
    roles: ['brain', 'participant', 'implementer', 'reviewer'],
    ready: true,
    options: [
      { providerId: 'antigravity', modelId: 'claude-runtime-model', label: 'Claude Runtime Model' },
      { providerId: 'antigravity', modelId: 'gpt-oss-runtime-model', label: 'GPT-OSS Runtime Model' },
    ],
  }],
}

describe('ModelPicker — catálogo Kiro', () => {
  it('mostra o Kiro no seletor principal quando o catálogo habilita o cérebro', async () => {
    const user = userEvent.setup()
    render(<ModelPicker {...pickerProps} catalog={kiroCatalog} />)

    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(await screen.findByText('Kiro')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Claude Haiku 4.5' })).toBeInTheDocument()
  })

  it('mostra o grupo e o id real descoberto para participantes', async () => {
    const user = userEvent.setup()
    render(<ModelPicker {...pickerProps} catalog={kiroCatalog} allowKiro />)

    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(await screen.findByText('Kiro')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Claude Haiku 4.5' })).toBeInTheDocument()
  })

  it('mostra o Kiro no seletor de revisor quando o catálogo habilita esse papel', async () => {
    const user = userEvent.setup()
    render(<ModelPicker {...pickerProps} catalog={kiroCatalog} role="reviewer" />)

    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(await screen.findByText('Kiro')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Claude Haiku 4.5' })).toBeInTheDocument()
  })

  it('mostra o Kiro no seletor de implementador quando o catálogo habilita esse papel', async () => {
    const user = userEvent.setup()
    render(<ModelPicker {...pickerProps} catalog={kiroCatalog} role="implementer" />)

    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(await screen.findByText('Kiro')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Claude Haiku 4.5' })).toBeInTheDocument()
  })

  it('explica a falha de listagem do Kiro sem atribuí-la ao OmniRoute', async () => {
    const user = userEvent.setup()
    render(
      <ModelPicker
        {...pickerProps}
        allowKiro
        catalog={{ groups: [{ providerId: 'kiro', providerLabel: 'Kiro', ready: false, issue: 'kiro-models-unavailable', options: [] }] }}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(await screen.findByText(/Nenhum modelo listado pelo kiro-cli/)).toBeInTheDocument()
    expect(screen.queryByText(/OmniRoute/)).toBeNull()
  })
})

describe('ModelPicker — catálogo Codex', () => {
  it('explica a indisponibilidade do App Server sem atribuí-la ao OmniRoute', async () => {
    const user = userEvent.setup()
    render(
      <ModelPicker
        {...pickerProps}
        catalog={{
          groups: [{
            providerId: 'codex',
            providerLabel: 'Codex',
            roles: ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer'],
            ready: false,
            issue: 'codex-unavailable',
            options: [],
          }],
        }}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(await screen.findByText(/App Server do Codex indisponível/)).toBeInTheDocument()
    expect(screen.queryByText(/OmniRoute/)).toBeNull()
  })
})

describe('ModelPicker — catálogo Antigravity', () => {
  it('mostra os modelos Antigravity para o cérebro e participantes', async () => {
    const user = userEvent.setup()
    render(<ModelPicker {...pickerProps} catalog={antigravityCatalog} />)
    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(await screen.findByText('Antigravity')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Gemini 3.7 Flash' })).toBeInTheDocument()
  })

  it('expõe Antigravity para implementador', async () => {
    const user = userEvent.setup()
    render(<ModelPicker {...pickerProps} catalog={antigravityCatalog} role="implementer" />)
    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(screen.getByRole('option', { name: 'Gemini 3.7 Flash' })).toBeInTheDocument()
  })

  it('expõe Antigravity para revisor', async () => {
    const user = userEvent.setup()
    render(<ModelPicker {...pickerProps} catalog={antigravityCatalog} role="reviewer" />)
    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(screen.getByRole('option', { name: 'Gemini 3.7 Flash' })).toBeInTheDocument()
  })

  it('mostra a família uma vez e resolve o esforço para o id ACP real', async () => {
    const user = userEvent.setup()
    const onModelChange = vi.fn()
    const onEffortChange = vi.fn()
    render(
      <ModelPicker
        {...pickerProps}
        catalog={antigravityVariantCatalog}
        selectedModelValue={modelValue('antigravity', 'gemini-3.7-flash-medium')}
        effort="medium"
        onModelChange={onModelChange}
        onEffortChange={onEffortChange}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Gemini 3.7 Flash' }))

    expect(screen.getAllByRole('option', { name: 'Gemini 3.7 Flash' })).toHaveLength(1)
    expect(screen.queryByRole('option', { name: 'Gemini 3.7 Flash (High)' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Baixo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Médio' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Alto' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Alto' }))

    expect(onModelChange).toHaveBeenCalledWith(modelValue('antigravity', 'gemini-3.7-flash-high'))
    expect(onEffortChange).toHaveBeenCalledWith('high')
  })

  it('não habilita esforço que a família não anunciou', async () => {
    const user = userEvent.setup()
    render(
      <ModelPicker
        {...pickerProps}
        catalog={antigravityVariantCatalog}
        selectedModelValue={modelValue('antigravity', 'gemini-3.1-pro-low')}
        effort="low"
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Gemini 3.1 Pro' }))

    expect(screen.getByRole('button', { name: 'Baixo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Alto' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Médio' })).toBeNull()
  })

  it('não filtra modelos Antigravity não-Gemini anunciados pelo runtime', async () => {
    const user = userEvent.setup()
    render(<ModelPicker {...pickerProps} catalog={antigravityNonGeminiCatalog} />)
    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(screen.getByRole('option', { name: 'Claude Runtime Model' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'GPT-OSS Runtime Model' })).toBeInTheDocument()
  })
})
